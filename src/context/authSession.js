import { API_BASE_URL } from '../api/config.js';

const TOKEN_KEY = 'mediflow-token';
const USER_KEY = 'mediflow-user';
const SESSION_KEY = 'mediflow-session-id';
const LOGOUT_TIMEOUT_MS = 5000;

export function createAuthSession({ storage, eventTarget, request = fetch, timeoutMs = LOGOUT_TIMEOUT_MS }) {
  const listeners = new Set();
  const read = () => {
    try {
      const token = storage.getItem(TOKEN_KEY);
      const rawUser = storage.getItem(USER_KEY);
      const id = storage.getItem(SESSION_KEY);
      const user = rawUser ? JSON.parse(rawUser) : null;
      return typeof token === 'string' && token && user && typeof user === 'object' && !Array.isArray(user)
        ? { token, user, id } : null;
    } catch { return null; }
  };
  let session = read();
  let pendingLogout = null;
  const publish = (next) => {
    session = next;
    for (const listener of listeners) listener();
  };
  const syncFromStorage = () => publish(read());

  function clear(expected) {
    if (!expected || session !== expected) return false;
    // A login in another tab may reach storage before its event reaches this tab.
    try {
      if (storage.getItem(TOKEN_KEY) !== expected.token || storage.getItem(SESSION_KEY) !== expected.id) {
        syncFromStorage(); return false;
      }
      storage.removeItem(USER_KEY);
      storage.removeItem(TOKEN_KEY);
      storage.removeItem(SESSION_KEY);
    } catch { /* In-memory state must still be cleared when storage is unavailable. */ }
    publish(null);
    return true;
  }

  async function revoke(token) {
    const controller = new AbortController();
    let timer;
    try {
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => { controller.abort(); resolve(false); }, timeoutMs);
      });
      const response = Promise.resolve().then(() => request(API_BASE_URL + '/api/auth/logout', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        cache: 'no-store', signal: controller.signal,
      })).then(async (result) => result.ok && (await result.json()).success === true).catch(() => false);
      return await Promise.race([response, timeout]);
    } finally { clearTimeout(timer); }
  }

  return {
    getSnapshot: () => session,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    start() {
      const onStorage = (event) => {
        if (![TOKEN_KEY, SESSION_KEY].includes(event.key) || event.storageArea !== storage ||
          event.newValue !== storage.getItem(event.key)) return;
        if (event.newValue === null && (event.key === TOKEN_KEY ? session?.token : session?.id) !== event.oldValue) return;
        if (event.key === TOKEN_KEY && event.newValue === session?.token &&
          storage.getItem(SESSION_KEY) === session?.id) return;
        if (event.key === SESSION_KEY && event.newValue === session?.id &&
          storage.getItem(TOKEN_KEY) === session?.token) return;
        syncFromStorage();
      };
      eventTarget.addEventListener('storage', onStorage);
      return () => eventTarget.removeEventListener('storage', onStorage);
    },
    login(user, token) {
      const id = crypto.randomUUID();
      storage.setItem(USER_KEY, JSON.stringify(user));
      storage.setItem(TOKEN_KEY, token);
      storage.setItem(SESSION_KEY, id);
      publish({ user, token, id });
    },
    updateUser(expected, changes) {
      if (!expected || session !== expected) return;
      const user = { ...expected.user, name: changes.name, email: changes.email };
      storage.setItem(USER_KEY, JSON.stringify(user));
      publish({ ...expected, user });
    },
    logout(expected, { revoke: shouldRevoke = false } = {}) {
      if (pendingLogout?.session === expected) return shouldRevoke
        ? pendingLogout.promise : Promise.resolve({ confirmed: false, cleared: false });
      if (!expected || session !== expected) return Promise.resolve({ confirmed: false, cleared: false });
      if (!shouldRevoke) return Promise.resolve({ confirmed: false, cleared: clear(expected) });
      const promise = revoke(expected.token).then((confirmed) => ({ confirmed, cleared: clear(expected) }));
      pendingLogout = { session: expected, promise };
      void promise.finally(() => { if (pendingLogout?.promise === promise) pendingLogout = null; });
      return promise;
    },
  };
}
