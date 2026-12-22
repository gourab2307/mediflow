const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const { startIntegrationApp } = require('./helpers/start-integration-app');

const enabled = process.env.MEDIFLOW_RUN_MONGO_INTEGRATION === '1' &&
  process.env.MEDIFLOW_RUN_INDEX_BENCHMARK === '1';
const sizes = [
  { name: 'small', patients: 1000, doctors: 100, appointments: 5000 },
  { name: 'medium', patients: 10000, doctors: 500, appointments: 50000 },
];
const candidates = [
  { name: 'patient_created', model: 'Patient', key: { createdAt: -1, _id: -1 }, schemaDeclared: true },
  { name: 'doctor_created', model: 'Doctor', key: { createdAt: -1, _id: -1 } },
  { name: 'doctor_selector', model: 'Doctor', key: { isActive: 1, name: 1, _id: 1 } },
  { name: 'appointment_admin', model: 'Appointment', key: { appointmentDate: -1, startTime: -1, _id: -1 }, schemaDeclared: true },
  { name: 'appointment_patient', model: 'Appointment', key: { patient: 1, appointmentDate: -1, startTime: -1, _id: -1 }, schemaDeclared: true },
];
const sameKey = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const id = (kind, number) => new mongoose.Types.ObjectId(
  (BigInt(kind) * 100000000n + BigInt(number)).toString(16).padStart(24, '0'));
const stamp = (day) => new Date(Date.UTC(2025, 0, 1 + day));
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function insertRows(collection, rows) {
  for (let offset = 0; offset < rows.length; offset += 1000) {
    await collection.insertMany(rows.slice(offset, offset + 1000));
  }
}

async function seed(models, size) {
  const patients = Array.from({ length: size.patients }, (_, n) => ({
    _id: id(1, n), name: 'Synthetic patient ' + n, age: 18 + n % 70,
    gender: ['Female', 'Male', 'Other'][n % 3], phone: String(9000000000 + n),
    ...(n % 10 === 0 ? { isArchived: true } : n % 23 === 0 ? {} : { isArchived: false }),
    createdAt: stamp(Math.floor(n / 20)), updatedAt: stamp(600),
  }));
  const doctors = Array.from({ length: size.doctors }, (_, n) => ({
    _id: id(2, n), userId: id(4, n), name: 'Synthetic doctor ' + String(n).padStart(4, '0'),
    specialization: n % 3 === 0 ? 'General medicine' : 'Cardiology',
    qualification: 'Synthetic qualification', experience: 1 + n % 30,
    phone: String(8000000000 + n), consultationFee: 500, department: id(5, n % 10),
    isActive: n % 7 !== 0, createdAt: stamp(Math.floor(n / 5)), updatedAt: stamp(600),
  }));
  const appointments = Array.from({ length: size.appointments }, (_, n) => {
    const patientNumber = n % 10 === 0 ? 0 : n % 25 === 0 ? 1 : 2 + (n * 37) % (size.patients - 2);
    return { _id: id(3, n), patient: id(1, patientNumber), doctor: id(2, (n * 17) % size.doctors),
      department: id(5, n % 10), bookedBy: id(6, 0), appointmentDate: stamp(n % 365),
      startTime: ['09:00', '09:30', '10:00'][n % 3], endTime: '10:30',
      type: n % 3 ? 'In-Person' : 'Teleconsultation',
      status: ['Pending', 'Confirmed', 'Completed', 'Cancelled'][Math.floor(n / 10) % 4],
      reason: 'Synthetic appointment', createdAt: stamp(n % 365), updatedAt: stamp(600) };
  });
  await insertRows(models.Patient.collection, patients);
  await insertRows(models.Doctor.collection, doctors);
  await insertRows(models.Appointment.collection, appointments);
  return { patient: patients[0]._id, doctor: doctors[1]._id };
}

function casesFor(candidate, size, refs) {
  const patientProjection = { name: 1, age: 1, gender: 1, phone: 1, isArchived: 1, createdAt: 1, updatedAt: 1 };
  const doctorProjection = { userId: 1, name: 1, specialization: 1, qualification: 1,
    experience: 1, phone: 1, department: 1, consultationFee: 1, availabilityStatus: 1,
    isActive: 1, bio: 1, profileImage: 1, createdAt: 1, updatedAt: 1 };
  const appointmentProjection = { patient: 1, doctor: 1, department: 1, appointmentDate: 1,
    startTime: 1, endTime: 1, type: 1, status: 1, reason: 1, cancellationReason: 1, consultationNotes: 1 };
  const patientAppointmentProjection = { doctor: 1, department: 1, appointmentDate: 1,
    startTime: 1, endTime: 1, type: 1, status: 1, reason: 1 };
  const appointmentSort = { appointmentDate: -1, startTime: -1, _id: -1 };
  const deep = size.name === 'small' ? 100 : 1000;
  const patientActive = { isArchived: { $ne: true } };
  const doctorActive = { isActive: true };
  const byPatient = { patient: refs.patient };
  const specs = {
    patient_created: [
      ['active_default', patientActive, { createdAt: -1, _id: -1 }, 0, patientProjection],
      ['all_deep', {}, { createdAt: -1, _id: -1 }, deep, patientProjection],
      ['archived_female', { isArchived: true, gender: 'Female' }, { createdAt: -1, _id: -1 }, 0, patientProjection],
      ['literal_search', { ...patientActive, $or: ['name', 'phone', 'gender'].map((field) =>
        ({ [field]: { $regex: 'Synthetic patient 9', $options: 'i' } })) }, { createdAt: -1, _id: -1 }, 0, patientProjection],
    ],
    doctor_created: [
      ['admin_default', {}, { createdAt: -1, _id: -1 }, 0, doctorProjection],
      ['admin_deep', {}, { createdAt: -1, _id: -1 }, Math.min(deep, size.doctors - 10), doctorProjection],
      ['admin_department', { department: id(5, 1) }, { createdAt: -1, _id: -1 }, 0, doctorProjection],
    ],
    doctor_selector: [
      ['selector_default', doctorActive, { name: 1, _id: 1 }, 0, { name: 1, specialization: 1 }],
      ['selector_deep', doctorActive, { name: 1, _id: 1 }, Math.min(deep, Math.floor(size.doctors / 2)), { name: 1, specialization: 1 }],
      ['selector_search', { ...doctorActive, $or: ['name', 'specialization'].map((field) =>
        ({ [field]: { $regex: 'Synthetic doctor 0', $options: 'i' } })) }, { name: 1, _id: 1 }, 0, { name: 1, specialization: 1 }],
    ],
    appointment_admin: [
      ['admin_default', {}, appointmentSort, 0, appointmentProjection],
      ['admin_deep', {}, appointmentSort, deep, appointmentProjection],
      ['admin_confirmed', { status: 'Confirmed' }, appointmentSort, 0, appointmentProjection],
      ['admin_day', { appointmentDate: { $gte: stamp(90), $lt: stamp(91) } }, appointmentSort, 0, appointmentProjection],
    ],
    appointment_patient: [
      ['patient_default', byPatient, appointmentSort, 0, patientAppointmentProjection],
      ['patient_deep', byPatient, appointmentSort, Math.min(deep, size.appointments / 10 - 10), patientAppointmentProjection],
      ['patient_confirmed', { ...byPatient, status: 'Confirmed' }, appointmentSort, 0, patientAppointmentProjection],
      ['patient_day', { ...byPatient, appointmentDate: { $gte: stamp(90), $lt: stamp(91) } }, appointmentSort, 0, patientAppointmentProjection],
    ],
  };
  return specs[candidate.name].map(([name, filter, sort, skip, projection]) => ({
    name, filter, sort, skip, projection, limit: 10,
  }));
}

function planSummary(explain) {
  const cursor = explain.stages?.find((stage) => stage.$cursor)?.$cursor ?? explain;
  const stats = cursor.executionStats ?? {};
  const stages = new Set();
  const indexes = new Set();
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (typeof node.stage === 'string') stages.add(node.stage);
    if (typeof node.indexName === 'string') indexes.add(node.indexName);
    for (const child of Object.values(node)) if (child && typeof child === 'object') visit(child);
  }
  visit(cursor.queryPlanner?.winningPlan);
  return { indexes: [...indexes], stages: [...stages], totalDocsExamined: stats.totalDocsExamined,
    totalKeysExamined: stats.totalKeysExamined, nReturned: stats.nReturned,
    executionTimeMillis: stats.executionTimeMillis,
    collscan: stages.has('COLLSCAN'), ixscan: stages.has('IXSCAN'), blockingSort: stages.has('SORT') };
}

async function measure(collection, spec) {
  const samples = [];
  let resultHash;
  for (let n = 0; n < 2; n++) {
    const cursor = () => collection.find(spec.filter, { projection: spec.projection })
      .sort(spec.sort).skip(spec.skip).limit(spec.limit).maxTimeMS(10000);
    const rows = await cursor().toArray();
    const currentHash = digest(rows);
    if (resultHash) assert.equal(currentHash, resultHash);
    resultHash = currentHash;
    samples.push(planSummary(await cursor().explain('executionStats')));
  }
  const count = await collection.countDocuments(spec.filter, { maxTimeMS: 10000 });
  const countPlan = planSummary(await collection.aggregate([
    { $match: spec.filter }, { $count: 'total' },
  ], { maxTimeMS: 10000 }).explain('executionStats'));
  return { hash: resultHash, count, page: samples, countPlan };
}

test('opt-in pagination index benchmark on a disposable local replica set',
  { skip: !enabled, timeout: 900000 }, async (t) => {
    const { db, models } = await startIntegrationApp(t);
    assert.match(db.databaseName, /^mediflow_integration_[a-f0-9]{32}$/);
    const scenario = process.env.MEDIFLOW_INDEX_BENCH_SCENARIO;
    assert(!scenario || sizes.some((size) => size.name === scenario), 'Use small or medium for the benchmark scenario.');
    // The harness has just created schema indexes. Remove only the selected ones
    // from this random disposable database to reproduce the original baseline.
    const declaredIndexes = {};
    for (const candidate of candidates.filter((item) => item.schemaDeclared)) {
      const collection = models[candidate.model].collection;
      const match = (await collection.indexes()).find((index) => sameKey(index.key, candidate.key));
      assert(match && !match.unique, candidate.name + ' must be a non-unique schema-created index');
      declaredIndexes[candidate.name] = match.name;
      await collection.dropIndex(match.name);
    }
    for (const size of sizes.filter((item) => !scenario || item.name === scenario)) {
      const refs = await seed(models, size);
      const report = { size: size.name, counts: { patients: size.patients, doctors: size.doctors,
        appointments: size.appointments }, database: db.databaseName,
      baseline: 'current schema with only the three selected indexes removed in this disposable database', candidates: [] };
      for (const candidate of candidates) {
        const collection = models[candidate.model].collection;
        const indexName = candidate.schemaDeclared ? declaredIndexes[candidate.name] : 'pagination_bench_' + candidate.name;
        assert(!(await collection.indexes()).some((index) => index.name === indexName || sameKey(index.key, candidate.key)));
        const specs = casesFor(candidate, size, refs);
        const before = [];
        for (const spec of specs) before.push(await measure(collection, spec));
        const bytesBefore = (await db.command({ collStats: collection.name })).indexSizes;
        try {
          await collection.createIndex(candidate.key, { name: indexName });
          const after = [];
          for (const spec of specs) after.push(await measure(collection, spec));
          const bytesAfter = (await db.command({ collStats: collection.name })).indexSizes;
          for (let n = 0; n < specs.length; n++) {
            assert.equal(after[n].hash, before[n].hash, candidate.name + ':' + specs[n].name);
            assert.equal(after[n].count, before[n].count, candidate.name + ':' + specs[n].name + ':count');
          }
          report.candidates.push({ name: candidate.name, collection: collection.name,
            schemaDeclared: Boolean(candidate.schemaDeclared),
            key: candidate.key, indexBytes: bytesAfter[indexName] ?? null,
            totalIndexBytesBefore: Object.values(bytesBefore).reduce((sum, value) => sum + value, 0),
            totalIndexBytesAfter: Object.values(bytesAfter).reduce((sum, value) => sum + value, 0),
            cases: specs.map((spec, n) => ({ name: spec.name, filter: spec.filter, sort: spec.sort,
              skip: spec.skip, limit: spec.limit, count: before[n].count,
              identical: before[n].hash === after[n].hash, before: before[n], after: after[n] })) });
        } finally {
          if ((await collection.indexes()).some((index) => index.name === indexName)) {
            await collection.dropIndex(indexName);
          }
        }
      }
      console.log('INDEX_BENCHMARK_RESULT ' + JSON.stringify(report));
      for (const model of ['Patient', 'Doctor', 'Appointment']) await models[model].collection.deleteMany({});
    }
  });
