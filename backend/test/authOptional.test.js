process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';
process.env.JWT_EXPIRES_IN = '1h';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const User = require('../models/user');
const auth = require('../middlewares/auth');

/**
 * auth.optional (T13): fills req.currentUser when a valid token of an active
 * account is present, and otherwise lets the request through anonymously.
 */

const USER_ID = '507f1f77bcf86cd799439011';
const sign = (payload, secret = process.env.JWT_SECRET) =>
  jwt.sign(payload, secret, { expiresIn: '1h', algorithm: 'HS256' });

const makeRes = () => ({
  statusCode: null,
  status(code) { this.statusCode = code; return this; },
  json() { return this; }
});

// Runs auth.optional with User.findById stubbed by `lookup`.
const run = async (header, lookup = async () => null) => {
  const original = User.findById;
  User.findById = () => ({ select: () => ({ lean: lookup }) });
  const req = { path: '/api/branches', get: () => header };
  const res = makeRes();
  let nextCalls = 0;
  try {
    await auth.optional(req, res, (err) => {
      assert.equal(err, undefined);
      nextCalls += 1;
    });
  } finally {
    User.findById = original;
  }
  assert.equal(nextCalls, 1, 'next must be called exactly once');
  assert.equal(res.statusCode, null, 'auth.optional must never respond');
  return req;
};

test('no Authorization header → anonymous', async () => {
  const req = await run(undefined);
  assert.equal(req.currentUser, undefined);
  assert.equal(req.userId, undefined);
});

test('valid token → currentUser with role and branchIds', async () => {
  const req = await run(`Bearer ${sign({ sub: USER_ID })}`, async () => ({
    _id: USER_ID, role: 'agency_manager', isActive: true, branchIds: ['b1']
  }));
  assert.equal(req.userId, USER_ID);
  assert.equal(req.currentUser.role, 'agency_manager');
  assert.deepEqual(req.currentUser.branchIds, ['b1']);
});

test('legacy isAdmin account → role admin', async () => {
  const req = await run(`Bearer ${sign({ sub: USER_ID })}`, async () => ({
    _id: USER_ID, role: 'user', isAdmin: true
  }));
  assert.equal(req.currentUser.role, 'admin');
});

test('invalid, expired or malformed tokens → anonymous, no 401', async () => {
  const headers = [
    'Bearer not-a-jwt',
    `Bearer ${sign({ sub: USER_ID }, 'another-secret-with-at-least-32-chars')}`,
    `Bearer ${jwt.sign({ sub: USER_ID, exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET)}`,
    `Bearer ${sign({ sub: 'not-an-object-id' })}`,
    `Token ${sign({ sub: USER_ID })}`,
    'Bearer'
  ];
  for (const header of headers) {
    const req = await run(header, async () => ({ _id: USER_ID, role: 'admin' }));
    assert.equal(req.currentUser, undefined, header);
  }
});

test('disabled or deleted account → anonymous', async () => {
  for (const user of [{ _id: USER_ID, role: 'admin', isActive: false }, null]) {
    const req = await run(`Bearer ${sign({ sub: USER_ID })}`, async () => user);
    assert.equal(req.currentUser, undefined);
  }
});

test('database error → anonymous, request continues', async () => {
  const req = await run(`Bearer ${sign({ sub: USER_ID })}`, async () => {
    throw new Error('db down');
  });
  assert.equal(req.currentUser, undefined);
});
