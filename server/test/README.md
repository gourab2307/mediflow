# Patient archive and booking integration tests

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

## Run and clean up

```sh
MEDIFLOW_RUN_MONGO_INTEGRATION=1 node --test server/test/patient-archive.integration.test.js
docker stop mediflow-integration-mongo
```

The suite skips by default. When enabled it connects only to
`127.0.0.1:37017` and requires the replica set named `mediflow-integration`.
Each run creates a randomly named `mediflow_integration_...` database and drops
that database during teardown. The test harness bypasses the application's
normal startup and dotenv loading. It supplies its own JWT signing key and uses
only generated dummy records.

Both HTTP requests reach the point just before writing to the patient while
their real database transactions are open. A test-only gate releases the chosen
request first, then releases the other after the first returns. Each commit
order is tested three times for admin booking and three times for patient
self-booking, with fresh fixtures. Two additional cases verify rollback after a
doctor overlap and after MongoDB rejects an audit record insert.
