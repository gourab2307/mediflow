const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');

const initialTokenVersion = 3;
const archiveReason = 'Dummy archive and booking integration test';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function raceAtPatientLock({ Patient, patientId, requests, winner }) {
  const gates = {
    booking: { arrived: deferred(), release: deferred() },
    archive: { arrived: deferred(), release: deferred() },
  };
  const originalUpdateOne = Patient.updateOne;
  Patient.updateOne = async function (filter, update, options) {
    if (String(filter._id) === String(patientId) && update.$inc?.bookingVersion === 1) {
      assert(options?.session?.inTransaction(), 'Patient lock must run inside a MongoDB transaction');
      const operation = filter.isArchived?.$ne === true ? 'booking' : 'archive';
      const gate = gates[operation];
      gate.arrived.resolve();
      await gate.release.promise;
    }
    return originalUpdateOne.call(this, filter, update, options);
  };

  // Launch both HTTP calls before awaiting either one. Both transactions must
  // read an active patient before the chosen winner is allowed to write.
  const booking = requests.booking();
  const archive = requests.archive();
  const settled = Promise.allSettled([booking, archive]);
  try {
    await Promise.race([
      Promise.all([gates.booking.arrived.promise, gates.archive.arrived.promise]),
      delay(5000, undefined, { ref: false }).then(() => {
        throw new Error('Both requests did not reach the patient write in time.');
      }),
    ]);
    gates[winner].release.resolve();
    await (winner === 'booking' ? booking : archive);
    gates.booking.release.resolve();
    gates.archive.release.resolve();
    return await Promise.all([booking, archive]);
  } finally {
    gates.booking.release.resolve();
    gates.archive.release.resolve();
    await settled;
    Patient.updateOne = originalUpdateOne;
  }
}

async function request(baseUrl, path, { method = 'GET', token, body } = {}) {
  const headers = { Authorization: 'Bearer ' + token };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(baseUrl + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  return { status: response.status, body: await response.json() };
}

function bookingRequests(baseUrl, fixture, bookingRole) {
  const { patient, doctor, department, adminToken, patientToken, appointmentDate } = fixture;
  return {
    booking: () => request(baseUrl, '/api/appointments', {
      method: 'POST',
      token: bookingRole === 'admin' ? adminToken : patientToken,
      body: {
        patient: patient.id,
        doctor: doctor.id,
        department: department.id,
        appointmentDate,
        startTime: '10:00',
        endTime: '10:30',
        type: 'In-Person',
        reason: 'Dummy consultation',
      },
    }),
    archive: () => request(baseUrl, '/api/patients/' + patient.id, {
      method: 'DELETE',
      token: adminToken,
      body: { reason: archiveReason },
    }),
  };
}

async function createFixtures(models, password) {
  const { User, Patient, Doctor, Department } = models;
  const suffix = randomUUID();
  const [admin, owner, doctorAccount, department] = await Promise.all([
    User.create({ name: 'Dummy admin', email: 'admin-' + suffix + '@example.test', password, role: 'admin' }),
    User.create({
      name: 'Dummy patient', email: 'patient-' + suffix + '@example.test', password,
      role: 'patient', patientTokenVersion: initialTokenVersion,
    }),
    User.create({ name: 'Dummy doctor', email: 'doctor-' + suffix + '@example.test', password, role: 'doctor' }),
    Department.create({ name: 'Dummy department ' + suffix }),
  ]);
  const [patient, doctor] = await Promise.all([
    Patient.create({ userId: owner._id, name: 'Dummy patient', age: 35, gender: 'Other', phone: '555-0100' }),
    Doctor.create({
      userId: doctorAccount._id, department: department._id, name: 'Dummy doctor',
      specialization: 'General', qualification: 'Dummy degree', experience: 1,
      phone: '555-0101', consultationFee: 0,
    }),
  ]);
  const tomorrow = new Date();
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return {
    admin, owner, patient, doctor, department,
    appointmentDate: tomorrow.toISOString().slice(0, 10),
    adminToken: jwt.sign({ sub: admin.id, role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '1h' }),
    patientToken: jwt.sign({
      sub: owner.id, role: 'patient', patientTokenVersion: initialTokenVersion,
    }, process.env.JWT_SECRET, { expiresIn: '1h' }),
  };
}

async function readState(models, fixture) {
  const { Patient, User, Doctor, Appointment, PatientLifecycleEvent } = models;
  const [patient, account, doctor, appointments, events] = await Promise.all([
    Patient.findById(fixture.patient._id).lean(),
    User.findById(fixture.owner._id).lean(),
    Doctor.findById(fixture.doctor._id).lean(),
    Appointment.find({ patient: fixture.patient._id }).lean(),
    PatientLifecycleEvent.find({ patient: fixture.patient._id }).lean(),
  ]);
  return { patient, account, doctor, appointments, events };
}

function assertRaceResult(fixture, role, winner, responses, state) {
  const [booking, archive] = responses;
  const archived = winner === 'archive';
  assert.equal(booking.status, archived ? 409 : 201);
  assert.equal(archive.status, archived ? 200 : 409);
  assert.equal(booking.body.success, !archived);
  assert.equal(archive.body.success, archived);
  assert.equal(String(state.patient._id), fixture.patient.id);
  assert.equal(state.patient.isArchived, archived);
  assert.equal(state.patient.bookingVersion, 1, 'Only the winning patient write commits');
  assert.equal(state.doctor.bookingLock, archived ? 0 : 1);
  assert.equal(state.account.isActive, true);
  assert.equal(state.account.patientArchiveSuspended, archived);
  assert.equal(state.account.patientTokenVersion, initialTokenVersion + Number(archived));
  assert.equal(state.appointments.length, archived ? 0 : 1, 'An archived patient has no new appointment');
  assert.equal(state.events.length, archived ? 1 : 0);
  if (archived) {
    assert.match(booking.body.message, /archived patient/i);
    assert(state.patient.archivedAt instanceof Date);
    assert.equal(String(state.patient.archivedBy), fixture.admin.id);
    const [event] = state.events;
    assert.equal(event.action, 'Archive');
    assert.equal(event.reason, archiveReason);
    assert.equal(String(event.actedBy), fixture.admin.id);
    assert(event.createdAt instanceof Date);
  } else {
    assert.equal(archive.body.blockerCount, 1);
    assert.equal(state.patient.archivedAt, undefined);
    assert.equal(state.patient.archivedBy, undefined);
    const [appointment] = state.appointments;
    assert.equal(appointment.status, 'Pending');
    assert.equal(String(appointment._id), booking.body.appointment._id);
    assert.equal(String(appointment.bookedBy), role === 'admin' ? fixture.admin.id : fixture.owner.id);
  }
}

test('patient archiving and booking on an isolated MongoDB replica set', {
  skip: process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1' &&
    'Set MEDIFLOW_RUN_MONGO_INTEGRATION=1 after starting the dedicated replica set.',
}, async (t) => {
  const { db, models, baseUrl } = await startIntegrationApp(t);
  const password = await bcrypt.hash(randomUUID(), 4);

  for (const role of ['admin', 'patient']) {
    for (const winner of ['booking', 'archive']) {
      for (let iteration = 1; iteration <= 3; iteration++) {
        await t.test(role + ' booking, ' + winner + ' wins, run ' + iteration, async () => {
          const fixture = await createFixtures(models, password);
          const responses = await raceAtPatientLock({
            Patient: models.Patient, patientId: fixture.patient._id,
            requests: bookingRequests(baseUrl, fixture, role), winner,
          });
          const state = await readState(models, fixture);
          assertRaceResult(fixture, role, winner, responses, state);
          const history = await request(baseUrl, '/api/appointments', { token: fixture.patientToken });
          assert.equal(history.status, winner === 'archive' ? 403 : 200);
        });
      }
    }
  }

  await t.test('doctor overlap rolls back both booking counters', async () => {
    const fixture = await createFixtures(models, password);
    const other = await models.Patient.create({
      name: 'Other dummy patient', age: 41, gender: 'Other', phone: '555-0102',
    });
    await models.Appointment.create({
      patient: other._id, doctor: fixture.doctor._id, department: fixture.department._id,
      bookedBy: fixture.admin._id, appointmentDate: new Date(fixture.appointmentDate),
      startTime: '10:00', endTime: '10:30', reason: 'Dummy overlapping visit',
    });
    const before = await readState(models, fixture);
    const response = await bookingRequests(baseUrl, fixture, 'admin').booking();
    assert.equal(response.status, 409);
    assert.match(response.body.message, /already has an appointment/i);
    assert.deepEqual(await readState(models, fixture), before);
  });

  await t.test('a rejected audit insert rolls back the profile and linked account', async () => {
    const fixture = await createFixtures(models, password);
    const collection = models.PatientLifecycleEvent.collection.name;
    const before = await readState(models, fixture);
    // Make MongoDB reject this fixture's audit insert after the route writes the
    // patient and account. The rule is scoped to this generated test database.
    await db.command({ collMod: collection, validator: { patient: { $ne: fixture.patient._id } } });
    try {
      const response = await bookingRequests(baseUrl, fixture, 'admin').archive();
      assert.equal(response.status, 500);
      assert.deepEqual(await readState(models, fixture), before);
    } finally {
      await db.command({ collMod: collection, validator: {} });
    }
  });
});
