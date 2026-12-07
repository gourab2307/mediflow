const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { dirname, resolve } = require('node:path');
const { compileFunction } = require('node:vm');
const mongoose = require('mongoose');

const replicaSet = 'mediflow-integration';
const testUri = 'mongodb://127.0.0.1:37017/?replicaSet=mediflow-integration&directConnection=true';

function loadApp() {
  const filename = resolve(__dirname, '../../index.js');
  const source = readFileSync(filename, 'utf8');
  const startup = /^startServer\(\);\s*$/m;
  if (!startup.test(source)) throw new Error('Could not isolate server/index.js startup.');

  // Use the real route registrations. The harness owns the connection and listener.
  const runEntry = compileFunction(
    source.replace(startup, 'module.exports = app;'),
    ['require', 'module', '__filename', '__dirname'],
    { filename }
  );
  const requireFromEntry = createRequire(filename);
  const entry = { exports: {} };
  runEntry(
    (name) => name === 'dotenv' ? { config() {} } : requireFromEntry(name),
    entry,
    filename,
    dirname(filename)
  );
  return entry.exports;
}

async function startIntegrationApp(t) {
  if (process.env.MEDIFLOW_RUN_MONGO_INTEGRATION !== '1') {
    throw new Error('Set MEDIFLOW_RUN_MONGO_INTEGRATION=1 to enable the isolated suite.');
  }
  if (mongoose.connection.readyState !== 0 || mongoose.modelNames().length !== 0) {
    throw new Error('Start the integration suite in a fresh Node process.');
  }

  const dbName = 'mediflow_integration_' + randomUUID().replaceAll('-', '');
  let ownsDatabase = false;
  let server;
  t.after(async () => {
    try {
      if (server?.listening) await new Promise((done) => server.close(done));
      if (ownsDatabase && mongoose.connection.db?.databaseName === dbName) {
        await mongoose.connection.dropDatabase();
      }
    } finally {
      try {
        await mongoose.disconnect();
      } finally {
        delete process.env.JWT_SECRET;
      }
    }
  });

  try {
    await mongoose.connect(testUri, {
      dbName,
      serverSelectionTimeoutMS: 3000,
      autoCreate: false,
      autoIndex: false,
    });
  } catch {
    throw new Error('The dedicated test replica set is unavailable on 127.0.0.1:37017. See server/test/README.md.');
  }

  const db = mongoose.connection.db;
  const hello = await db.admin().command({ hello: 1 });
  if (hello.setName !== replicaSet || hello.isWritablePrimary !== true ||
      db.databaseName !== dbName || (await db.listCollections().toArray()).length !== 0) {
    throw new Error('Integration tests require the dedicated replica-set primary and an empty test database.');
  }
  ownsDatabase = true;

  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const app = loadApp();
  for (const Model of Object.values(mongoose.models)) {
    await Model.createCollection();
    await Model.createIndexes();
  }

  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { db, models: mongoose.models, baseUrl: 'http://127.0.0.1:' + server.address().port };
}

module.exports = { loadApp, startIntegrationApp };
