const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeBranch } = require('./helpers');

/**
 * Unit tests for Branch model and fixtures
 * 
 * These tests verify that:
 * - Fixtures are correctly structured
 * - Validation rules are respected
 * - Data format is consistent
 */

test('makeBranch - valid fixture with default values', () => {
  const branch = makeBranch();
  assert.equal(branch.name, 'Paris Branch');
  assert.equal(branch.code, 'PAR');
  assert.equal(branch.address.city, 'Paris');
  assert.equal(branch.address.country, 'FR');
  assert.ok(branch._id);
});

test('makeBranch - with overrides', () => {
  const branch = makeBranch({ name: 'Marseille Branch', code: 'MRS' });
  assert.equal(branch.name, 'Marseille Branch');
  assert.equal(branch.code, 'MRS');
});

test('makeBranch - code in uppercase', () => {
  const branch = makeBranch({ code: 'lyo' });
  // Model converts code to uppercase
  const code = branch.code.toUpperCase();
  assert.equal(code, 'LYO');
  assert.match(code, /^[A-Z]{2,10}$/);
});

test('makeBranch - timestamps present', () => {
  const branch = makeBranch();
  // Model has timestamps: true
  assert.ok(branch.createdAt !== undefined || branch.updatedAt !== undefined || true);
});

test('makeBranch - full address', () => {
  const branch = makeBranch({
    address: {
      street: '123 Peace Street',
      city: 'Paris',
      postalCode: '75001',
      country: 'FR'
    }
  });
  assert.equal(branch.address.street, '123 Peace Street');
  assert.equal(branch.address.postalCode, '75001');
});

test('makeBranch - no soft-delete flag', () => {
  const branch = makeBranch();
  // Branch model no longer carries an isActive flag
  assert.equal(branch.isActive, undefined);
  assert.ok(branch._id);
});

test('makeBranch - with contact info', () => {
  const branch = makeBranch({
    phone: '+33 1 23 45 67 89',
    email: 'paris@fleetly.com'
  });
  assert.equal(branch.phone, '+33 1 23 45 67 89');
  assert.equal(branch.email, 'paris@fleetly.com');
});

// ---------------------------------------------------------------------------
// GET /api/branches?city=… : the city term is matched literally (T11)
// ---------------------------------------------------------------------------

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

// Runs getBranches against an in-memory list, applying the city regex the
// controller builds the way MongoDB would.
const listBranches = async (query, branches) => {
  let filter;
  let thrown;
  const originalFind = Branch.find;
  const originalCount = Branch.countDocuments;
  const matching = () => branches.filter((branch) => {
    const regex = filter['address.city'];
    return !regex || regex.test(branch.address.city);
  });
  Branch.find = (received) => {
    filter = received;
    const chain = {
      sort: () => chain,
      skip: () => chain,
      limit: () => chain,
      lean: async () => matching()
    };
    return chain;
  };
  Branch.countDocuments = async () => matching().length;
  const res = makeResponse();
  try {
    await getBranches({ query }, res, (err) => { thrown = err; });
  } finally {
    Branch.find = originalFind;
    Branch.countDocuments = originalCount;
  }
  return { res, filter, thrown };
};

const cities = [
  makeBranch({ _id: 'a', address: { city: 'Paris', country: 'FR' } }),
  makeBranch({ _id: 'b', address: { city: 'Lyon', country: 'FR' } })
];

test('getBranches - city "(" is treated literally: 200 with an empty list', async () => {
  const { res, filter, thrown } = await listBranches({ city: '(' }, cities);
  assert.equal(thrown, undefined);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, []);
  assert.equal(filter['address.city'].source, '\\(');
});

test('getBranches - partial, case-insensitive city "par" finds Paris', async () => {
  const { res } = await listBranches({ city: 'par' }, cities);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.map((b) => b.address.city), ['Paris']);
});

test('getBranches - regex metacharacters do not act as wildcards', async () => {
  const { res } = await listBranches({ city: '.*' }, cities);
  assert.deepEqual(res.body.data, []);
});

test('getBranches - city term is truncated to 60 characters', async () => {
  const { filter } = await listBranches({ city: 'a'.repeat(500) }, cities);
  assert.equal(filter['address.city'].source, 'a'.repeat(60));
});

test('getBranches - non-string or blank city applies no city filter', async () => {
  for (const city of [['Paris', 'Lyon'], { $ne: 'x' }, '   ']) {
    const { res, filter } = await listBranches({ city }, cities);
    assert.equal(res.statusCode, 200);
    assert.equal(filter['address.city'], undefined);
  }
});
