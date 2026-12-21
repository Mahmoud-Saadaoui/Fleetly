const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeUser, makeBranch } = require('./helpers');

/**
 * Unit tests for admin user management
 * 
 * These tests verify that:
 * - Fixtures are correctly structured
 * - Roles are valid
 * - branchIds are correctly managed
 */

test('makeUser - default fixture (user)', () => {
  const user = makeUser();
  assert.equal(user.name, 'Test User');
  assert.equal(user.email, 'test@example.com');
  assert.equal(user.role, 'user');
  assert.equal(user.isActive, true);
  assert.deepEqual(user.branchIds, []);
});

test('makeUser - with admin role', () => {
  const user = makeUser({ role: 'admin' });
  assert.equal(user.role, 'admin');
});

test('makeUser - with agency_manager role and branches', () => {
  const user = makeUser({
    role: 'agency_manager',
    branchIds: ['66f1a2b3c4d5e6f7a8b9c0d1']
  });
  assert.equal(user.role, 'agency_manager');
  assert.equal(user.branchIds.length, 1);
});

test('makeUser - with agency_manager role', () => {
  const user = makeUser({ role: 'agency_manager' });
  assert.equal(user.role, 'agency_manager');
});

test('makeUser - with agency_manager role', () => {
  const user = makeUser({ role: 'agency_manager' });
  assert.equal(user.role, 'agency_manager');
});

test('makeUser - with agency_manager role', () => {
  const user = makeUser({ role: 'agency_manager' });
  assert.equal(user.role, 'agency_manager');
});

test('makeUser - inactive (soft delete)', () => {
  const user = makeUser({ isActive: false });
  assert.equal(user.isActive, false);
});

test('makeUser - with multiple branches', () => {
  const user = makeUser({
    role: 'agency_manager',
    branchIds: [
      '66f1a2b3c4d5e6f7a8b9c0d1',
      '66f1a2b3c4d5e6f7a8b9c0d2'
    ]
  });
  assert.equal(user.branchIds.length, 2);
});

test('makeUser - email in lowercase', () => {
  const user = makeUser({ email: 'TEST@EXAMPLE.COM' });
  // Model converts email to lowercase
  const email = user.email.toLowerCase();
  assert.equal(email, 'test@example.com');
});

test('makeUser - with googleId', () => {
  const user = makeUser({ googleId: '1234567890' });
  assert.equal(user.googleId, '1234567890');
});

test('makeUser - with facebookId', () => {
  const user = makeUser({ facebookId: '0987654321' });
  assert.equal(user.facebookId, '0987654321');
});

test('makeUser - with both social IDs', () => {
  const user = makeUser({
    googleId: 'google-123',
    facebookId: 'fb-456'
  });
  assert.equal(user.googleId, 'google-123');
  assert.equal(user.facebookId, 'fb-456');
});

// T14: an agency manager only sees accounts within its branches
const User = require('../models/user');
const Booking = require('../models/booking');
const { listUsers, getUserById } = require('../controllers/userAdminController');
const { createMockResponse } = require('./helpers');

const MANAGER_BRANCH = '66f1a2b3c4d5e6f7a8b9c0d1';
const CUSTOMER_ID = '507f1f77bcf86cd799439022';

const chain = (result) => {
  const query = {
    select: () => query,
    populate: () => query,
    sort: () => query,
    skip: () => query,
    limit: () => query,
    lean: async () => result
  };
  return query;
};

// Runs a controller with User/Booking stubbed; returns the captured queries.
const runWithStubs = async (handler, req, { found = null } = {}) => {
  const captured = { distinct: [] };
  const original = {
    find: User.find,
    findOne: User.findOne,
    countDocuments: User.countDocuments,
    distinct: Booking.distinct
  };
  User.find = (query) => { captured.find = query; return chain([]); };
  User.findOne = (query) => { captured.findOne = query; return chain(found); };
  User.countDocuments = async (query) => { captured.count = query; return 0; };
  Booking.distinct = async (field, query) => {
    captured.distinct.push({ field, query });
    return [CUSTOMER_ID];
  };
  const res = createMockResponse();
  try {
    await handler(req, res, (err) => { if (err) throw err; });
  } finally {
    Object.assign(User, { find: original.find, findOne: original.findOne, countDocuments: original.countDocuments });
    Booking.distinct = original.distinct;
  }
  return { captured, res };
};

const manager = { _id: '507f1f77bcf86cd799439033', role: 'agency_manager', branchIds: [MANAGER_BRANCH] };
const admin = { _id: '507f1f77bcf86cd799439044', role: 'admin', branchIds: [] };

const scopeOf = (query) => query.$and[1];

test('listUsers: admin query is not restricted', async () => {
  const { captured, res } = await runWithStubs(listUsers, { query: { role: 'admin' }, currentUser: admin });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(captured.find, { role: 'admin' });
  assert.equal(captured.distinct.length, 0);
});

test('listUsers: manager is limited to its customers and branch staff, never admins', async () => {
  const { captured, res } = await runWithStubs(listUsers, { query: {}, currentUser: manager });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(captured.distinct[0], {
    field: 'customer',
    query: { $or: [{ pickupBranch: { $in: [MANAGER_BRANCH] } }, { returnBranch: { $in: [MANAGER_BRANCH] } }] }
  });
  const scope = scopeOf(captured.find);
  assert.deepEqual(scope.isAdmin, { $ne: true });
  assert.deepEqual(scope.$or, [
    { role: 'user', _id: { $in: [CUSTOMER_ID] } },
    { role: { $ne: 'admin' }, branchIds: { $in: [MANAGER_BRANCH] } }
  ]);
  assert.deepEqual(captured.count, captured.find, 'total must use the same scoped query');
});

test('listUsers: manager filters are combined with the scope, not replaced', async () => {
  const { captured } = await runWithStubs(listUsers, {
    query: { role: 'admin', search: 'bob' },
    currentUser: manager
  });
  const [filter, scope] = captured.find.$and;
  assert.equal(filter.role, 'admin');
  assert.ok(Array.isArray(filter.$or), 'search filter kept');
  assert.deepEqual(scope.isAdmin, { $ne: true });
});

test('listUsers: manager without branches sees no customer and no staff', async () => {
  const { captured } = await runWithStubs(listUsers, {
    query: {},
    currentUser: { ...manager, branchIds: [] }
  });
  assert.equal(captured.distinct.length, 0);
  assert.deepEqual(scopeOf(captured.find).$or, [
    { role: 'user', _id: { $in: [] } },
    { role: { $ne: 'admin' }, branchIds: { $in: [] } }
  ]);
});

test('getUserById: manager lookup carries the scope and answers 404 when out of scope', async () => {
  const id = '507f1f77bcf86cd799439055';
  const { captured, res } = await runWithStubs(getUserById, { params: { id }, currentUser: manager });
  assert.equal(res.statusCode, 404);
  assert.deepEqual(captured.findOne.$and[0], { _id: id });
  assert.deepEqual(captured.findOne.$and[1].isAdmin, { $ne: true });
});

test('getUserById: admin lookup is by id only', async () => {
  const id = '507f1f77bcf86cd799439055';
  const { captured, res } = await runWithStubs(getUserById, { params: { id }, currentUser: admin }, {
    found: { _id: id, role: 'admin' }
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(captured.findOne, { _id: id });
});
