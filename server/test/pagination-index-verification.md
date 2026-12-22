# Pagination index verification (Phase 7C.3)

The Phase 7C.3B/3C measurements used deterministic synthetic records on the
dedicated MongoDB 7.0 replica set at `127.0.0.1:37017`, never patient data or
Atlas. The medium dataset contained 10,000 patients, 500 doctors and 50,000
appointments. Query plans were unhinted and page results/counts were identical
before and after each candidate. `executionTimeMillis` is a local page-query
observation, not HTTP endpoint latency or production performance.

| Selected schema index | Representative medium page: documents examined before → after | Blocking sort | Local index storage |
| --- | ---: | --- | ---: |
| `patients`: `{createdAt:-1,_id:-1}` | active admin page: 10,000 → 11 | removed | 102,400 bytes |
| `appointments`: `{appointmentDate:-1,startTime:-1,_id:-1}` | admin page: 50,000 → 10 | removed | 512,000 bytes |
| `appointments`: `{patient:1,appointmentDate:-1,startTime:-1,_id:-1}` | patient page: 5,000 → 10 | removed | 1,859,584 bytes |

Combined measured storage is 2,473,984 bytes (about 2.36 MiB) at this synthetic
size. A later medium rerun confirmed that the guarded harness built all three
schema indexes. It temporarily removed only these three indexes in its random
disposable database to reproduce the original baseline, then added each
individually. The unhinted winning plans used the corresponding schema index,
with no blocking sort; returned pages and counts remained identical.

The patient-scoped index has the largest storage cost. Booking inserts must
maintain both new appointment indexes inside the existing transaction. Current
status transitions update `status`, which is not a field in these new indexes.
The benchmark did not measure booking write latency, transaction contention,
index-build impact or production storage. Preserve the existing booking and
status transaction tests, and monitor these costs after controlled deployment.

The two doctor candidates (`{createdAt:-1,_id:-1}` and
`{isActive:1,name:1,_id:1}`) remain deferred. Their plans examined fewer
documents at 500 synthetic doctors, but measured page time was 0 ms both before
and after; additional schema indexes are not justified by that timing evidence.
Default list counts, joined searches, summary aggregations and substring regex
searches are separate work. Deep offset pages still scan skipped index keys.

## Reproduce locally

Start the dedicated disposable replica set as described in [README.md](README.md),
then run from the repository root:

```sh
MEDIFLOW_RUN_MONGO_INTEGRATION=1 MEDIFLOW_RUN_INDEX_BENCHMARK=1 \
  MEDIFLOW_INDEX_BENCH_SCENARIO=medium \
  node --test server/test/index-pagination.performance.test.js \
  > /tmp/mediflow-index-schema-benchmark.txt 2>&1
MEDIFLOW_RUN_MONGO_INTEGRATION=1 node --test server/test/*.integration.test.js
```

The benchmark prints `INDEX_BENCHMARK_RESULT` JSON with plan stages, selected
index names, examined documents/keys, returned count, execution time, index
storage and page/count equivalence. Omit `MEDIFLOW_INDEX_BENCH_SCENARIO` to run
both small and medium sizes. It creates and drops a random
`mediflow_integration_...` database; it does not modify the development database.

## Controlled deployment

Production startup currently calls `mongoose.connect()` without disabling
Mongoose `autoIndex`; a new application version may therefore initiate index
builds on startup. Before deploying, inventory deployed indexes with
`db.patients.getIndexes()` and `db.appointments.getIndexes()`, estimate build
capacity and coordinate a controlled build window. These exact non-unique
definitions can be built deliberately by an authorized operator:

```javascript
db.patients.createIndex({ createdAt: -1, _id: -1 })
db.appointments.createIndex({ appointmentDate: -1, startTime: -1, _id: -1 })
db.appointments.createIndex({ patient: 1, appointmentDate: -1, startTime: -1, _id: -1 })
```

Verify with `getIndexes()` and representative unhinted `explain('executionStats')`
plans before routing traffic to the new version. If automatic startup builds are
unacceptable, explicitly configure/disable `autoIndex` in a separate deployment
change; an environment variable alone does not change the current code. Do not
use `syncIndexes()` or drop existing indexes. No Atlas indexes were changed in
this phase.

## Phase 7C.4–7C.5 closeout

**Completed:** Admin patient, doctor and shared appointment lists use bounded
database pagination and deterministic sorts; doctor selection remains searchable
past the first page. The three schema indexes above were selected from local
unhinted query plans. At the medium synthetic size, their representative page
reads examined 10,000 → 11, 50,000 → 10 and 5,000 → 10 documents and no longer
used a blocking sort. Counts and returned pages matched before/after. The real
MongoDB integration suite passed 218/218 after the schema additions. Earlier
offline baselines were 215 backend and 196 frontend passes; they were not rerun
for this documentation-only closeout. The separate Analytics Step 6G campaign
measured HTTP responses and reconciliation, with its own dataset and caveats.

| Remaining query | Classification | Evidence and next trigger |
| --- | --- | --- |
| Patient counts and appointment status summaries | Future optimization for larger production workloads | The new indexes improved page reads, while the medium benchmark's active-patient and admin-appointment count plans still examined 10,000 and 50,000 records. Appointment status summaries group all role-scoped records. Measure full endpoint latency and count plans at expected production volume before changing exact totals. |
| Admin doctor linked-field search | Acceptable for current portfolio/demo workload | Search joins accounts/departments before matching case-insensitive substrings; ordinary list indexes do not resolve that join/search. The deferred doctor indexes had no measured time benefit at 500 synthetic doctors. Revisit with a larger directory and search usage data. |
| Doctor patient list | Future optimization for larger production workloads | It groups all appointments for one doctor by patient, joins names and sorts a computed lowercase name before paginating. Keep appointment-scoped ownership and exact per-patient counts; measure high-volume doctor histories before redesign. |
| Patient medical records | Acceptable for current portfolio/demo workload | An owner match limits released records, but joins, optional doctor-name search and date filtering precede the facet and sort on a joined appointment date. No measured bottleneck; preserve release-only access and snapshot fields. |
| Invoice and payment history | Future optimization for larger production workloads | Invoice payment status and balances derive from payments; payment history sorts inside a lookup facet. Do not replace exact financial arithmetic or a consistent snapshot with approximate counts/caches. Profile separately if invoices or payments per invoice become large. |
| Activity feed | Future optimization for larger production workloads | The admin-only feed unions four sources, groups stock movements by operation, then globally sorts/counts. It has a 10-second query cap. Measure source cardinalities, spills and default-range latency before changing cross-source ordering. |
| Analytics Overview | Already addressed for current workload; future scaling work remains | Step 6G reduced Overview from 21 to 19 top-level aggregations while preserving one snapshot, deadlines and exact reconciliation. Its larger synthetic default median was 1,759.9 ms; parallelizing operations within the snapshot is not an approved shortcut. |
| Public department directory | Acceptable for current portfolio/demo workload | Public departments are paginated; the patient portal's active-department selector fetches all names. Measure the number of departments before adding a selector contract or cache. |
| Analytics Financial | Requires attention before deployment **if** expected data approaches the larger synthetic workload | Step 6G measured roughly 2.7-second default responses and a >5-second worst candidate-index matrix response at 8,334 invoices/7,896 payments. Its exact all-history balances and attribution dominate; the new pagination indexes do not address them. Set a workload/SLO target and profile this endpoint before claiming readiness at that scale. |

**Deployment verification:** Inventory actual Atlas indexes before rollout; the
three new declarations are not evidence that Atlas has them. Current startup does
not disable Mongoose `autoIndex`, so coordinate deliberate builds or make a
separate, explicit startup configuration change before deploying. Verify exact
index keys, unhinted plans, count costs, build impact and booking write latency
under representative load. Preserve all existing indexes. No Atlas connection or
index operation was performed for this closeout.

Phase 7C is complete for the scoped portfolio optimization work. Unrestricted
production scalability is not established by these local synthetic measurements.
