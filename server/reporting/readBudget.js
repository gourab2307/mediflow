const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');

const storage = new AsyncLocalStorage();
const OVERVIEW_BUDGET_MS = 15000;
const MAX_AGGREGATIONS = 42;
class ReadBudgetError extends Error {
  constructor() {
    super('The Overview exceeded its reporting resource budget. Choose a shorter range or retry later.');
    this.status = 503;
  }
}

// A request-local budget also spans transaction callback retries. No session is
// mutated, no global connection settings change, and ordinary domain reads retain
// their existing options when no reporting budget is active.
function readOptions(options) {
  const scope = storage.getStore();
  if (!scope) return options;
  scope.check();
  if (++scope.aggregations > MAX_AGGREGATIONS) throw new ReadBudgetError();
  return { ...options, maxTimeMS: Math.max(1, Math.min(options.maxTimeMS ?? 5000, Math.ceil(scope.remaining()))), signal: scope.signal };
}
async function withReadBudget(operation, { milliseconds = OVERVIEW_BUDGET_MS, clock = () => performance.now(), signal } = {}) {
  const controller = new AbortController();
  const deadline = clock() + milliseconds;
  const scope = { aggregations: 0, signal: controller.signal, remaining: () => deadline - clock(),
    check() { if (controller.signal.aborted || this.remaining() <= 0) throw new ReadBudgetError(); } };
  let rejectTimeout;
  const timeout = new Promise((resolve, reject) => { rejectTimeout = reject; });
  const cancel = () => {
    const error = new ReadBudgetError();
    controller.abort(error);
    rejectTimeout(error);
  };
  const timer = setTimeout(cancel, milliseconds);
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  timer.unref?.();
  try {
    // Racing only controls the response deadline. The abort signal cancels active
    // reads, and the transaction promise retains its rejection handler for cleanup.
    const result = await Promise.race([storage.run(scope, async () => { scope.check(); return operation(scope); }), timeout]);
    scope.check();
    return result;
  } catch (error) {
    if (controller.signal.aborted || scope.remaining() <= 0) throw new ReadBudgetError();
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
module.exports = { readOptions, withReadBudget, ReadBudgetError, OVERVIEW_BUDGET_MS, MAX_AGGREGATIONS };
