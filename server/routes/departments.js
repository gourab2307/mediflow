
const express = require('express');
const mongoose = require('mongoose');
const Department = require('../models/Department');
const Doctor = require('../models/Doctor');
const { protect, authorize } = require('../middleware/authMiddleware');
const { recordMutation } = require('../activity/recordMutation');
const { sendClassifiedError } = require('../middleware/operationalErrors');

const router = express.Router();

// Create a department
router.post('/', protect, authorize('admin'), async (req, res) => {
  try {
    const { name, description } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Department name is required',
      });
    }

    const department = await mongoose.connection.transaction(async (session) => {
      const [created] = await Department.create([{ name, description }], { session });
      await recordMutation(req.user, 'Clinical', 'DepartmentCreate', 'Department', created._id, session);
      return created;
    });

    res.status(201).json({
      success: true,
      message: 'Department created successfully',
      data: department,
    });
  } catch (error) {
    return sendClassifiedError(req, res, error, 'department_create_failed', {
      fallback: 'Unable to create department.', duplicateMessage: 'Department already exists',
    });
  }
});

// Get all departments
router.get('/', protect, async (req, res) => {
  try {
    const departments = await Department.find()
      .populate('headOfDepartment', 'name specialization')
      .sort({ name: 1 });

    res.status(200).json({
      success: true,
      count: departments.length,
      data: departments,
    });
  } catch (error) {
    return sendClassifiedError(req, res, error, 'department_list_failed', { fallback: 'Unable to load departments.' });
  }
});
// Update department details
router.put('/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid department ID.',
      });
    }

    const allowedFields = ['name', 'description', 'headOfDepartment'];
    const updates = {};

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No valid fields provided for update.',
      });
    }

    if (updates.name !== undefined && !updates.name.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Department name cannot be empty.',
      });
    }

    if (updates.headOfDepartment) {
      if (!mongoose.isValidObjectId(updates.headOfDepartment)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid doctor ID.',
        });
      }

      const doctorExists = await Doctor.exists({
        _id: updates.headOfDepartment,
        isActive: true,
      });

      if (!doctorExists) {
        return res.status(400).json({
          success: false,
          message: 'Selected doctor does not exist or is inactive.',
        });
      }
    }

    const department = await mongoose.connection.transaction(async (session) => {
      const current = await Department.findById(req.params.id).session(session);
      if (current && Object.entries(updates).every(([key, value]) =>
        key === 'headOfDepartment' ? String(current.headOfDepartment ?? '') === String(value ?? '') : current[key] === value)) return current;
      const updated = await Department.findByIdAndUpdate(
        req.params.id, updates, { new: true, runValidators: true, session }
      );
      if (updated) await recordMutation(req.user, 'Clinical', 'DepartmentUpdate', 'Department', updated._id, session);
      return updated;
    });
    await department?.populate('headOfDepartment', 'name specialization');

    if (!department) {
      return res.status(404).json({
        success: false,
        message: 'Department not found.',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Department updated successfully.',
      data: department,
    });
  } catch (error) {
    return sendClassifiedError(req, res, error, 'department_update_failed', {
      fallback: 'Unable to update department.', duplicateMessage: 'Department already exists.',
    });
  }
});
// Deactivate a department
router.delete('/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid department ID.',
      });
    }

    const department = await Department.findById(req.params.id);

    if (!department) {
      return res.status(404).json({
        success: false,
        message: 'Department not found.',
      });
    }

    if (!department.isActive) {
      return res.status(400).json({
        success: false,
        message: 'Department is already inactive.',
      });
    }

    // Prevent deactivation while active doctors are assigned
    const assignedDoctors = await Doctor.countDocuments({
      department: department._id,
      isActive: true,
    });

    if (assignedDoctors > 0) {
      return res.status(409).json({
        success: false,
        message: 'Reassign or remove active doctors before deactivating this department.',
      });
    }

    const updated = await mongoose.connection.transaction(async (session) => {
      const changed = await Department.findOneAndUpdate({ _id: department._id, isActive: true },
        { $set: { isActive: false, headOfDepartment: null } }, { new: true, session });
      if (changed) await recordMutation(req.user, 'Clinical', 'DepartmentDeactivate', 'Department', changed._id, session);
      return changed;
    });
    if (!updated) return res.status(400).json({ success: false, message: 'Department is already inactive.' });

    return res.status(200).json({
      success: true,
      message: 'Department deactivated successfully.',
      data: updated,
    });
  } catch (error) {
    return sendClassifiedError(req, res, error, 'department_deactivate_failed', { fallback: 'Unable to deactivate department.' });
  }
});
// Reactivate a department
router.patch('/:id/reactivate', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid department ID.',
      });
    }

    const department = await Department.findById(req.params.id);

    if (!department) {
      return res.status(404).json({
        success: false,
        message: 'Department not found.',
      });
    }

    if (department.isActive) {
      return res.status(400).json({
        success: false,
        message: 'Department is already active.',
      });
    }

    const updated = await mongoose.connection.transaction(async (session) => {
      const changed = await Department.findOneAndUpdate({ _id: department._id, isActive: false },
        { $set: { isActive: true } }, { new: true, session });
      if (changed) await recordMutation(req.user, 'Clinical', 'DepartmentReactivate', 'Department', changed._id, session);
      return changed;
    });
    if (!updated) return res.status(400).json({ success: false, message: 'Department is already active.' });

    return res.status(200).json({
      success: true,
      message: 'Department reactivated successfully.',
      data: updated,
    });
  } catch (error) {
    return sendClassifiedError(req, res, error, 'department_reactivate_failed', { fallback: 'Unable to reactivate department.' });
  }
});

module.exports = router;
