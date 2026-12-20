const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');

require('./helpers');

// The application limiter is built from the environment when the module loads:
// a tiny API limit proves the variable is honoured and lets the probe test
// exhaust it quickly. Each test file runs in its own process.
process.env.RATE_LIMIT_API_MAX = '3';

const app = require('../app');
const User = require('../models/user');
const { loginUser } = require('../controllers/userController');
const { loginValidation } = require('../validators/authValidator');
const { createRateLimiters, DEFAULT_API_MAX, DEFAULT_AUTH_MAX } = require('../middlewares/rateLimiter');

const PASSWORD = 'Secret123';
const passwordHash = bcrypt.hashSync(PASSWORD, 4);

// Login route as mounted in routes/userRoute.js, with a fresh limiter so the
// counters of one test never leak into another.
const loginApp = (env = {}) => {
  const { authLimiter } = createRateLimiters(env);
  const server = express();
  server.use(express.json());
  server.post('/login', authLimiter, loginValidation, loginUser);
  return server;
};

const stubUserLookup = (t, user) => {
  t.mock.method(User, 'findOne', () => ({ select: async () => user }));
};

const login = (server, password) => request(server)
  .post('/login')
  .send({ email: 'driver@example.com', password });

test('6 consecutive successful logins from the same IP are never limited', async (t) => {
  stubUserLookup(t, { id: '507f1f77bcf86cd799439011', name: 'Driver', role: 'user', password: passwordHash });
  const server = loginApp();

  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const res = await login(server, PASSWORD);
    assert.equal(res.status, 200, `login ${attempt}`);
  }
});

test('successful logins do not use up the failed-attempt budget', async (t) => {
  stubUserLookup(t, { id: '507f1f77bcf86cd799439011', name: 'Driver', role: 'user', password: passwordHash });
  const server = loginApp({ RATE_LIMIT_AUTH_MAX: '2' });

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    assert.equal((await login(server, PASSWORD)).status, 200);
  }
  assert.equal((await login(server, 'Wrong123')).status, 401);
  assert.equal((await login(server, 'Wrong123')).status, 401);
  assert.equal((await login(server, 'Wrong123')).status, 429);
});

test('the 11th consecutive failed login is rejected with 429', async (t) => {
  stubUserLookup(t, null);
  const server = loginApp();

  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const res = await login(server, 'Wrong123');
    assert.equal(res.status, 401, `failure ${attempt}`);
  }

  const res = await login(server, 'Wrong123');
  assert.equal(res.status, 429);
  assert.deepEqual(res.body, {
    success: false,
    message: 'Too many authentication attempts, please try again later'
  });
});

test('limits default to 1000 API requests and 10 failed authentications', async () => {
  assert.equal(DEFAULT_API_MAX, 1000);
  assert.equal(DEFAULT_AUTH_MAX, 10);

  const { apiLimiter, authLimiter } = createRateLimiters({});
  const server = express();
  server.get('/api', apiLimiter, (req, res) => res.json({}));
  server.get('/auth', authLimiter, (req, res) => res.json({}));

  assert.equal((await request(server).get('/api')).headers['ratelimit-limit'], '1000');
  assert.equal((await request(server).get('/auth')).headers['ratelimit-limit'], '10');
});

test('RATE_LIMIT_API_MAX and RATE_LIMIT_AUTH_MAX override the defaults', async () => {
  const { apiLimiter, authLimiter } = createRateLimiters({ RATE_LIMIT_API_MAX: '2500', RATE_LIMIT_AUTH_MAX: '25' });
  const server = express();
  server.get('/api', apiLimiter, (req, res) => res.json({}));
  server.get('/auth', authLimiter, (req, res) => res.json({}));

  assert.equal((await request(server).get('/api')).headers['ratelimit-limit'], '2500');
  assert.equal((await request(server).get('/auth')).headers['ratelimit-limit'], '25');
});

test('the application limits /api from the environment but never /health or /ready', async (t) => {
  // Probes report MongoDB as ready; the status itself is covered by health.test.js.
  const { connection } = mongoose;
  Object.defineProperty(connection, 'readyState', { value: 1, configurable: true });
  Object.defineProperty(connection, 'db', { value: { admin: () => ({ ping: async () => ({ ok: 1 }) }) }, configurable: true });
  t.after(() => {
    delete connection.readyState;
    delete connection.db;
  });

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const res = await request(app).get('/api/unknown-route');
    assert.equal(res.status, 404, `API request ${attempt}`);
    assert.equal(res.headers['ratelimit-limit'], '3');
  }
  assert.equal((await request(app).get('/api/unknown-route')).status, 429);

  for (const path of ['/health', '/health/live', '/health/ready', '/ready']) {
    const res = await request(app).get(path);
    assert.notEqual(res.status, 429, path);
    assert.equal(res.headers['ratelimit-limit'], undefined, path);
  }
});
