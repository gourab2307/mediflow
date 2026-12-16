const Appointment = require('../models/Appointment');
const Doctor = require('../models/Doctor');
const Department = require('../models/Department');
const HospitalSettings = require('../models/HospitalSettings');
const { overview } = require('../analytics/overview');
const { readAlerts, inventoryAlerts } = require('../routes/inventoryDashboard');

const SCHEDULE_LIMIT = 10;
const ALERT_LIMIT = 5;

async function dashboardOverview(range, session, { now, budget }) {
  const analytics = await overview(range, session, { now, budget });
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  const endExclusive = new Date(start.getTime() + 86_400_000);
  const todayFilter = { appointmentDate: { $gte: start, $lt: endExclusive }, status: { $in: ['Pending', 'Confirmed'] } };
  budget.check();
  const scheduledCount = await Appointment.countDocuments(todayFilter).session(session).maxTimeMS(5000);
  budget.check();
  const schedule = await Appointment.find(todayFilter)
    .select('_id appointmentDate startTime endTime status type doctor department')
    .sort({ startTime: 1, _id: 1 }).limit(SCHEDULE_LIMIT).session(session).maxTimeMS(5000).lean();
  const doctorIds = [...new Set(schedule.map((row) => String(row.doctor)))];
  const departmentIds = [...new Set(schedule.map((row) => String(row.department)))];
  const doctors = await Doctor.find({ _id: { $in: doctorIds } }).select('_id name').session(session).lean();
  const departments = await Department.find({ _id: { $in: departmentIds } }).select('_id name').session(session).lean();
  const doctorNames = new Map(doctors.map((row) => [String(row._id), row.name]));
  const departmentNames = new Map(departments.map((row) => [String(row._id), row.name]));
  const inventory = await inventoryAlerts(readAlerts({ page: '1', limit: String(ALERT_LIMIT) }), now, session);
  const settings = await HospitalSettings.findById(HospitalSettings.singletonId).select('name').session(session).lean();
  const pendingFilter = { appointmentDate: { $gte: start, $lt: endExclusive }, status: 'Pending' };
  const pendingCount = await Appointment.countDocuments(pendingFilter).session(session).maxTimeMS(5000);
  const pending = await Appointment.find(pendingFilter).select('_id startTime doctor department')
    .sort({ startTime: 1, _id: 1 }).limit(ALERT_LIMIT).session(session).maxTimeMS(5000).lean();
  budget.check();

  return {
    currentSnapshot: {
      ...analytics.currentSnapshot,
      hospitalName: settings?.name?.trim() || 'MediFlow',
      today: {
        date: start.toISOString().slice(0, 10), timezone: 'UTC',
        start: start.toISOString(), endExclusive: endExclusive.toISOString(),
        scheduledCount, scheduleLimit: SCHEDULE_LIMIT,
        schedule: schedule.map((row) => ({
          id: row._id, appointmentDate: row.appointmentDate, startTime: row.startTime, endTime: row.endTime,
          status: row.status, type: row.type,
          doctor: { id: row.doctor, name: doctorNames.get(String(row.doctor)) ?? 'Unknown doctor' },
          department: { id: row.department, name: departmentNames.get(String(row.department)) ?? 'Unknown department' },
        })),
      },
    },
    selectedPeriod: {
      metrics: {
        appointments: analytics.periodMetrics.appointments,
        financial: analytics.periodMetrics.financial,
      },
      trends: analytics.trends.map(({ period, start: bucketStart, endExclusive: bucketEnd, effectiveStart, effectiveEndExclusive, metrics }) => ({
        period, start: bucketStart, endExclusive: bucketEnd, effectiveStart, effectiveEndExclusive,
        appointments: metrics.appointments, financial: metrics.financial,
      })),
      appointmentOutcomes: analytics.breakdowns.appointmentOutcomes,
      departments: analytics.breakdowns.departments,
    },
    alerts: {
      inventory: { total: inventory.pagination.total, limit: ALERT_LIMIT, data: inventory.data },
      appointments: {
        type: 'pending-today', count: pendingCount, limit: ALERT_LIMIT,
        data: pending.map((row) => ({ id: row._id, startTime: row.startTime, doctorId: row.doctor, departmentId: row.department })),
      },
    },
    dataQuality: analytics.dataQuality,
  };
}

module.exports = { dashboardOverview, SCHEDULE_LIMIT, ALERT_LIMIT };
