# Analytics performance and verification — Step 6G

All measurements below came from the dedicated disposable local replica set.
No Atlas connection, live index operation, live record modification, live backend
restart, dependency installation, frontend implementation, staging, commit or push
was performed. No production model index declarations were changed.

## Method and environment

Apple M1 / arm64 macOS host with 8 GiB memory; Docker Desktop VM reported 8 CPUs
and 4,106,534,912 bytes memory. Node v24.21.0, Mongoose 9.12.2, MongoDB 7.0.48,
single replica-set member. Reporting clock was fixed at 2026-12-09 12:00 UTC.
Fixture construction is deterministic; bulk insert batches are at most 500 records.
First/last samples from every collection pass real model validation. Independent
checks validate financial balances, references and stock ledger transitions.
Records are reporting histories, not a simulation of every historical clinical
workflow. Workflow/concurrency correctness is checked separately through real APIs.

Each endpoint/range has one unmeasured warm-up and five serial measured HTTP
requests. Durations include HTTP response/body delivery but exclude fixture creation,
index building, explain, and post-response independent reconciliation. Payload is
uncompressed JSON body bytes. P95 uses nearest rank and therefore equals maximum
with only five samples; it is not a reliable production tail-latency estimate.
No exclusive CPU reservation, cold-cache reset, multi-user load, Atlas network
latency or multi-node failover was measured. Warm caches, GC and host/VM scheduling
cause visible variability. Small's original optimized pass briefly overlapped a
797 ms frontend build. Its subsequent clean repeat is used regardless of result;
the initial pass remains available. Unchanged endpoints can still have slower
observations, so timing differences are not all attributed to code/index changes.

Phases are separated explicitly:

- Baseline: Step 6F code, existing schema indexes only.
- Indexed: the same loaded pre-optimization code, temporary justified local indexes.
- Optimized/candidate: new code with those local indexes; full range matrix.
- Current schema: final code with existing schema indexes only; default-range checks.
  This is the shipped-code comparison because proposed indexes are NOT deployed.

The main matrix has 33 endpoint/range combinations per dataset: default 30 days,
maximum daily (2026-09-09–12-09, 92 buckets), six monthly buckets (July–December),
24 monthly buckets (2025-01-01–2026-12-09), an empty 2020-01-01–01-30 period, and a
representative weekly span for Patients/Appointments/Clinical. The weekly range
2026-09-17–12-09 covers 13 Monday buckets including partial first/last weeks.
All six domains were measured for default/daily/monthly/empty ranges.


## Actual dataset sizes

| Collection | Small | Medium | Larger |
| --- | ---: | ---: | ---: |
| User | 11 | 31 | 101 |
| Patient | 100 | 1000 | 5000 |
| Doctor | 10 | 30 | 100 |
| Department | 5 | 10 | 20 |
| Appointment | 1000 | 10000 | 50000 |
| Invoice | 167 | 1667 | 8334 |
| Payment | 157 | 1579 | 7896 |
| PatientLifecycleEvent | 30 | 300 | 1500 |
| InventoryItem | 20 | 100 | 500 |
| Supplier | 4 | 20 | 100 |
| InventoryBatch | 80 | 400 | 2000 |
| StockMovement | 400 | 2000 | 10000 |
| InventoryOperation | 340 | 1700 | 8500 |

Fixtures include multiple payments, zero-value/Paid/Partially Paid/Unpaid/Void
invoices, archived patients, inactive/legacy directory flags, both appointment
types and all supported statuses, lifecycle events, mixed stock units, quarantined
and expired stock, and receipts/issues/adjustments/disposals. Each multi-batch
issue has four movements but one logical operation. All references exist;
monetary and stock invariants are independently checked. Controlled integration
fixtures additionally cover malformed/dangling/unknown/incomplete records.

## Actual delivered-code timings — default 30 UTC days

All values are milliseconds. Both columns below use ONLY existing schema indexes.
The right column is final code, not the hypothetical deployed-index configuration.

| Dataset | Endpoint | Baseline median / P95 | Final code median / P95 | Final max | JSON bytes |
| --- | --- | ---: | ---: | ---: | ---: |
| small | patients | 17.2 / 20.3 | 18.8 / 19.9 | 19.9 | 10986 |
| small | appointments | 10.5 / 11.8 | 10.0 / 10.3 | 10.3 | 11154 |
| small | clinical-activity | 15.2 / 16.0 | 16.3 / 17.2 | 17.2 | 15197 |
| small | financial | 103.1 / 217.9 | 79.1 / 87.8 | 87.8 | 16352 |
| small | inventory | 69.1 / 82.5 | 51.9 / 55.1 | 55.1 | 29876 |
| small | overview | 107.2 / 117.8 | 90.8 / 99.0 | 99.0 | 25415 |
| medium | patients | 52.3 / 57.7 | 55.9 / 61.1 | 61.1 | 11001 |
| medium | appointments | 47.5 / 49.7 | 51.9 / 58.4 | 58.4 | 11224 |
| medium | clinical-activity | 49.4 / 51.6 | 49.9 / 53.0 | 53.0 | 20961 |
| medium | financial | 557.4 / 576.8 | 567.0 / 587.6 | 587.6 | 17157 |
| medium | inventory | 249.4 / 270.7 | 199.7 / 200.7 | 200.7 | 32575 |
| medium | overview | 454.0 / 941.6 | 375.7 / 390.4 | 390.4 | 25813 |
| larger | patients | 204.3 / 265.7 | 213.5 / 221.4 | 221.4 | 11013 |
| larger | appointments | 166.2 / 199.5 | 160.7 / 164.8 | 164.8 | 11388 |
| larger | clinical-activity | 177.4 / 179.4 | 188.2 / 192.1 | 192.1 | 24658 |
| larger | financial | 2720.5 / 2786.6 | 2714.2 / 2749.9 | 2749.9 | 22798 |
| larger | inventory | 1225.9 / 1279.4 | 967.7 / 1403.5 | 1403.5 | 36650 |
| larger | overview | 2168.8 / 4064.2 | 1759.9 / 1791.3 | 1791.3 | 26249 |

## Temporary-index comparisons — full matrix retained externally

These indexes were created ONLY in owned disposable databases. Values are default
range median / P95 milliseconds; columns use the same temporary index set before
and after code optimization. This separates a measured local candidate configuration
from actual deployment state. Other ranges, maxima, errors, payloads, query strings
and aggregation counts are retained in the raw JSON/CSV artifacts.

| Dataset | Endpoint | Old code + candidates | New code + candidates |
| --- | --- | ---: | ---: |
| small | patients | 18.7 / 28.8 | 23.9 / 165.2 |
| small | appointments | 10.0 / 11.7 | 13.6 / 22.5 |
| small | clinical-activity | 16.1 / 17.4 | 23.9 / 28.5 |
| small | financial | 77.2 / 78.0 | 82.8 / 97.5 |
| small | inventory | 63.3 / 66.8 | 58.3 / 66.9 |
| small | overview | 96.6 / 99.8 | 83.1 / 87.9 |
| medium | patients | 39.7 / 44.8 | 44.0 / 59.6 |
| medium | appointments | 39.0 / 39.4 | 41.0 / 41.8 |
| medium | clinical-activity | 37.2 / 44.0 | 37.7 / 41.6 |
| medium | financial | 551.7 / 580.0 | 564.9 / 571.1 |
| medium | inventory | 276.8 / 309.1 | 201.7 / 214.3 |
| medium | overview | 408.0 / 1159.0 | 361.1 / 363.6 |
| larger | patients | 147.8 / 149.7 | 150.2 / 165.1 |
| larger | appointments | 100.5 / 104.4 | 103.2 / 105.2 |
| larger | clinical-activity | 107.9 / 110.1 | 103.2 / 105.3 |
| larger | financial | 2723.1 / 4991.0 | 2997.3 / 3279.7 |
| larger | inventory | 1203.3 / 1217.2 | 966.8 / 973.5 |
| larger | overview | 1927.1 / 1938.9 | 1700.1 / 1905.7 |

Optimized/candidate all-range observed maxima:

| Endpoint | Slowest response ms | Largest JSON body bytes |
| --- | ---: | ---: |
| patients | 475.9 | 29120 |
| appointments | 375.3 | 31184 |
| clinical-activity | 886.2 | 39618 |
| financial | 5339.0 | 44297 |
| inventory | 2390.1 | 89382 |
| overview | 2735.4 | 65562 |

The campaign executed 2,088 HTTP requests: 1,740 measured plus 348 warm-ups,
including the retained original Small pass and its clean repeat. HTTP errors and
timeouts were zero. There are 348 raw configuration rows, of which 315 are the
selected comparative rows and 33 preserve the original Small optimized pass.
Optimized runs independently reconciled successful responses to generated source
records. No numerical latency SLO was supplied; these are observations, not a
production acceptance claim. Financial remains a bottleneck (roughly three seconds
on Larger's default range, and >5 seconds on its slowest measured candidate-index matrix response). The
five-second limit applies to EACH aggregation, not a multi-query Financial response.

## Execution plans and candidate index evidence

Actual captured pipelines were explained with executionStats OUTSIDE snapshot
transactions. Baseline schema-declared indexes were first inspected in the real
disposable database. Winning-plan and lookup indexes, parent documents/keys,
lookup documents/keys, execution time and group/sort disk/spill diagnostics are in
raw reports. Stage time estimates may be cumulative and must not be added together.
Parent cursor nReturned is not necessarily the final API row count.

Representative Larger default-range candidates, tested one at a time:

| Candidate fields | Parent docs before → after | Lookup docs before → after | Used / proposed |
| --- | ---: | ---: | --- |
| `Patient {"createdAt":1}` | 5000 → 157 | 0 → 0 | yes / yes |
| `PatientLifecycleEvent {"createdAt":1,"action":1}` | 1500 → 67 | 0 → 0 | yes / yes |
| `Appointment {"createdAt":1}` | 50000 → 1803 | 0 → 0 | yes / yes |
| `Appointment {"appointmentDate":1,"status":1}` | 50000 → 2050 | 0 → 0 | yes / yes |
| `Appointment {"patient":1,"status":1,"appointmentDate":1}` | 50000 → 50000 | 5125 → 0 | yes / yes |
| `Appointment {"doctor":1,"appointmentDate":1,"status":1}` | 50000 → 50000 | 100 → 100 | no / no |
| `Appointment {"department":1,"appointmentDate":1,"status":1}` | 50000 → 50000 | 20 → 20 | no / no |
| `Invoice {"issuedAt":1,"status":1}` | 8334 → 354 | 0 → 0 | yes / yes |
| `Payment {"status":1,"paymentDate":1}` | 7896 → 364 | 367 → 367 | yes / yes |
| `Payment {"invoice":1,"status":1}` | 8334 → 8334 | 7896 → 7896 | yes / no |

Seven proposals consistently reduced examined documents across all three sizes:
Patient.createdAt; PatientLifecycleEvent createdAt/action; Appointment.createdAt;
Appointment appointmentDate/status; Appointment patient/status/appointmentDate;
Invoice issuedAt/status; Payment status/paymentDate. The extended patient-history
index eliminated foreign document fetches in the tested first-completed lookup,
while the parent range still needs the separate date-leading index.

Doctor/date/status and department/date/status were not selected for these global
queries without an equality prefix. They are not rejected for hypothetical future
filtered APIs, but are not justified here. Payment invoice/status was used but did
not reduce reads compared with the existing invoice/idempotency prefix and did not
improve the representative explain timing. No existing index is removed, including
all correctness-critical unique invoice, payment and inventory indexes.

Full current-state scans are legitimate: the balance plan examined 8,334 invoice
parents and 7,896 payment documents using the existing invoice/idempotency index,
with about 655 ms execution in the captured baseline plan. Current batch costing
examined 2,000 batch parents and about 4,002 lookup documents (~277 ms). Current
physical stock cannot simply filter archived, expired or unavailable batches out.
Movement reporting already used recordedAt-leading coverage (348 parent documents
and keys in the representative Larger default plan). No spill/disk use appeared
in the captured group/sort summaries; that does not establish behavior at larger
production cardinalities.

## Deployment and index policy

This section records the earlier Step 6G state. Phase 7C.3 subsequently added
three pagination schema indexes; their separate local measurements and controlled
rollout requirements are in
[pagination-index-verification.md](../test/pagination-index-verification.md).

Production startup calls mongoose.connect without an autoIndex/autoCreate override.
The installed defaults report autoIndex=true and autoCreate=true. New schema index
declarations could therefore start automatic builds on the next live startup.
Deployed Atlas indexes, data size, permissions and operational build impact were
not inspected. NO model declarations were changed and NO Atlas index was created,
synchronized or removed. The seven definitions above are proposals for a deliberate
read-only production inventory review and controlled rollout. Local build/write/
storage costs and replica-set operational effects remain unmeasured.

## Focused query optimization

currentInventorySnapshot reuses itemStockStages, snapshotBatchStages, batchRollup,
valuation and existing mapping helpers. One item query and one batch query now
facet summary/category rollups, followed by supplier counts. Classification and
category inputs are shared; there is no second availability or costing system.
The original currentInventory public helper and management responses are preserved.
Combined output was compared with both original modes for valid, incomplete,
overflowing and legacy fixtures and complete golden JSON contracts still pass.

Centralized Inventory falls from 7 to 5 top-level aggregations; Overview from 21
to 19. Existing numerical fields and all paise/null/diagnostic semantics remain
unchanged; only Overview's resource count metadata intentionally changes.
With temporary candidates, Larger Inventory median fell from 1,203.3 to 966.8 ms,
and Overview from 1,927.1 to 1,700.1 ms. These are measured sequential-pass
observations, not isolated causal estimates or guaranteed production gains.

Financial history lookups and integrity preflights are retained. Source integrity
runs once per source per snapshot attempt. Current balance and eligible-appointment
work plus full-period payment-status/attribution lookups dominate Financial latency;
date indexes cannot eliminate that all-time work. A next profiling target is
consolidating shared invoice/payment/eligibility work with full contract proofs,
not caching potentially stale balances or raising timeouts. No approximate counts,
financial cache or competing calculation system was introduced.

## Resource, reconciliation, concurrency and security verification

Per-aggregation maxTimeMS stays 5000, Overview's response budget stays 15000 ms,
and its across-retry aggregation cap stays 42. The Overview budget starts after
existing authentication/date validation; it is not an authorization or network timeout. Shared cancellation now also handles
client disconnects and clients already gone before work starts. A real MongoDB
maxTimeMS failure maps to safe 503 with execution-limit guidance. No partial result
is returned as success. A real bounded read-only stress query verified server code
50, sanitized 503 and ended session. A real disconnected Overview request verified
shared-signal cancellation, ended session and unchanged records. Driver cleanup
can continue after HTTP deadline/disconnect; network-failure cleanup bounds and
multi-node failover are NOT claimed. Other domains retain per-command caps rather
than Overview's response-wide deadline.

Independent synthetic-source oracles reconcile all six domains for all optimized
matrix sizes/ranges: Patient flags/demographics/lifecycle/first-returning counts,
appointment booking/schedule/outcomes/types/rates, global distinct references,
clinical rankings, current financial balances/zero/Void/multiple-payment history,
stock physical=usable+unavailable and exclusive categories, movement acquisition
values and logical-operation counts. Current snapshots remain range-independent.
Real API tests preserve controlled payment, stock, appointment and directory races
and add a patient reactivation/audit snapshot case. All participating Overview
queries share one session and execute sequentially.

All six endpoints are covered for missing/invalid/deleted-user authentication,
non-admin roles including forged token role claims, inactive admins, unknown and
repeated parameters, malformed/impossible/reversed dates, unsupported intervals,
excessive ranges, unsafe numeric query values, private/no-store headers, safe
errors and sensitive-field/sentinel leakage. No real credentials were read and
no generated auth tokens are retained in benchmark artifacts.

## Regression and build results

- Server isolated: 160 passed = 152 individual cases + 8 parent entries. All 151
  prior entries preserved; 9 new hardening cases.
- Four complete guarded MongoDB suites: 164 passed = 137 individual cases + 27
  parent entries. All 161 prior entries preserved; 3 new lifecycle/resource cases.
- Four explicit benchmark runs: 4 passed standalone entries. They are separate
  from the regression totals, not counted again as integration cases.
- Frontend Inventory utility tests: 9 passed; no frontend source was changed.
- Production frontend build passed; existing 512.34 kB main-chunk warning remains.
- Targeted ESLint with Node/CommonJS environment: nine production/new test/helper
  files clean. Existing Overview isolated test also clean. The existing integration
  test file has ten inherited errors (seven unused omission-destructuring bindings
  and three unsafe-finally throws). They were not suppressed or refactored here.
- Existing Mongoose new-option deprecation warnings remain in legacy regression
  paths. No functional failures or skipped regression cases.
- Server syntax and tracked/untracked whitespace checks passed.

Invoice creation/unique indexes, payment idempotency/concurrency/rollback, PDF
invoice/receipt downloads, stock receipt/issue/adjustment/disposal/quarantine/
release/idempotency, patient archive/reactivation and booking restrictions all
retain their complete regression suites. No new manual live transactions or
Doctor/Department browser regressions were claimed.

## Frontend integration map

All endpoints use `/api/analytics/`, active admin Bearer auth, private/no-store
responses and `{success:false,message}` errors. Use 400 validation, 401 login,
403 authorization, 503 resource/unavailability and sanitized 500 handling. Send
UTC YYYY-MM-DD strings unchanged; read bucket effective boundaries for partial
periods. Current/evaluatedAt values are not historical period-end states.

| Endpoint | Intervals | Main frontend paths |
| --- | --- | --- |
| patients | daily, weekly, monthly | currentSnapshot.total/active/archived; periodMetrics.registrations/scheduled/completed/firstCompleted/returning; trends[].metrics; breakdowns.gender/ageBands |
| appointments | daily, weekly, monthly | periodMetrics.booked/scheduled/completed/cancelled; completionRate/cancellationRate/finalizedCompletionRate; breakdowns.outcomes/types |
| clinical-activity | daily, weekly, monthly | currentSnapshot.doctors/departments; periodMetrics.distinctPatients; breakdowns.doctors/departments rows/other/ranking; current professional names |
| financial | daily, monthly | currentSnapshot.totalBilledPaise/totalCollectedPaise/totalOutstandingPaise; periodMetrics.billedPaise/collectedPaise; paymentMethods and billed/collected doctor/department rankings; historical snapshot names |
| inventory | daily, monthly | currentSnapshot.valuation and stock counts; periodMetrics.movementTotalsByType/logicalOperationCount/movementCount; trends[].metrics.byType; currentByCategory and ranked department/supplier acquisition values |
| overview | daily, monthly | nested currentSnapshot and periodMetrics domains; trends[].metrics domains; breakdowns.appointmentOutcomes/departments/inventoryCategories; dataQuality.resources |

Paise are safe integers, INR, and converted only for display. Never coerce null
valuation or a zero-denominator rate to zero. Preserve dataQuality incomplete/
overflow flags, global date diagnostics and explicit unknown groups. Do not sum
cross-group distinct patients or overlapping stock alerts. Ranking metadata and
Other/Unattributed are part of reconciliation. Weekly is disabled for Financial,
Inventory and Overview. Existing detailed API docs contain complete synthetic JSON
examples. No Analytics frontend component was implemented.

## Reproduction and artifacts

Use the dedicated container commands in server/test/README.md. Both opt-ins are
required; database selection cannot be redirected to a development database.
The harness verifies replica-set identity, fresh random database ownership and
cleans only that database. Candidate indexes are removed by name and databases
are dropped on teardown. Benchmarks skip without explicit opt-in.

```sh
MEDIFLOW_RUN_MONGO_INTEGRATION=1 MEDIFLOW_RUN_ANALYTICS_BENCHMARK=1   node --test server/test/analytics.performance.test.js
MEDIFLOW_RUN_MONGO_INTEGRATION=1 MEDIFLOW_RUN_ANALYTICS_BENCHMARK=1   MEDIFLOW_ANALYTICS_BENCH_PHASE=optimized   node --test server/test/analytics.performance.test.js
MEDIFLOW_RUN_MONGO_INTEGRATION=1 MEDIFLOW_RUN_ANALYTICS_BENCHMARK=1   MEDIFLOW_ANALYTICS_BENCH_PHASE=current-schema   MEDIFLOW_ANALYTICS_BENCH_DEFAULT_ONLY=1   node --test server/test/analytics.performance.test.js
```

The benchmark script reruns current code; historical pre-optimization numbers
above were captured before the helper change. Raw task-local files outside Git:

- /tmp/mediflow-6g-baseline.json — old code existing/candidate indexes and explains.
- /tmp/mediflow-6g-optimized.json — selected optimized/candidate comparison.
- /tmp/mediflow-6g-optimized-full-pass.json — unmodified full optimized pass.
- /tmp/mediflow-6g-small-optimized-repeat.json — clean Small repeat.
- /tmp/mediflow-6g-current-schema.json — final code with existing schema indexes.
- /tmp/mediflow-6g-timings.csv — all 348 configurations including original Small.
- /tmp/mediflow-6g-*-run.log and test/build/lint logs — task-local verification logs.

No large dataset or raw benchmark report is added to the repository. Only the
reusable generator/runner/oracles, focused tests and this concise report are kept.
All owned test/benchmark databases are checked for cleanup before stopping/removing
only the dedicated container. No unrelated Docker container is stopped.

## Files and retained backlog

Created: server/test/analytics.performance.test.js;
server/test/analytics-hardening.isolated.test.js;
server/test/helpers/analytics-performance-fixture.js;
server/test/helpers/analytics-reconciliation.js;
server/analytics/performance-verification.md.

Modified: server/inventory/stockSnapshot.js; server/analytics/inventoryMetrics.js;
server/analytics/overview.js; server/reporting/readBudget.js;
server/routes/analytics.js; server/test/analytics-overview.isolated.test.js;
server/test/analytics.integration.test.js; server/analytics/overview-api.md;
server/analytics/financial-inventory-api.md; server/analytics/README.md;
server/test/README.md. Existing uncommitted earlier Analytics changes are preserved.

Remaining backlog: repository-wide ESLint debt and the ten inherited integration
file findings; Vite main-chunk size warning; Mongoose new-option deprecation;
browser-scoped stock recovery (different idempotency keys remain separate
operations); missing quarantine audit-history read endpoint and quarantine version
precondition; single-node failover limitation; dedicated Doctor and Department
browser regression coverage. None is claimed resolved by this step.
