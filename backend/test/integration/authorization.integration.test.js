const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support');

const { skipReason, whenConfigured, clearAll, connect, disconnect, api, createUser, createBranch, createVehicle, tokenFor, inDays, models } = support;

const opts = { skip: skipReason };

before(whenConfigured(connect));
after(whenConfigured(disconnect));
beforeEach(whenConfigured(clearAll));

const bearer = (user) => `Bearer ${tokenFor(user)}`;

test('rbac: a client cannot list the admin user directory', opts, async () => {
  const user = await createUser({ role: 'user' });
  const res = await api.get('/api/admin/users').set('Authorization', bearer(user));
  assert.equal(res.status, 403);
});

test('rbac: an agency manager can list the admin user directory', opts, async () => {
  const manager = await createUser({ role: 'agency_manager' });
  const res = await api.get('/api/admin/users').set('Authorization', bearer(manager));
  assert.equal(res.status, 200);
});

test('rbac: an admin can list the admin user directory', opts, async () => {
  const admin = await createUser({ role: 'admin' });
  const res = await api.get('/api/admin/users').set('Authorization', bearer(admin));
  assert.equal(res.status, 200);
});

test('rbac: a client cannot change a booking status', opts, async () => {
  const client = await createUser({ role: 'user' });
  const branch = await createBranch();
  const vehicle = await createVehicle(branch);
  const booking = await models.Booking.create({
    customer: client._id,
    vehicle: vehicle._id,
    pickupBranch: branch._id,
    returnBranch: branch._id,
    startAt: new Date(inDays(5)),
    endAt: new Date(inDays(7)),
    pricing: { dailyRateCents: 5000, rentalDays: 2, subtotalCents: 10000, totalCents: 10000, currency: 'EUR' },
    status: 'confirmed',
  });

  const res = await api.patch(`/api/bookings/${booking._id}/status`)
    .set('Authorization', bearer(client))
    .send({ status: 'active' });
  assert.equal(res.status, 403);
});

test('rbac: a client cannot create a vehicle', opts, async () => {
  const client = await createUser({ role: 'user' });
  const res = await api.post('/api/vehicles').set('Authorization', bearer(client)).send({});
  assert.equal(res.status, 403);
});

test('rbac: a client can read its own bookings list', opts, async () => {
  const client = await createUser({ role: 'user' });
  const res = await api.get('/api/bookings/mine').set('Authorization', bearer(client));
  assert.equal(res.status, 200);
});

// T12: branch creation is admin-only; a manager may only update its own branches
const branchPayload = () => ({
  name: 'Agence Lille',
  code: `LIL${Date.now() % 100000}`,
  address: { street: '1 rue X', city: 'Lille', postalCode: '59000', country: 'FR' },
});

test('rbac: an agency manager cannot create a branch', opts, async () => {
  const own = await createBranch();
  const manager = await createUser({ role: 'agency_manager', branchIds: [own._id] });
  const res = await api.post('/api/branches').set('Authorization', bearer(manager)).send(branchPayload());
  assert.equal(res.status, 403);
  assert.equal(await models.Branch.countDocuments({}), 1);
});

test('rbac: an admin can create a branch', opts, async () => {
  const admin = await createUser({ role: 'admin' });
  const res = await api.post('/api/branches').set('Authorization', bearer(admin)).send(branchPayload());
  assert.equal(res.status, 201);
});

test('rbac: an agency manager cannot update a branch outside its scope', opts, async () => {
  const own = await createBranch();
  const other = await createBranch({ name: 'Other' });
  const manager = await createUser({ role: 'agency_manager', branchIds: [own._id] });
  const res = await api.patch(`/api/branches/${other._id}`)
    .set('Authorization', bearer(manager))
    .send({ name: 'Hijacked' });
  assert.equal(res.status, 403);
  const reloaded = await models.Branch.findById(other._id).lean();
  assert.equal(reloaded.name, 'Other');
});

test('rbac: an agency manager can update its own branch', opts, async () => {
  const own = await createBranch();
  const manager = await createUser({ role: 'agency_manager', branchIds: [own._id] });
  const res = await api.patch(`/api/branches/${own._id}`)
    .set('Authorization', bearer(manager))
    .send({ name: 'Renamed' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.name, 'Renamed');
});

test('rbac: an admin can update any branch', opts, async () => {
  const branch = await createBranch();
  const admin = await createUser({ role: 'admin' });
  const res = await api.patch(`/api/branches/${branch._id}`)
    .set('Authorization', bearer(admin))
    .send({ name: 'Admin edit' });
  assert.equal(res.status, 200);
});

// T13: GET /api/branches reads an optional token so staff can list inactive branches
const listBranchNames = async (token) => {
  let req = api.get('/api/branches?includeInactive=true&limit=50');
  if (token) req = req.set('Authorization', token);
  const res = await req;
  assert.equal(res.status, 200);
  return res.body.data.map((b) => b.name).sort();
};

const seedBranchesWithInactive = async () => {
  const active = await createBranch({ name: 'Active' });
  const closedOwn = await createBranch({ name: 'ClosedOwn', isActive: false });
  await createBranch({ name: 'ClosedOther', isActive: false });
  return { active, closedOwn };
};

test('branches: anonymous includeInactive=true → inactive branches excluded', opts, async () => {
  await seedBranchesWithInactive();
  assert.deepEqual(await listBranchNames(), ['Active']);
});

test('branches: invalid token is treated as anonymous (no 401)', opts, async () => {
  await seedBranchesWithInactive();
  assert.deepEqual(await listBranchNames('Bearer not-a-valid-token'), ['Active']);
});

test('branches: admin includeInactive=true → inactive branches included', opts, async () => {
  await seedBranchesWithInactive();
  const admin = await createUser({ role: 'admin' });
  assert.deepEqual(await listBranchNames(bearer(admin)), ['Active', 'ClosedOther', 'ClosedOwn']);
});

test('branches: manager includeInactive=true → only its own inactive branches', opts, async () => {
  const { active, closedOwn } = await seedBranchesWithInactive();
  const manager = await createUser({ role: 'agency_manager', branchIds: [active._id, closedOwn._id] });
  assert.deepEqual(await listBranchNames(bearer(manager)), ['Active', 'ClosedOwn']);
});

test('branches: disabled admin account is treated as anonymous', opts, async () => {
  await seedBranchesWithInactive();
  const admin = await createUser({ role: 'admin', isActive: false });
  assert.deepEqual(await listBranchNames(bearer(admin)), ['Active']);
});

// T14: an agency manager only sees users within its branches
const bookingAt = (customer, vehicle, branch) => models.Booking.create({
  customer: customer._id,
  vehicle: vehicle._id,
  pickupBranch: branch._id,
  returnBranch: branch._id,
  startAt: new Date(inDays(5)),
  endAt: new Date(inDays(7)),
  pricing: { dailyRateCents: 5000, rentalDays: 2, subtotalCents: 10000, totalCents: 10000, currency: 'EUR' },
  status: 'confirmed',
});

const userDirectoryFixture = async () => {
  const own = await createBranch();
  const other = await createBranch();
  const manager = await createUser({ role: 'agency_manager', branchIds: [own._id] });
  const colleague = await createUser({ role: 'agency_manager', branchIds: [own._id] });
  const foreignManager = await createUser({ role: 'agency_manager', branchIds: [other._id] });
  const admin = await createUser({ role: 'admin' });
  const legacyAdmin = await createUser({ role: 'user', isAdmin: true, branchIds: [own._id] });
  const ownCustomer = await createUser({ role: 'user' });
  const foreignCustomer = await createUser({ role: 'user' });
  const idleCustomer = await createUser({ role: 'user' });
  await bookingAt(ownCustomer, await createVehicle(own), own);
  await bookingAt(foreignCustomer, await createVehicle(other), other);
  await bookingAt(legacyAdmin, await createVehicle(own), own);
  return { manager, colleague, foreignManager, admin, legacyAdmin, ownCustomer, foreignCustomer, idleCustomer };
};

test('rbac: a manager lists only its customers and branch staff', opts, async () => {
  const f = await userDirectoryFixture();
  const res = await api.get('/api/admin/users?limit=100').set('Authorization', bearer(f.manager));
  assert.equal(res.status, 200);
  const ids = res.body.data.map((u) => String(u._id)).sort();
  const expected = [f.manager, f.colleague, f.ownCustomer].map((u) => String(u._id)).sort();
  assert.deepEqual(ids, expected);
  assert.equal(res.body.data.some((u) => u.role === 'admin'), false);
});

test('rbac: a manager cannot list admins even when filtering on the admin role', opts, async () => {
  const f = await userDirectoryFixture();
  const res = await api.get('/api/admin/users?role=admin').set('Authorization', bearer(f.manager));
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 0);
});

test('rbac: a manager gets 404 for an admin or an out-of-scope account', opts, async () => {
  const f = await userDirectoryFixture();
  for (const target of [f.admin, f.legacyAdmin, f.foreignManager, f.foreignCustomer, f.idleCustomer]) {
    const res = await api.get(`/api/admin/users/${target._id}`).set('Authorization', bearer(f.manager));
    assert.equal(res.status, 404, `expected 404 for ${target.email}`);
  }
});

test('rbac: a manager can read its customer and its colleague', opts, async () => {
  const f = await userDirectoryFixture();
  for (const target of [f.ownCustomer, f.colleague]) {
    const res = await api.get(`/api/admin/users/${target._id}`).set('Authorization', bearer(f.manager));
    assert.equal(res.status, 200);
    assert.equal(String(res.body.data._id), String(target._id));
  }
});

test('rbac: an admin still lists and reads every account', opts, async () => {
  const f = await userDirectoryFixture();
  const res = await api.get('/api/admin/users?limit=100').set('Authorization', bearer(f.admin));
  assert.equal(res.status, 200);
  assert.equal(res.body.data.length, 8);
  const detail = await api.get(`/api/admin/users/${f.legacyAdmin._id}`).set('Authorization', bearer(f.admin));
  assert.equal(detail.status, 200);
});

// T15: an admin cannot demote or deactivate themselves, and one active admin remains
test('rbac: an admin cannot change their own role or status (403)', opts, async () => {
  const admin = await createUser({ role: 'admin' });
  for (const body of [{ role: 'user' }, { isActive: false }]) {
    const res = await api.patch(`/api/admin/users/${admin._id}`).set('Authorization', bearer(admin)).send(body);
    assert.equal(res.status, 403, JSON.stringify(body));
  }
  const del = await api.delete(`/api/admin/users/${admin._id}`).set('Authorization', bearer(admin));
  assert.equal(del.status, 403);
  const stored = await models.User.findById(admin._id).lean();
  assert.equal(stored.role, 'admin');
  assert.equal(stored.isActive, true);
});

test('rbac: an admin can demote another admin while one remains', opts, async () => {
  const admin = await createUser({ role: 'admin' });
  const other = await createUser({ role: 'admin' });
  const res = await api.patch(`/api/admin/users/${other._id}`).set('Authorization', bearer(admin)).send({ role: 'user' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.role, 'user');
});

test('rbac: demoting a legacy isAdmin account takes effect', opts, async () => {
  const admin = await createUser({ role: 'admin' });
  const legacy = await createUser({ role: 'user', isAdmin: true });
  const res = await api.patch(`/api/admin/users/${legacy._id}`).set('Authorization', bearer(admin)).send({ role: 'agency_manager' });
  assert.equal(res.status, 200);
  const stored = await models.User.findById(legacy._id).lean();
  assert.equal(stored.role, 'agency_manager');
  assert.equal(stored.isAdmin, false);
  // The demoted account no longer passes an admin-only route.
  const del = await api.delete(`/api/admin/users/${admin._id}`).set('Authorization', bearer(legacy));
  assert.equal(del.status, 403);
});

test('rbac: two admins demoting each other at once leave at least one active admin', opts, async () => {
  for (let round = 0; round < 5; round += 1) {
    await clearAll();
    const a = await createUser({ role: 'admin' });
    const b = await createUser({ role: 'admin' });
    const results = await Promise.all([
      api.patch(`/api/admin/users/${b._id}`).set('Authorization', bearer(a)).send({ role: 'user' }),
      api.delete(`/api/admin/users/${a._id}`).set('Authorization', bearer(b))
    ]);
    for (const res of results) assert.ok([200, 403, 409].includes(res.status), String(res.status));
    const admins = await models.User.countDocuments({ role: 'admin', isActive: true });
    assert.ok(admins >= 1, `round ${round}: no active admin left`);
  }
});
