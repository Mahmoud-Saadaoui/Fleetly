process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';
process.env.JWT_EXPIRES_IN = '1h';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const Branch = require('../models/branch');
const { getBranches } = require('../controllers/branchController');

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

const chain = (result) => {
  const query = {
    select: () => query,
    populate: () => query,
    sort: () => query,
    skip: () => query,
    limit: () => query,
    lean: async () => result,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject)
  };
  return query;
};

// Captures the filter passed to Branch.find for one call of getBranches.
const captureFilter = async (req) => {
  let filter;
  const originalFind = Branch.find;
  const originalCount = Branch.countDocuments;
  Branch.find = (received) => {
    filter = received;
    return chain([]);
  };
  Branch.countDocuments = async () => 0;
  try {
    await getBranches(req, makeResponse(), () => {});
  } finally {
    Branch.find = originalFind;
    Branch.countDocuments = originalCount;
  }
  return filter;
};

test('branch list hides inactive branches from anonymous visitors', async () => {
  const filter = await captureFilter({ query: {} });
  assert.deepEqual(filter.isActive, { $ne: false });
});

test('branch list ignores includeInactive from anonymous visitors', async () => {
  const filter = await captureFilter({ query: { includeInactive: 'true' } });
  assert.deepEqual(filter.isActive, { $ne: false });
});

test('branch list shows inactive branches to staff who ask for them', async () => {
  const filter = await captureFilter({
    query: { includeInactive: 'true' },
    currentUser: { role: 'admin' }
  });
  assert.equal(filter.isActive, undefined);
});

test('branch list: admin with includeInactive sees every branch', async () => {
  const filter = await captureFilter({
    query: { includeInactive: 'true' },
    currentUser: { role: 'admin', branchIds: [] }
  });
  assert.equal(filter.isActive, undefined);
  assert.equal(filter.$or, undefined);
});

test('branch list: manager with includeInactive only adds its own inactive branches', async () => {
  const filter = await captureFilter({
    query: { includeInactive: 'true' },
    currentUser: { role: 'agency_manager', branchIds: ['b1', 'b2'] }
  });
  assert.equal(filter.isActive, undefined);
  assert.deepEqual(filter.$or, [
    { isActive: { $ne: false } },
    { _id: { $in: ['b1', 'b2'] } }
  ]);
});

test('branch list: staff without includeInactive and clients with it see active branches only', async () => {
  const cases = [
    { query: {}, currentUser: { role: 'admin' } },
    { query: { includeInactive: 'true' }, currentUser: { role: 'user', branchIds: ['b1'] } }
  ];
  for (const req of cases) {
    const filter = await captureFilter(req);
    assert.deepEqual(filter.isActive, { $ne: false });
    assert.equal(filter.$or, undefined);
  }
});
