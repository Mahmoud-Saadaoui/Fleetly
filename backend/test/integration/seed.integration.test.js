const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const support = require('./support');

const { skipReason, whenConfigured, clearAll, uriFor, connect, disconnect, models } = support;

const opts = { skip: skipReason };
const SEED_PASSWORD = 'DemoPassw0rd';

before(whenConfigured(connect));
after(whenConfigured(disconnect));
beforeEach(whenConfigured(clearAll));

const runSeed = (extraEnv = {}) => new Promise((resolve) => {
  const env = {
    ...process.env,
    MONGO_URI: uriFor(support.dbName),
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',
    SEED_PASSWORD,
    ...extraEnv,
  };
  execFile(process.execPath, [path.join(__dirname, '..', '..', 'seed', 'demo.js')], { env, timeout: 60000 },
    (error, stdout, stderr) => resolve({ error, stdout, stderr }));
});

const countAll = async () => ({
  branches: await models.Branch.countDocuments({}),
  users: await models.User.countDocuments({}),
  vehicles: await models.Vehicle.countDocuments({}),
  bookings: await models.Booking.countDocuments({}),
});

test('seed: the demo seed runs and creates branches, vehicles, users and bookings', opts, async () => {
  const { error, stderr } = await runSeed();
  assert.equal(error, null, `seed failed: ${stderr}`);

  assert.deepEqual(await countAll(), { branches: 3, users: 3, vehicles: 6, bookings: 3 });
});

test('seed: the demo admin account has the canonical admin role and is active', opts, async () => {
  const { error } = await runSeed();
  assert.equal(error, null);

  const admin = await models.User.findOne({ email: 'admin@demo.com' }).lean();
  assert.ok(admin, 'admin@demo.com should exist');
  assert.equal(admin.role, 'admin');
  assert.equal(admin.isActive, true);
});

test('seed: two successive runs succeed and produce the same documents', opts, async () => {
  const first = await runSeed();
  assert.equal(first.error, null, `first run failed: ${first.stderr}`);
  const countsAfterFirst = await countAll();
  const idsAfterFirst = (await models.Booking.find({}).sort({ _id: 1 }).lean()).map((b) => String(b._id));

  const second = await runSeed();
  assert.equal(second.error, null, `second run failed: ${second.stderr}`);
  assert.deepEqual(await countAll(), countsAfterFirst);
  const idsAfterSecond = (await models.Booking.find({}).sort({ _id: 1 }).lean()).map((b) => String(b._id));
  assert.deepEqual(idsAfterSecond, idsAfterFirst);
});

test('seed: documents it does not own are left untouched', opts, async () => {
  const contest = await support.createUser({ email: 'contest@example.com' });
  const tester = await support.createUser({ email: 'tester@demo-company.com' });
  const otherBranch = await support.createBranch({ code: 'OTH01' });

  const { error, stderr } = await runSeed();
  assert.equal(error, null, `seed failed: ${stderr}`);

  assert.ok(await models.User.exists({ _id: contest._id }), 'contest@example.com must not be deleted');
  assert.ok(await models.User.exists({ _id: tester._id }), 'tester@demo-company.com must not be deleted');
  assert.ok(await models.Branch.exists({ _id: otherBranch._id }));
  assert.equal(await models.User.countDocuments({}), 5);
});

test('seed: NODE_ENV=production exits with an error without writing', opts, async () => {
  const { error, stderr } = await runSeed({ NODE_ENV: 'production' });
  assert.ok(error, 'seed must fail in production');
  assert.notEqual(error.code, 0);
  assert.match(stderr, /production/);
  assert.deepEqual(await countAll(), { branches: 0, users: 0, vehicles: 0, bookings: 0 });
});

test('seed: a missing or non-compliant SEED_PASSWORD is refused without writing', opts, async () => {
  for (const password of ['', 'demo1234', 'alllowercase1', 'NoDigitsHere']) {
    const { error, stderr } = await runSeed({ SEED_PASSWORD: password });
    assert.ok(error, `seed must fail with SEED_PASSWORD=${JSON.stringify(password)}`);
    assert.match(stderr, /SEED_PASSWORD/);
  }
  assert.deepEqual(await countAll(), { branches: 0, users: 0, vehicles: 0, bookings: 0 });
});

test('seed: demo accounts use SEED_PASSWORD', opts, async () => {
  const { error } = await runSeed();
  assert.equal(error, null);

  const users = await models.User.find({ email: { $in: ['admin@demo.com', 'fleet@demo.com', 'client@demo.com'] } })
    .select('+password').lean();
  assert.equal(users.length, 3);
  for (const user of users) {
    assert.equal(await bcrypt.compare(SEED_PASSWORD, user.password), true, `${user.email} password`);
    assert.equal(await bcrypt.compare('demo1234', user.password), false);
  }
});

test('seed: booking statuses are consistent with their dates', opts, async () => {
  const { error } = await runSeed();
  assert.equal(error, null);

  const now = Date.now();
  const bookings = await models.Booking.find({}).lean();
  assert.equal(bookings.length, 3);
  for (const booking of bookings) {
    const start = booking.startAt.getTime();
    const end = booking.endAt.getTime();
    assert.ok(end > start);
    if (booking.status === 'confirmed' || booking.status === 'pending_payment') {
      assert.ok(start > now, `${booking.status} booking must start in the future`);
    } else if (booking.status === 'active') {
      assert.ok(start <= now && end > now, 'active booking must be in progress');
      assert.ok(booking.checkIn?.completedAt, 'active booking must be checked in');
    } else if (booking.status === 'completed') {
      assert.ok(end <= now, 'completed booking must be in the past');
      assert.ok(booking.checkOut?.completedAt, 'completed booking must be checked out');
    } else {
      assert.fail(`unexpected seeded status ${booking.status}`);
    }
  }
  assert.deepEqual(bookings.map((b) => b.status).sort(), ['active', 'completed', 'confirmed']);
});
