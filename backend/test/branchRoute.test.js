const { test } = require('node:test');
const assert = require('node:assert/strict');

const router = require('../routes/branchRoute');
const auth = require('../middlewares/auth');

/**
 * Regression tests for the public branch endpoints.
 *
 * The vehicle catalogue and the vehicle detail page fetch the branch list for
 * anonymous visitors (agency filter / pickup-return selection). If GET
 * /branches is guarded by auth, anonymous users get a 401 and are bounced to
 * /login, making the catalogue look private. Only writes may require auth.
 */

const findHandlers = (method, path) => {
  const layer = router.stack.find(
    (entry) => entry.route && entry.route.path === path && entry.route.methods[method]
  );
  assert.ok(layer, `route ${method.toUpperCase()} ${path} should exist`);
  return layer.route.stack.map((step) => step.handle);
};

test('GET /branches is public (optional auth only)', () => {
  const handlers = findHandlers('get', '/');
  assert.ok(
    !handlers.includes(auth.check),
    'GET /branches must not require authentication'
  );
  assert.ok(
    handlers.includes(auth.optional),
    'GET /branches must read an optional token (T13: includeInactive for staff)'
  );
});

test('GET /branches/:id is public (no auth middleware)', () => {
  const handlers = findHandlers('get', '/:id');
  assert.ok(
    !handlers.includes(auth.check),
    'GET /branches/:id must not require authentication'
  );
});

test('branch write routes still require authentication', () => {
  const cases = [
    ['post', '/'],
    ['patch', '/:id'],
    ['delete', '/:id'],
  ];

  cases.forEach(([method, path]) => {
    const handlers = findHandlers(method, path);
    assert.ok(
      handlers.includes(auth.check),
      `${method.toUpperCase()} ${path} must require authentication`
    );
  });
});

// ---------------------------------------------------------------------------
// T12: branch creation is admin-only; a manager may only update its branches
// ---------------------------------------------------------------------------

const User = require('../models/user');
const Branch = require('../models/branch');

const OWN_BRANCH = '64b000000000000000000001';
const OTHER_BRANCH = '64b000000000000000000002';
const ROLES = {
  admin: { _id: 'u-admin', role: 'admin', branchIds: [] },
  legacyAdmin: { _id: 'u-legacy', role: 'user', isAdmin: true, branchIds: [] },
  manager: { _id: 'u-manager', role: 'agency_manager', branchIds: [OWN_BRANCH] }
};

const makeRes = () => ({
  statusCode: null,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
});

// Runs every handler of a route after auth.check (role check, validators,
// controller) like Express would, with User and Branch lookups stubbed.
const runRoute = async (method, path, { user, params = {}, body = {}, branches = [] }) => {
  const handlers = findHandlers(method, path).filter((h) => h !== auth.check);
  const stubs = [
    [User, 'findById', () => ({ select: () => ({ lean: async () => user }) })],
    [Branch, 'findById', async (id) => {
      const found = branches.find((b) => String(b._id) === String(id));
      return found ? { ...found, save: async () => {} } : null;
    }],
    [Branch, 'findOne', async () => null],
    [Branch, 'create', async (doc) => ({ _id: 'new', ...doc })]
  ];
  const originals = stubs.map(([model, key]) => [model, key, model[key]]);
  stubs.forEach(([model, key, fn]) => { model[key] = fn; });

  const req = { userId: user._id, params, body, query: {}, headers: {}, path };
  const res = makeRes();
  try {
    for (const handler of handlers) {
      let nextCalled = false;
      let error;
      await handler(req, res, (err) => { nextCalled = true; error = err; });
      if (error) throw error;
      if (!nextCalled) break;
    }
  } finally {
    originals.forEach(([model, key, fn]) => { model[key] = fn; });
  }
  return res;
};

const newBranch = {
  name: 'Agence Lille',
  code: 'LIL',
  address: { street: '1 rue X', city: 'Lille', postalCode: '59000', country: 'FR' }
};
const existing = [
  { _id: OWN_BRANCH, name: 'Own', code: 'OWN', address: { city: 'Paris' } },
  { _id: OTHER_BRANCH, name: 'Other', code: 'OTH', address: { city: 'Lyon' } }
];

test('POST /branches by an agency_manager → 403', async () => {
  const res = await runRoute('post', '/', { user: ROLES.manager, body: newBranch });
  assert.equal(res.statusCode, 403);
});

test('POST /branches by an admin (role or legacy isAdmin) → 201', async () => {
  for (const user of [ROLES.admin, ROLES.legacyAdmin]) {
    const res = await runRoute('post', '/', { user, body: newBranch });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  }
});

test('PATCH /branches/:id by a manager outside its branches → 403', async () => {
  const res = await runRoute('patch', '/:id', {
    user: ROLES.manager, params: { id: OTHER_BRANCH }, body: { name: 'Hijack' }, branches: existing
  });
  assert.equal(res.statusCode, 403);
});

test('PATCH /branches/:id by a manager on an unknown ID → 403 (no existence probe)', async () => {
  const res = await runRoute('patch', '/:id', {
    user: ROLES.manager, params: { id: '64b0000000000000000000ff' }, body: { name: 'X' }, branches: existing
  });
  assert.equal(res.statusCode, 403);
});

test('PATCH /branches/:id by a manager on its own branch → 200', async () => {
  const res = await runRoute('patch', '/:id', {
    user: ROLES.manager, params: { id: OWN_BRANCH }, body: { name: 'Renamed' }, branches: existing
  });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.name, 'Renamed');
});

test('PATCH /branches/:id by an admin on any branch → 200', async () => {
  const res = await runRoute('patch', '/:id', {
    user: ROLES.admin, params: { id: OTHER_BRANCH }, body: { name: 'Admin edit' }, branches: existing
  });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});

test('PATCH /branches/:id by a client → 403', async () => {
  const res = await runRoute('patch', '/:id', {
    user: { _id: 'u-client', role: 'user', branchIds: [OWN_BRANCH] },
    params: { id: OWN_BRANCH }, body: { name: 'X' }, branches: existing
  });
  assert.equal(res.statusCode, 403);
});
