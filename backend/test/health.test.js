const assert = require('node:assert/strict');
const test = require('node:test');
const request = require('supertest');
const mongoose = require('mongoose');

const app = require('../app');

// Shadows the connection state (and the ping used by the probes) with own
// properties for one test; deleting them restores mongoose's prototype getters.
const stubConnection = (t, { readyState, ping = async () => ({ ok: 1 }) }) => {
  const { connection } = mongoose;
  Object.defineProperty(connection, 'readyState', { value: readyState, configurable: true });
  Object.defineProperty(connection, 'db', {
    value: { admin: () => ({ ping }) },
    configurable: true
  });
  t.after(() => {
    delete connection.readyState;
    delete connection.db;
  });
};

test('GET /ready returns 200 when MongoDB is connected', async (t) => {
  stubConnection(t, { readyState: 1 });

  const res = await request(app).get('/ready');

  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'ready' });
});

test('GET /ready returns 503 when MongoDB is disconnected', async (t) => {
  stubConnection(t, { readyState: 0 });

  const res = await request(app).get('/ready');

  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { status: 'not ready' });
});

test('GET /ready returns 503 when the database ping fails', async (t) => {
  stubConnection(t, {
    readyState: 1,
    ping: async () => { throw new Error('ping failed'); }
  });

  const res = await request(app).get('/ready');

  assert.equal(res.status, 503);
});

test('GET /health/ready keeps answering like /ready', async (t) => {
  stubConnection(t, { readyState: 1 });
  assert.equal((await request(app).get('/health/ready')).status, 200);

  Object.defineProperty(mongoose.connection, 'readyState', { value: 0, configurable: true });
  assert.equal((await request(app).get('/health/ready')).status, 503);
});

test('GET /health/live does not depend on MongoDB', async (t) => {
  stubConnection(t, { readyState: 0 });

  const res = await request(app).get('/health/live');

  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'alive' });
});

test('unknown routes still return 404 after the readiness route', async () => {
  const res = await request(app).get('/does-not-exist');

  assert.equal(res.status, 404);
});
