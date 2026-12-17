import test from 'node:test';
import assert from 'node:assert/strict';
import { doctorOverviewRequest, validDoctorOverview } from './doctorOverviewApi.js';

const day = (date) => date + 'T00:00:00.000Z';
const row = { id: '507f1f77bcf86cd799439011', appointmentDate: day('2026-12-16'), startTime: '09:00', endTime: '09:30',
  status: 'Pending', patient: { id: '507f1f77bcf86cd799439012', name: 'Patient' } };
const list = { total: 1, limit: 10, data: [row] };
const body = { success: true, generatedAt: '2026-12-16T08:00:00.000Z', timezone: 'UTC',
  doctor: { name: 'Dr Test', specialization: 'General', availabilityStatus: 'Available' },
  today: { date: '2026-12-16', total: 1, statusCounts: { Pending: 1, Confirmed: 0, Completed: 0, Cancelled: 0, Rejected: 0, Unknown: 0 }, schedule: list },
  upcoming: list, pendingRequests: list,
  last30Days: { from: '2026-11-17', to: '2026-12-16', completedConsultations: 0, distinctCompletedPatients: 0 },
  last7Days: { buckets: Array.from({ length: 7 }, (_, index) => ({ date: `2026-12-${String(10 + index).padStart(2, '0')}`, scheduled: index === 6 ? 1 : 0, completed: 0 })) } };

test('doctor overview accepts complete UTC data and bounded lists', () => {
  assert.equal(validDoctorOverview(body), true);
  assert.equal(validDoctorOverview({ ...body, today: { ...body.today, total: 2 } }), false);
  assert.equal(validDoctorOverview({ ...body, upcoming: { ...list, data: [row, row] } }), false);
  assert.equal(validDoctorOverview({ ...body, last7Days: { buckets: body.last7Days.buckets.slice(1) } }), false);
});

test('doctor overview sends authenticated no-store read', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, '/api/doctor/overview');
    assert.equal(options.headers.Authorization, 'Bearer token');
    assert.equal(options.cache, 'no-store');
    assert(options.signal instanceof AbortSignal);
    return Response.json(body);
  });
  assert.deepEqual(await doctorOverviewRequest('token', new AbortController().signal), body);
});

test('doctor overview reports session expiry without exposing server details', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ message: 'PRIVATE' }, { status: 401 }));
  await assert.rejects(doctorOverviewRequest('token', new AbortController().signal),
    (error) => error.status === 401 && !error.message.includes('PRIVATE'));
});

test('cancelled doctor overview cannot return stale data', async (t) => {
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { release = resolve; }));
  const controller = new AbortController();
  const pending = doctorOverviewRequest('token', controller.signal);
  controller.abort();
  release(Response.json(body));
  await assert.rejects(pending, { name: 'AbortError' });
});
