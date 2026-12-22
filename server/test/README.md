# MediFlow MongoDB integration tests

The suite uses Node's built-in test runner, the installed server dependencies,
real Express endpoints and a real MongoDB replica set. Run these commands from
the repository root with Node.js 20.19 or newer and the server dependencies
already available.

## Start the dedicated replica set

With Docker already available, start a disposable MongoDB container on a
dedicated port. The port is published only on your machine's loopback interface.
If port 37017 is already in use, resolve that before continuing.

```sh
docker run --rm -d --name mediflow-integration-mongo \
  -p 127.0.0.1:37017:37017 \
  mongo:7.0 mongod --port 37017 --replSet mediflow-integration --bind_ip_all
```

Wait for MongoDB to accept connections, then initialize the one-member set:

```sh
docker exec mediflow-integration-mongo mongosh --quiet --host 127.0.0.1 --port 37017 \
  --eval 'rs.initiate({_id: "mediflow-integration", members: [{_id: 0, host: "localhost:37017"}]})'
```

Check that this member has become primary. Repeat this command until it prints
`true`.

```sh
docker exec mediflow-integration-mongo mongosh --quiet --host 127.0.0.1 --port 37017 \
  --eval 'db.hello().isWritablePrimary'
```

## Run the tests

Run the isolated server tests at any time. They use in-memory fixtures and no database.

```sh
node --test server/test/*.isolated.test.js
```

After the replica-set readiness check prints `true`, run all three integration suites:

```sh
MEDIFLOW_RUN_MONGO_INTEGRATION=1 node --test \
  server/test/inventory.integration.test.js \
  server/test/billing.integration.test.js \
  server/test/patient-archive.integration.test.js
```

To run just the inventory suite:

```sh
MEDIFLOW_RUN_MONGO_INTEGRATION=1 node --test server/test/inventory.integration.test.js
```

After the tests finish, check that the database count is zero and stop the
disposable container:

```sh
docker exec mediflow-integration-mongo mongosh --quiet --host 127.0.0.1 --port 37017 \
  --eval 'db.adminCommand({listDatabases:1,nameOnly:true,filter:{name:/^mediflow_integration_/}}).databases.length'
docker stop mediflow-integration-mongo
```

The integration suites skip by default. When enabled they connect only to
`127.0.0.1:37017` and require the replica set named `mediflow-integration`.
Each run creates a randomly named `mediflow_integration_...` database and drops
that database during teardown. The test harness bypasses the application's
normal startup and dotenv loading. It supplies its own JWT signing key and uses
only generated dummy records.

In the patient archive suite, both HTTP requests reach the point just before writing to the patient while
their real database transactions are open. A test-only gate releases the chosen
request first, then releases the other after the first returns. Each commit
order is tested three times for admin booking and three times for patient
self-booking, with fresh fixtures. Two additional cases verify rollback after a
doctor overlap and after MongoDB rejects an audit record insert.

The billing suite checks MongoDB's actual unique indexes, exercises invoice and
payment races three times each with fresh fixtures, and uses a collection
validator to force a payment insert to fail after the transaction takes its lock.
It verifies real dashboard aggregations against fixed paise totals and UTC
dates. It also commits a payment between two queries in each dashboard endpoint
to check that both queries see the same database snapshot. These gates
coordinate real requests. The database reads, writes, and transactions all
execute in the disposable replica-set database.

The billing suite also downloads invoice and receipt PDFs from the real HTTP
endpoints. It checks authorization, record ownership, attachment headers, exact
INR values, and historical names after the live profiles change. Invoice and
payment documents are compared before and after PDF requests to detect any
financial writes. A test gate pauses one PDF request after its MongoDB snapshot
has been read. A second payment commits while the request waits. The pending
download contains the earlier balance and payment history, and a fresh download
contains the updated values and both receipts.

The inventory suite runs the production HTTP routes and aggregation pipelines.
Test gates coordinate overlapping transactions so either request can win.
Each order runs three times with fresh fixtures. Identical retries run three
times as well. Every race checks item and supplier counters, operation and
movement counts, and reconciles the receipt and movement ledger to the final
batch quantities. Scoped MongoDB collection validators force write failures to
check rollback. A fixed UTC clock keeps expiry tests reproducible. Some dummy
records are edited directly in the disposable database to represent historical
dates and malformed legacy data.

## Patient and Appointment analytics (Step 6C)

Use the same dedicated container and explicit opt-in for the focused suite:

```sh
MEDIFLOW_RUN_MONGO_INTEGRATION=1 node --test server/test/analytics.integration.test.js
```

This suite verifies real aggregation pipelines, distinct completed-patient history,
UTC boundaries, legacy/archived profiles, weekly/monthly buckets and read-only
snapshot consistency. Test gates insert a synthetic record between aggregate
queries. The pending response sees its original population and a fresh response
sees the newly committed record. Fixture writes are confined to the harness-owned
random database. Without explicit opt-in the parent integration test skips.


The Analytics suite also verifies Step 6D Clinical activity. It checks actual
Doctor/User directory joins, inactive and dangling historical attribution,
appointment department independence from current doctor department, global versus
per-group patient distinct counts, top-20 rankings and exact Other counts. A
concurrent transaction changes professional display names/statuses and inserts a
new appointment between response queries to verify one consistent snapshot.
The pending response retains its original names/counts and the next request sees
the newly committed data. All writes remain inside the disposable database.


## Financial and Inventory Analytics (Step 6E)

Run the complete four-suite command after the dedicated replica set is ready:

```sh
MEDIFLOW_RUN_MONGO_INTEGRATION=1 node --test \
  server/test/analytics.integration.test.js \
  server/test/billing.integration.test.js \
  server/test/inventory.integration.test.js \
  server/test/patient-archive.integration.test.js
```

The Analytics suite verifies authoritative Billing reconciliation and Inventory
acquisition valuation using controlled synthetic fixtures. Real payment and stock
issue API requests commit between report queries to verify snapshot consistency.
It also checks exact monetary limits and omitted ranking totals beyond 20 groups.
Each suite owns a separate randomly named database. All must be cleaned before
stopping the dedicated container. Existing management contracts have additional
complete JSON golden fixtures under `server/test/fixtures/`, captured from original
source using reusable synthetic records. They contain no live information.


## Centralized Overview (Step 6F)

The same complete four-suite command above verifies shared helper compatibility.
The Analytics suite compares Overview with all five domain endpoints, observes
19 sequential aggregate commands sharing one session/signal, and verifies snapshot
consistency during real payment and stock API commits and concurrent patient,
appointment and directory changes. A separate case verifies top-five department
rankings and that reads do not mutate financial or stock records.

`analytics-overview.isolated.test.js` verifies actual expression calculations and
compact composition. Resource tests use short injected test deadlines to verify
cancellation, safe 503 responses and a request-local aggregation cap across simulated
callback retries. The production Overview deadline is 15 seconds; ordinary domain
requests retain existing behavior. See `server/analytics/overview-api.md` for resource
limits, cleanup caveats and the complete synthetic response.


## Performance and hardening (Step 6G)

`analytics.performance.test.js` skips by default. Explicit benchmark AND MongoDB
opt-in are required. It reuses the same guarded loopback replica set and random
disposable database harness; it cannot select the development database. Benchmark
output is written only under `/tmp/mediflow-6g-...`. No fixture arrays or large
raw reports are committed.

```sh
MEDIFLOW_RUN_MONGO_INTEGRATION=1 MEDIFLOW_RUN_ANALYTICS_BENCHMARK=1 node --test server/test/analytics.performance.test.js
MEDIFLOW_RUN_MONGO_INTEGRATION=1 MEDIFLOW_RUN_ANALYTICS_BENCHMARK=1 MEDIFLOW_ANALYTICS_BENCH_PHASE=optimized node --test server/test/analytics.performance.test.js
MEDIFLOW_RUN_MONGO_INTEGRATION=1 MEDIFLOW_RUN_ANALYTICS_BENCHMARK=1 MEDIFLOW_ANALYTICS_BENCH_PHASE=current-schema MEDIFLOW_ANALYTICS_BENCH_DEFAULT_ONLY=1 node --test server/test/analytics.performance.test.js
```

The default benchmark records existing-index and temporary-candidate phases. The
optimized phase reads its candidate selections; current-schema measures final code
without those additions. `MEDIFLOW_ANALYTICS_BENCH_SCENARIOS=small` can restrict a
repeat. All six endpoints get one warm-up and five measured requests per range.
See `server/analytics/performance-verification.md` for actual results and caveats.

The isolated hardening sweep checks authorization, malformed/repeated parameters,
privacy, safe query timeout errors, combined snapshot equivalence, client signals
and fixture invariants. Real Analytics integration cases verify patient reactivation
snapshot consistency, actual MongoDB maxTimeMS cancellation and ended sessions after
client disconnect. The read-only stress pipeline exists only in its test fixture
and uses a one-millisecond execution cap; production limits are unchanged.

## Pagination index benchmark (Phase 7C.3B)

With the dedicated local replica set described above running, explicitly enable
the benchmark from the repository root:

```sh
MEDIFLOW_RUN_MONGO_INTEGRATION=1 MEDIFLOW_RUN_INDEX_BENCHMARK=1 \
  node --test server/test/index-pagination.performance.test.js \
  > /tmp/mediflow-index-benchmark-output.txt 2>&1
```

The benchmark uses the guarded random `mediflow_integration_...` database, creates
synthetic 1,000/100/5,000 and 10,000/500/50,000 patient/doctor/appointment
datasets, and prints one `INDEX_BENCHMARK_RESULT` JSON line per size. Set
`MEDIFLOW_INDEX_BENCH_SCENARIO=medium` to measure only the medium dataset. The
guarded harness creates schema indexes, then the benchmark temporarily removes
only the three selected indexes in its disposable database to reproduce the
original baseline. For each of five candidates it compares unhinted list and
count plans on the same data, checks returned records and counts, records index
storage, and drops the candidate.
The integration harness drops the entire benchmark database at test completion.
Without both environment flags the benchmark skips. The benchmark measures direct
database page and count queries; it does not measure HTTP, populate, search joins,
summary aggregations or full endpoint latency. Do not treat these results as
production performance measurements or change schema indexes without reviewing
the recorded plans. See [pagination-index-verification.md](pagination-index-verification.md)
for actual findings and controlled deployment guidance.

## CSV and PDF report exports (Steps 6J.1–6J.2)

Run the focused isolated tests with
`node --test server/test/report-exports.isolated.test.js`. With the dedicated
local replica set running, enable the real report-export suite with
`MEDIFLOW_RUN_MONGO_INTEGRATION=1 node --test server/test/report-exports.integration.test.js`.
The suite uses the same disposable-database guard as the four Analytics, Billing,
Inventory and patient-archive regression suites. It parses CSV downloads and checks PDF drawing streams,
checks stable-fixture reconciliation and exercises authorization, concurrent
snapshot reads, database execution limits and client disconnect cleanup. The PDF
cases also cover unsupported font characters and exact Financial and Inventory
values. Inspect PDF samples in a local viewer for visual layout verification.

The endpoint and sample schema are documented in
[the export API reference](../reporting/report-exports-api.md).
