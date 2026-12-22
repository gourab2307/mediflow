import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthSession } from './authSession.js';

function browser(request = async () => ({ ok: true, json: async () => ({ success: true }) }), timeoutMs = 30) {
  const values = new Map();
  const handlers = new Set();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const eventTarget = {
    addEventListener: (type, handler) => { if (type === 'storage') handlers.add(handler); },
    removeEventListener: (type, handler) => { if (type === 'storage') handlers.delete(handler); },
    emit: (key, oldValue, newValue) => {
      for (const handler of handlers) handler({ key, oldValue, newValue, storageArea: storage });
    },
  };
  return { storage, eventTarget, create: () => createAuthSession({ storage, eventTarget, request, timeoutMs }) };
}

const account = (role) => ({ id: role, name: `Synthetic ${role}`, role });

test('explicit logout sends bearer authorization, confirms all-device revocation, and clears local state', async () => {
  const calls = [];
  const client = browser(async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ success: true, message: 'Logged out on all devices.' }) };
  });
  const store = client.create();
  for (const role of ['admin', 'doctor', 'patient']) {
    store.login(account(role), `${role}-token`);
    const snapshot = store.getSnapshot();
    assert.equal(snapshot.user.role, role);
    assert.equal(snapshot.token, `${role}-token`);
    assert.deepEqual(await store.logout(snapshot, { revoke: true }), { confirmed: true, cleared: true });
    assert.equal(store.getSnapshot(), null);
    assert.equal(client.storage.getItem('mediflow-token'), null);
    assert.equal(client.storage.getItem('mediflow-user'), null);
  }
  assert.equal(calls.length, 3);
  for (const [index, role] of ['admin', 'doctor', 'patient'].entries()) {
    assert.match(calls[index].url, /\/api\/auth\/logout$/);
    assert.equal(calls[index].options.method, 'POST');
    assert.equal(calls[index].options.headers.Authorization, `Bearer ${role}-token`);
    assert.equal(calls[index].options.cache, 'no-store');
  }
});

test('failed, rejected, malformed and timed-out logout requests still clear the browser session', async () => {
  const requests = [
    async () => { throw new TypeError('Synthetic network failure'); },
    async () => ({ ok: false, status: 503, json: async () => ({ success: false }) }),
    async () => ({ ok: false, status: 401, json: async () => ({ success: false }) }),
    async () => ({ ok: true, json: async () => ({ success: false }) }),
    () => new Promise(() => {}),
  ];
  for (const request of requests) {
    const client = browser(request, 10);
    const store = client.create();
    store.login(account('patient'), 'token');
    assert.deepEqual(await store.logout(store.getSnapshot(), { revoke: true }), { confirmed: false, cleared: true });
    assert.equal(store.getSnapshot(), null);
    assert.equal(client.storage.getItem('mediflow-token'), null);
  }
});

test('duplicate explicit logout shares one request and a stale completion preserves a newer login', async () => {
  let release;
  let calls = 0;
  const client = browser(() => { calls++; return new Promise((resolve) => { release = resolve; }); });
  const store = client.create();
  store.login(account('admin'), 'old-token');
  const old = store.getSnapshot();
  const first = store.logout(old, { revoke: true });
  const second = store.logout(old, { revoke: true });
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.deepEqual(await store.logout(old), { confirmed: false, cleared: false },
    'a passive 401 during explicit logout must not create a competing navigation');
  store.login(account('doctor'), 'new-token');
  release({ ok: true, json: async () => ({ success: true }) });
  assert.deepEqual(await first, { confirmed: true, cleared: false });
  assert.equal(store.getSnapshot().token, 'new-token');
  assert.equal(client.storage.getItem('mediflow-token'), 'new-token');
  assert.deepEqual(await store.logout(old), { confirmed: false, cleared: false });

  store.login(account('patient'), 'same-token');
  const earlier = store.getSnapshot();
  store.login(account('admin'), 'same-token');
  assert.deepEqual(await store.logout(earlier), { confirmed: false, cleared: false });
  assert.equal(store.getSnapshot().user.role, 'admin');
});

test('storage events synchronize logout without another request and ignore obsolete events', async () => {
  let calls = 0;
  const client = browser(async () => { calls++; return { ok: true, json: async () => ({ success: true }) }; });
  const first = client.create();
  const second = client.create();
  const stopFirst = first.start();
  const stopSecond = second.start();
  first.login(account('patient'), 'first-token');
  client.eventTarget.emit('mediflow-token', null, 'first-token');
  assert.equal(second.getSnapshot().token, 'first-token');
  const prior = first.getSnapshot();
  assert.deepEqual(await first.logout(prior), { confirmed: false, cleared: true });
  client.eventTarget.emit('mediflow-token', 'first-token', null);
  assert.equal(second.getSnapshot(), null);
  assert.equal(calls, 0);

  second.login(account('admin'), 'new-token');
  client.eventTarget.emit('mediflow-token', null, 'new-token');
  assert.equal(first.getSnapshot().token, 'new-token');
  client.eventTarget.emit('mediflow-token', 'first-token', null);
  assert.equal(first.getSnapshot().token, 'new-token');
  assert.equal(second.getSnapshot().token, 'new-token');
  const earlierId = second.getSnapshot().id;
  second.login(account('doctor'), 'new-token');
  client.eventTarget.emit('mediflow-session-id', earlierId, second.getSnapshot().id);
  assert.equal(first.getSnapshot().user.role, 'doctor');
  client.eventTarget.emit('mediflow-session-id', earlierId, null);
  assert.equal(first.getSnapshot().user.role, 'doctor');
  stopFirst(); stopSecond();
});

test('passive 401 cleanup is local-only and obsolete handlers cannot clear a new role session', async () => {
  let calls = 0;
  const client = browser(async () => { calls++; return { ok: true, json: async () => ({ success: true }) }; });
  const store = client.create();
  store.login(account('patient'), 'expired-token');
  const expired = store.getSnapshot();
  assert.deepEqual(await store.logout(expired), { confirmed: false, cleared: true });
  assert.equal(calls, 0);
  store.login(account('doctor'), 'new-token');
  assert.deepEqual(await store.logout(expired), { confirmed: false, cleared: false });
  assert.equal(store.getSnapshot().user.role, 'doctor');
  assert.equal(client.storage.getItem('mediflow-token'), 'new-token');
  assert.equal(calls, 0);
});
