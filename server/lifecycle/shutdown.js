const DEFAULT_SHUTDOWN_MS = 10_000;

function createShutdown({ server, disconnect, exit, log, deadlineMs = DEFAULT_SHUTDOWN_MS,
  setTimer = setTimeout, clearTimer = clearTimeout }) {
  if (!Number.isInteger(deadlineMs) || deadlineMs < 1) throw new Error('Invalid shutdown deadline.');
  let inProgress;
  return function shutdown() {
    if (inProgress) return inProgress;
    log('shutdown_started', 'normal');
    inProgress = new Promise((resolve) => {
      let finished = false;
      const finish = (code, category) => {
        if (finished) return;
        finished = true;
        clearTimer(deadline);
        log('shutdown_finished', category);
        exit(code);
        resolve(code);
      };
      const deadline = setTimer(() => {
        try { server.closeAllConnections?.(); } catch { /* Continue bounded termination. */ }
        finish(1, 'deadline');
      }, deadlineMs);
      async function afterHttp(error) {
        if (finished) return;
        let failed = Boolean(error);
        try { await disconnect(); } catch { failed = true; }
        finish(failed ? 1 : 0, failed ? 'close_failed' : 'normal');
      }
      try { server.close(afterHttp); } catch (error) { void afterHttp(error); }
    });
    return inProgress;
  };
}

function logShutdown(event, category) {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: category === 'normal' ? 'info' : 'error', event, category }));
}

module.exports = { createShutdown, logShutdown, DEFAULT_SHUTDOWN_MS };
