const assert = require('node:assert/strict');
const { test } = require('node:test');
const { writeFileSync, readFileSync } = require('node:fs');
const { performance } = require('node:perf_hooks');
const os = require('node:os');
const jwt = require('jsonwebtoken');
const { startIntegrationApp } = require('./helpers/start-integration-app');
const { referenceTime, scenarios, insertScenario } = require('./helpers/analytics-performance-fixture');

const enabled = process.env.MEDIFLOW_RUN_ANALYTICS_BENCHMARK === '1';
const phase = process.env.MEDIFLOW_ANALYTICS_BENCH_PHASE ?? 'baseline';
const output = '/tmp/mediflow-6g-' + (['optimized', 'current-schema'].includes(phase) ? phase : 'baseline') + '.json';
const candidates = [
  ['patient_created', 'Patient', { createdAt: 1 }, 'patient-registration'],
  ['lifecycle_date_action', 'PatientLifecycleEvent', { createdAt: 1, action: 1 }, 'lifecycle'],
  ['appointment_created', 'Appointment', { createdAt: 1 }, 'booking'],
  ['appointment_date_status', 'Appointment', { appointmentDate: 1, status: 1 }, 'scheduled'],
  ['patient_status_date', 'Appointment', { patient: 1, status: 1, appointmentDate: 1 }, 'first-completed'],
  ['doctor_date_status', 'Appointment', { doctor: 1, appointmentDate: 1, status: 1 }, 'doctor-workload'],
  ['department_date_status', 'Appointment', { department: 1, appointmentDate: 1, status: 1 }, 'department-workload'],
  ['invoice_date_status', 'Invoice', { issuedAt: 1, status: 1 }, 'invoice-range'],
  ['payment_status_date', 'Payment', { status: 1, paymentDate: 1 }, 'payment-range'],
  ['payment_invoice_status', 'Payment', { invoice: 1, status: 1 }, 'balance'],
];
const { readDateRange } = require('../analytics/dateRange');
const { expected, reconcile } = require('./helpers/analytics-reconciliation');
const domains = ['patients', 'appointments', 'clinical-activity', 'financial', 'inventory', 'overview'];
const cases = [
  ['default', ''],
  ['daily-92', 'from=2026-09-09&to=2026-12-09&interval=daily'],
  ['monthly-6', 'from=2026-07-01&to=2026-12-09&interval=monthly'],
  ['monthly-24', 'from=2025-01-01&to=2026-12-09&interval=monthly'],
  ['empty', 'from=2020-01-01&to=2020-01-30&interval=daily'],
];
function pipelineLabel(name, pipeline) {
  const match = pipeline[0]?.$match;
  if (name === 'Patient' && match?.createdAt) return 'patient-registration';
  if (name === 'PatientLifecycleEvent' && match?.createdAt) return 'lifecycle';
  if (name === 'Appointment') {
    if (match?.createdAt) return 'booking';
    if (pipeline.some((stage) => stage.$lookup?.as === 'history')) return 'first-completed';
    if (pipeline.some((stage) => stage.$lookup?.from === 'doctors')) return 'doctor-workload';
    if (pipeline.some((stage) => stage.$lookup?.from === 'departments')) return 'department-workload';
    if (match?.appointmentDate && pipeline.some((stage) => stage.$facet?.outcomes)) return 'scheduled';
  }
  if (name === 'Invoice' && match?.issuedAt) return 'invoice-range';
  if (name === 'Payment' && match?.paymentDate) return 'payment-range';
  if (name === 'Invoice' && pipeline.some((stage) => stage.$lookup?.as === 'payments')) return 'balance';
  if (name === 'StockMovement' && match?.recordedAt) return 'movement';
  if (name === 'InventoryBatch' && pipeline.some((stage) => stage.$lookup?.as === 'itemDetails')) return 'stock-snapshot';
  return null;
}
function planSummary(explain) {
  const result = { indexes: [], cursorDocsExamined: 0, cursorKeysExamined: 0, lookupDocsExamined: 0, lookupKeysExamined: 0,
    collectionScans: 0, executionTimeMs: 0, stages: [] };
  const indexes = new Set();
  function plan(node) {
    if (!node || typeof node !== 'object') return;
    if (node.indexName) indexes.add(node.indexName);
    if (node.stage === 'COLLSCAN') result.collectionScans++;
    for (const value of Object.values(node)) if (value && typeof value === 'object') plan(value);
  }
  const cursor = (value) => {
    const stats = value.executionStats ?? {};
    result.cursorDocsExamined += stats.totalDocsExamined ?? 0;
    result.cursorKeysExamined += stats.totalKeysExamined ?? 0;
    result.executionTimeMs = Math.max(result.executionTimeMs, stats.executionTimeMillis ?? 0);
    result.returned = stats.nReturned ?? result.returned;
    plan(value.queryPlanner?.winningPlan);
  };
  if (explain.queryPlanner) cursor(explain);
  for (const stage of explain.stages ?? []) {
    if (stage.$cursor) cursor(stage.$cursor);
    else {
      for (const name of stage.indexesUsed ?? []) indexes.add(name);
      result.lookupDocsExamined += stage.totalDocsExamined ?? 0;
      result.lookupKeysExamined += stage.totalKeysExamined ?? 0;
      result.collectionScans += stage.collectionScans ?? 0;
      result.executionTimeMs = Math.max(result.executionTimeMs, stage.executionTimeMillisEstimate ?? 0);
      result.stages.push({ stage: Object.keys(stage).find((key) => key.startsWith('$')), returned: Number(stage.nReturned ?? 0),
        estimatedMs: Number(stage.executionTimeMillisEstimate ?? 0), usedDisk: stage.usedDisk ?? false, spills: Number(stage.spills ?? 0) });
    }
  }
  result.indexes = [...indexes];
  return result;
}
const percentile = (sorted, fraction) => sorted[Math.ceil(sorted.length * fraction) - 1];

test('guarded reproducible Analytics benchmark and index evaluation', { skip: !enabled, timeout: 1800000 }, async (t) => {
  assert.ok(['baseline', 'optimized', 'current-schema'].includes(phase));
  const defaultOnly = process.env.MEDIFLOW_ANALYTICS_BENCH_DEFAULT_ONLY === '1';
  const { db, models, baseUrl } = await startIntegrationApp(t);
  t.mock.timers.enable({ apis: ['Date'], now: referenceTime });
  const selectedSizes = (process.env.MEDIFLOW_ANALYTICS_BENCH_SCENARIOS ?? 'small,medium,larger').split(',');
  assert.ok(selectedSizes.every((name) => scenarios.some((size) => size.name === name)));
  const build = await db.admin().command({ buildInfo: 1 });
  const report = { phase, methodology: { warmups: 1, measuredRequests: 5, percentile: 'nearest-rank; five samples make P95 equal to the maximum',
    serialHttp: true, snapshotResponses: true, payload: 'JSON response body bytes, uncompressed', referenceTime: referenceTime.toISOString() },
  environment: { node: process.version, mongoose: require('mongoose').version, mongodb: build.version, cpu: os.cpus()[0].model,
    hostMemoryBytes: os.totalmem(), platform: os.platform(), architecture: os.arch(), singleNode: true }, scenarios: [] };
  const original = new Map();
  let measurement;
  const captured = new Map();
  for (const [name, Model] of Object.entries(models)) {
    original.set(Model, Model.aggregate);
    Model.aggregate = function (pipeline, ...args) {
      if (measurement) {
        measurement.aggregations++;
        const label = pipelineLabel(name, pipeline);
        if (label && !captured.has(label)) captured.set(label, { Model, pipeline });
      }
      return original.get(Model).call(this, pipeline, ...args);
    };
  }
  t.after(() => { for (const [Model, aggregate] of original) Model.aggregate = aggregate; });
  const persist = (status) => {
    writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
    writeFileSync('/tmp/mediflow-6g-progress.json', JSON.stringify({ phase, status, completedScenarios: report.scenarios.map((row) => row.name) }));
  };
  async function explain(label) {
    const entry = captured.get(label);
    if (!entry) return { unavailable: 'No captured pipeline' };
    try { return planSummary(await original.get(entry.Model).call(entry.Model, entry.pipeline).option({ maxTimeMS: 5000 }).explain('executionStats')); }
    catch (error) { return { error: error.codeName ?? error.name }; }
  }
  async function matrix(token, name, stage, dataset) {
    const rows = [];
    for (const domain of domains) {
      const ranges = [...(defaultOnly ? [cases[0]] : cases), ...(!defaultOnly && ['patients', 'appointments', 'clinical-activity'].includes(domain)
        ? [['weekly-12', 'from=2026-09-17&to=2026-12-09&interval=weekly']] : [])];
      for (const [range, query] of ranges) {
        const reportingRange = readDateRange(Object.fromEntries(new URLSearchParams(query)), { now: referenceTime });
        const independent = expected(dataset, reportingRange);
        const timings = [], errors = [], bytes = [], aggregateCounts = [], warmups = [];
        for (let attempt = 0; attempt < 6; attempt++) {
          const current = { aggregations: 0 }; measurement = current;
          const before = performance.now();
          const response = await fetch(baseUrl + '/api/analytics/' + domain + (query ? '?' + query : ''), { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(25000) });
          const body = await response.text(), elapsed = performance.now() - before; measurement = null;
          assert.ok(!body.includes('PRIVATE-BENCH-'), 'Benchmark response leaked synthetic sensitive fields');
          if (response.ok) reconcile(domain, JSON.parse(body), dataset, reportingRange, independent);
          if (attempt === 0) warmups.push({ ms: elapsed, status: response.status });
          else {
            timings.push(elapsed); bytes.push(Buffer.byteLength(body)); aggregateCounts.push(current.aggregations);
            if (!response.ok) errors.push({ status: response.status });
          }
        }
        timings.sort((a, b) => a - b);
        rows.push({ endpoint: domain, range, query, warmups, samples: timings.length, medianMs: percentile(timings, 0.5),
          p95Ms: percentile(timings, 0.95), maxMs: timings.at(-1), errorCount: errors.length, errors,
          medianPayloadBytes: percentile(bytes.sort((a, b) => a - b), 0.5), maxPayloadBytes: Math.max(...bytes),
          aggregationCount: [...new Set(aggregateCounts)] });
        persist(name + ' ' + stage + ' ' + domain + ' ' + range);
      }
    }
    return rows;
  }
  const prior = phase === 'optimized' ? JSON.parse(readFileSync('/tmp/mediflow-6g-baseline.json', 'utf8')) : null;
  for (const size of scenarios.filter((entry) => selectedSizes.includes(entry.name))) {
    const seeded = await insertScenario(db, models, size);
    const token = jwt.sign({ sub: String(seeded.admin) }, process.env.JWT_SECRET);
    const scenario = { name: size.name, counts: seeded.counts, existingIndexes: {} }; report.scenarios.push(scenario); captured.clear();
    for (const [name, Model] of Object.entries(models)) scenario.existingIndexes[name] = (await Model.collection.indexes()).map(({ name: index, key, unique }) => ({ name: index, key, unique: Boolean(unique) }));
    if (phase !== 'baseline') {
      scenario.selectedIndexes = phase === 'optimized' ? prior.scenarios.find((entry) => entry.name === size.name).selectedIndexes : [];
      for (const key of scenario.selectedIndexes) {
        const [, model, fields] = candidates.find(([name]) => name === key);
        await models[model].collection.createIndex(fields, { name: 'analytics_trial_' + key });
      }
      scenario[phase === 'current-schema' ? 'currentSchema' : 'optimized'] = await matrix(token, size.name, phase, seeded.data);
      scenario.plans = {};
      for (const label of captured.keys()) scenario.plans[label] = await explain(label);
    } else {
      scenario.baseline = await matrix(token, size.name, 'baseline', seeded.data);
      scenario.plans = {};
      for (const label of captured.keys()) scenario.plans[label] = await explain(label);
      scenario.indexEvaluation = []; scenario.selectedIndexes = [];
      for (const [name, model, fields, label] of candidates) {
        const before = await explain(label), indexName = 'analytics_trial_' + name;
        await models[model].collection.createIndex(fields, { name: indexName });
        const after = await explain(label);
        const used = after.indexes?.includes(indexName) ?? false;
        const reduced = ((after.cursorDocsExamined ?? Infinity) + (after.lookupDocsExamined ?? Infinity)) < ((before.cursorDocsExamined ?? 0) + (before.lookupDocsExamined ?? 0));
        const selected = used && reduced;
        scenario.indexEvaluation.push({ name, model, fields, label, before, after, used, selected });
        await models[model].collection.dropIndex(indexName);
        if (selected) scenario.selectedIndexes.push(name);
        persist(size.name + ' index ' + name);
      }
      for (const key of scenario.selectedIndexes) {
        const [, model, fields] = candidates.find(([name]) => name === key);
        await models[model].collection.createIndex(fields, { name: 'analytics_trial_' + key });
      }
      scenario.indexed = await matrix(token, size.name, 'indexed', seeded.data);
    }
    for (const key of scenario.selectedIndexes) {
      const [, model] = candidates.find(([name]) => name === key);
      await models[model].collection.dropIndex('analytics_trial_' + key);
    }
    persist(size.name + ' complete');
  }
  persist('complete');
});
