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
