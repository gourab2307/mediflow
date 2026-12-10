const assert = require('node:assert/strict');
const { IncomingMessage, ServerResponse } = require('node:http');
const { Duplex } = require('node:stream');
const express = require('express');
const mongoose = require('mongoose');
const { runAnalyticsPipeline } = require('./analytics-pipeline');
const Patient = require('../../models/Patient');
const Appointment = require('../../models/Appointment');
const Event = require('../../models/PatientLifecycleEvent');
const Doctor = require('../../models/Doctor');
const Department = require('../../models/Department');
const User = require('../../models/User');
const reportingModels = Object.fromEntries(['Invoice', 'Payment', 'InventoryItem', 'InventoryBatch', 'Supplier', 'StockMovement', 'InventoryOperation'].map((name) => [name, require('../../models/' + name)]));
const reportingKeys = { Invoice: 'invoices', Payment: 'payments', InventoryItem: 'items', InventoryBatch: 'batches', Supplier: 'suppliers', StockMovement: 'movements', InventoryOperation: 'operations' };
const oid = () => new mongoose.Types.ObjectId();
const date = (text) => new Date(text.length === 10 ? text + 'T00:00:00Z' : text);
function mockAggregations(t, data) {
  const calls = [];
  for (const [Model, key] of [[Patient, 'patients'], [Appointment, 'appointments'], [Event, 'events'], [Doctor, 'doctors'], [Department, 'departments'], [User, 'users'], ...Object.entries(reportingModels).map(([name, Model]) => [Model, reportingKeys[name]])]) {
    t.mock.method(Model, 'aggregate', (pipeline) => {
      const call = { key, pipeline };
      calls.push(call);
      const query = {
        option(options) { call.options = options; return this; },
        session(session) { call.session = session; return this; },
        then(resolve, reject) {
          return Promise.resolve().then(() => runAnalyticsPipeline(data[key] ?? [], pipeline,
            { [Appointment.collection.name]: data.appointments ?? [], [Doctor.collection.name]: data.doctors ?? [],
              [Department.collection.name]: data.departments ?? [], [User.collection.name]: data.users ?? [],
              [Patient.collection.name]: data.patients ?? [], ...Object.fromEntries(Object.entries(reportingModels).map(([name, Model]) => [Model.collection.name, data[reportingKeys[name]] ?? []])) })).then(resolve, reject);
        },
      };
      return query;
    });
  }
  return calls;
}
function request(router, path, token, prefix = '/api/analytics') {
  const app = express();
  app.use(prefix, router);
  const chunks = [];
  const socket = new Duplex({ read() {}, write(chunk, encoding, done) { chunks.push(Buffer.from(chunk)); done(); } });
  const req = new IncomingMessage(socket);
  req.method = 'GET'; req.url = prefix + path;
  if (token) req.headers.authorization = 'Bearer ' + token;
  req.push(null); req.complete = true;
  const res = new ServerResponse(req); res.assignSocket(socket);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Analytics request timed out')), 3000);
    res.on('finish', () => {
      clearTimeout(timer);
      try { resolve({ status: res.statusCode, cache: res.getHeader('Cache-Control'), body: JSON.parse(Buffer.concat(chunks).toString().split('\r\n\r\n')[1]) }); }
      catch (error) { reject(error); }
    });
    app(req, res);
  });
}
function assertResources(calls, session) {
  assert.ok(calls.length > 0);
  for (const call of calls) {
    assert.equal(call.session, session);
    assert.deepEqual(call.options, { maxTimeMS: 5000 });
  }
}
module.exports = { oid, date, mockAggregations, request, assertResources };
