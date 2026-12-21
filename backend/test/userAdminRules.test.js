process.env.BCRYPT_ROUNDS = '4';
process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';
process.env.JWT_EXPIRES_IN = '1h';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const User = require('../models/user');
const { inviteUser, updateUser } = require('../controllers/userAdminController');

const USER_ID = '507f1f77bcf86cd799439011';
const OWN_BRANCH = '66f1a2b3c4d5e6f7a8b9c0d1';
const FOREIGN_BRANCH = '66f1a2b3c4d5e6f7a8b9c0d2';

const makeResponse = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  }
});

// Awaitable stand-in for a Mongoose query: supports the chained methods used by the controller.
const chain = (result) => {
  const query = {
    select: () => query,
    populate: () => query,
    lean: async () => result,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject)
  };
  return query;
};

const withStubs = async (stubs, fn) => {
  const originals = stubs.map(([target, key]) => [target, key, target[key]]);
  stubs.forEach(([target, key, impl]) => {
    target[key] = impl;
  });
  try {
    return await fn();
  } finally {
    originals.forEach(([target, key, original]) => {
      target[key] = original;
    });
  }
};

const run = async (handler, req) => {
  const res = makeResponse();
  const errors = [];
  await handler(req, res, (error) => errors.push(error));
  if (errors.length) throw errors[0];
  return res;
};

// Returns the given documents in order on successive User.findById calls.
const findByIdSequence = (...documents) => {
  let index = 0;
  return () => chain(documents[Math.min(index++, documents.length - 1)]);
};

test('invite: agency_manager cannot invite an admin', async () => {
  let created = false;
  const res = await withStubs([[User, 'create', async () => { created = true; }]], () =>
    run(inviteUser, {
      body: { name: 'Root', email: 'root@x.com', role: 'admin', branchIds: [] },
      currentUser: { role: 'agency_manager', branchIds: [OWN_BRANCH] }
    })
  );
  assert.equal(res.statusCode, 403);
  assert.equal(created, false);
});

test('invite: agency_manager cannot assign a branch outside their scope', async () => {
  let created = false;
  const res = await withStubs([[User, 'create', async () => { created = true; }]], () =>
    run(inviteUser, {
      body: { name: 'Agent', email: 'agent@x.com', role: 'user', branchIds: [FOREIGN_BRANCH] },
      currentUser: { role: 'agency_manager', branchIds: [OWN_BRANCH] }
    })
  );
  assert.equal(res.statusCode, 403);
  assert.equal(created, false);
});

test('invite: admin can invite an admin and the response carries no secret', async () => {
  const res = await withStubs([
    [User, 'findOne', async () => null],
    [User, 'create', async (doc) => ({ _id: USER_ID, name: doc.name, email: doc.email, role: doc.role, branchIds: [] })]
  ], () =>
    run(inviteUser, {
      body: { name: 'Root', email: 'root@x.com', role: 'admin' },
      currentUser: { isAdmin: true, role: 'user' }
    })
  );
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.data.role, 'admin');
  assert.equal('inviteToken' in res.body.data, false);
  assert.equal('tempPassword' in res.body.data, false);
});

test('update: agency_manager cannot promote a user to admin', async () => {
  let saved = false;
  const doc = { _id: USER_ID, role: 'user', branchIds: [], save: async () => { saved = true; } };
  const res = await withStubs([[User, 'findById', findByIdSequence(doc)]], () =>
    run(updateUser, {
      params: { id: USER_ID },
      body: { role: 'admin' },
      currentUser: { role: 'agency_manager', branchIds: [OWN_BRANCH] }
    })
  );
  assert.equal(res.statusCode, 403);
  assert.equal(saved, false);
});

test('update: agency_manager cannot assign a branch outside their scope', async () => {
  let saved = false;
  const doc = { _id: USER_ID, role: 'user', branchIds: [], save: async () => { saved = true; } };
  const res = await withStubs([[User, 'findById', findByIdSequence(doc)]], () =>
    run(updateUser, {
      params: { id: USER_ID },
      body: { branchIds: [FOREIGN_BRANCH] },
      currentUser: { role: 'agency_manager', branchIds: [OWN_BRANCH] }
    })
  );
  assert.equal(res.statusCode, 403);
  assert.equal(saved, false);
});

test('update: admin can promote a user to admin', async () => {
  const doc = { _id: USER_ID, role: 'user', branchIds: [], save: async () => {} };
  const updated = { _id: USER_ID, role: 'admin', branchIds: [] };
  const res = await withStubs([[User, 'findById', findByIdSequence(doc, updated)]], () =>
    run(updateUser, {
      params: { id: USER_ID },
      body: { role: 'admin' },
      currentUser: { role: 'admin', branchIds: [] }
    })
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.role, 'admin');
});

// T15: no self-demotion, no self-deactivation, at least one active admin remains.
const { deleteUser } = require('../controllers/userAdminController');

const ADMIN_ID = '507f1f77bcf86cd799439022';
const actorAdmin = { _id: ADMIN_ID, role: 'admin', branchIds: [] };

for (const body of [{ role: 'user' }, { isActive: false }, { role: 'admin', isActive: true }]) {
  test(`update: an admin cannot change their own ${Object.keys(body).join('+')} (403)`, async () => {
    let looked = false;
    const res = await withStubs([[User, 'findById', () => { looked = true; return chain(null); }]], () =>
      run(updateUser, { params: { id: ADMIN_ID }, body, currentUser: actorAdmin, userId: ADMIN_ID })
    );
    assert.equal(res.statusCode, 403);
    assert.equal(looked, false);
  });
}

test('update: an admin can still change their own branches', async () => {
  const doc = { _id: ADMIN_ID, role: 'admin', branchIds: [], save: async () => {} };
  const res = await withStubs([
    [User, 'findById', findByIdSequence(doc, doc)],
    [require('../models/branch'), 'find', () => chain([{ _id: OWN_BRANCH }])]
  ], () =>
    run(updateUser, { params: { id: ADMIN_ID }, body: { branchIds: [OWN_BRANCH] }, currentUser: actorAdmin })
  );
  assert.equal(res.statusCode, 200);
});

test('delete: an admin cannot deactivate their own account (403)', async () => {
  const res = await withStubs([[User, 'findById', () => chain(null)]], () =>
    run(deleteUser, { params: { id: ADMIN_ID }, currentUser: actorAdmin })
  );
  assert.equal(res.statusCode, 403);
});

const lastAdminCases = [
  ['update: demoting the last active admin', updateUser, { role: 'user' }, { role: 'admin' }],
  ['update: deactivating the last active admin', updateUser, { isActive: false }, { role: 'admin' }],
  ['update: demoting the last (legacy isAdmin) admin', updateUser, { role: 'agency_manager' }, { role: 'user', isAdmin: true }],
  ['delete: deleting the last active admin', deleteUser, undefined, { role: 'admin' }]
];
for (const [name, handler, body, fields] of lastAdminCases) {
  test(`${name} → 409`, async () => {
    let saved = false;
    const doc = { _id: USER_ID, branchIds: [], isActive: true, ...fields, save: async () => { saved = true; } };
    const res = await withStubs([
      [User, 'findById', findByIdSequence(doc)],
      [User, 'countDocuments', async () => 0]
    ], () => run(handler, { params: { id: USER_ID }, body, currentUser: actorAdmin }));
    assert.equal(res.statusCode, 409);
    assert.equal(saved, false);
  });
}

test('update: a concurrent demotion that leaves no admin is undone (409)', async () => {
  const counts = [1, 0]; // another admin before the write, none after
  const reverted = [];
  const doc = { _id: USER_ID, role: 'admin', isAdmin: false, isActive: true, branchIds: [], save: async () => {} };
  const res = await withStubs([
    [User, 'findById', findByIdSequence(doc)],
    [User, 'countDocuments', async () => counts.shift()],
    [User, 'updateOne', async (filter, update) => { reverted.push([filter, update]); }]
  ], () => run(updateUser, { params: { id: USER_ID }, body: { role: 'user' }, currentUser: actorAdmin }));
  assert.equal(res.statusCode, 409);
  assert.deepEqual(reverted, [[{ _id: USER_ID }, { $set: { role: 'admin', isAdmin: false, isActive: true } }]]);
});

test('update: demoting an admin when another active admin exists succeeds', async () => {
  let saved = false;
  let countFilter;
  const doc = { _id: USER_ID, role: 'admin', isActive: true, branchIds: [], save: async () => { saved = true; } };
  const res = await withStubs([
    [User, 'findById', findByIdSequence(doc, { _id: USER_ID, role: 'user' })],
    [User, 'countDocuments', async (filter) => { countFilter ??= filter; return 1; }]
  ], () => run(updateUser, { params: { id: USER_ID }, body: { role: 'user' }, currentUser: actorAdmin }));
  assert.equal(res.statusCode, 200);
  assert.equal(saved, true);
  assert.deepEqual(countFilter._id, { $ne: USER_ID });
  assert.deepEqual(countFilter.isActive, { $ne: false });
});

test('update: changing the role of a legacy isAdmin account clears the flag', async () => {
  const { effectiveRole } = require('../middlewares/role');
  const doc = { _id: USER_ID, role: 'user', isAdmin: true, isActive: true, branchIds: [], save: async () => {} };
  const res = await withStubs([
    [User, 'findById', findByIdSequence(doc, { _id: USER_ID, role: 'agency_manager' })],
    [User, 'countDocuments', async () => 1]
  ], () => run(updateUser, { params: { id: USER_ID }, body: { role: 'agency_manager' }, currentUser: actorAdmin }));
  assert.equal(res.statusCode, 200);
  assert.equal(doc.isAdmin, false);
  assert.equal(effectiveRole(doc), 'agency_manager');
});

test('update: changing a non-admin account does not check the admin count', async () => {
  let counted = false;
  const doc = { _id: USER_ID, role: 'user', isActive: true, branchIds: [], save: async () => {} };
  const res = await withStubs([
    [User, 'findById', findByIdSequence(doc, doc)],
    [User, 'countDocuments', async () => { counted = true; return 0; }]
  ], () => run(updateUser, { params: { id: USER_ID }, body: { isActive: false }, currentUser: actorAdmin }));
  assert.equal(res.statusCode, 200);
  assert.equal(counted, false);
});
