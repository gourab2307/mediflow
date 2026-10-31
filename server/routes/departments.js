
const express = require('express');
const mongoose = require('mongoose');
const Department = require('../models/Department');
const Doctor = require('../models/Doctor');
const { protect, authorize } = require('../middleware/authMiddleware');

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

    const department = await Department.create({
      name,
      description,
    });

    res.status(201).json({
      success: true,
      message: 'Department created successfully',
      data: department,
    });
  } catch (error) {
    res.status(error.code === 11000 ? 409 : 400).json({
      success: false,
      message:
        error.code === 11000
          ? 'Department already exists'
          : error.message,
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
    res.status(500).json({
      success: false,
      message: error.message,
    });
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

    const department = await Department.findByIdAndUpdate(
      req.params.id,
      updates,
      {
        new: true,
        runValidators: true,
      }
    ).populate('headOfDepartment', 'name specialization');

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
    return res.status(error.code === 11000 ? 409 : 400).json({
      success: false,
      message:
        error.code === 11000
          ? 'Department already exists.'
          : error.message,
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

    department.isActive = false;
    department.headOfDepartment = null;

    await department.save();

    return res.status(200).json({
      success: true,
      message: 'Department deactivated successfully.',
      data: department,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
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

    department.isActive = true;

    await department.save();

    return res.status(200).json({
      success: true,
      message: 'Department reactivated successfully.',
      data: department,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

module.exports = router;
