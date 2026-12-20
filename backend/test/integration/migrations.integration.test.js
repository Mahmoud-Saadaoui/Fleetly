const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const path = require('node:path');
const support = require('./support');
const { runMigrations, loadMigrations, MigrationError, MIGRATIONS_COLLECTION, LOCK_COLLECTION } = require('../../utils/migrations');

const { skipReason, whenConfigured, uriFor, connect, disconnect, mongoose } = support;

const opts = { skip: skipReason };
const LEGACY_INDEX = 'customer_1_idempotencyKey_1';
const PROJECT_MIGRATIONS = loadMigrations().map((m) => m.name);

const db = () => mongoose.connection.db;

before(whenConfigured(connect));
after(whenConfigured(disconnect));
beforeEach(whenConfigured(async () => {
  for (const name of ['bookings', 'users', MIGRATIONS_COLLECTION, LOCK_COLLECTION]) {
    await db().collection(name).drop().catch(() => {});
  }
}));

const runCli = () => new Promise((resolve) => {
  const env = { ...process.env, MONGO_URI: uriFor(support.dbName), NODE_ENV: 'test', LOG_LEVEL: 'error' };
  execFile(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'migrate.js')], { env, timeout: 60000 },
    (error, stdout, stderr) => resolve({ error, stdout, stderr }));
});

const bookingIndexNames = async () => (await db().collection('bookings').indexes()).map((i) => i.name);
const appliedNames = async () => (await db().collection(MIGRATIONS_COLLECTION).find().sort({ _id: 1 }).toArray()).map((r) => r._id);

test('migrations: npm run migrate applies pending migrations, then is a no-op', opts, async () => {
  const first = await runCli();
  assert.equal(first.error, null, `migrate failed: ${first.stderr}`);
  for (const name of PROJECT_MIGRATIONS) assert.match(first.stdout, new RegExp(`Applying ${name}`));
  assert.deepEqual(await appliedNames(), PROJECT_MIGRATIONS);

  const second = await runCli();
  assert.equal(second.error, null, `second migrate failed: ${second.stderr}`);
  assert.match(second.stdout, /No pending migration/);
  assert.doesNotMatch(second.stdout, /Applying/);
  assert.deepEqual(await appliedNames(), PROJECT_MIGRATIONS);
  assert.equal(await db().collection(LOCK_COLLECTION).countDocuments(), 0, 'the lock is released');
});

test('migrations: the legacy booking index is dropped when present, other indexes kept', opts, async () => {
  const bookings = db().collection('bookings');
  await bookings.createIndex({ customer: 1, idempotencyKey: 1 }, { unique: true, sparse: true, name: LEGACY_INDEX });
  await bookings.createIndex(
    { customer: 1, idempotencyKey: 1 },
    { unique: true, name: 'customer_idempotency_unique', partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
  );
  assert.ok((await bookingIndexNames()).includes(LEGACY_INDEX));

  await runMigrations(db());

  const names = await bookingIndexNames();
  assert.ok(!names.includes(LEGACY_INDEX), 'legacy index dropped');
  assert.ok(names.includes('customer_idempotency_unique'), 'new index kept');
});

test('migrations: a missing legacy index or bookings collection is not an error', opts, async () => {
  const [dropIndex] = loadMigrations();

  // No bookings collection at all.
  await dropIndex.up(db());
  // Collection present, index absent.
  await db().collection('bookings').insertOne({ status: 'pending_payment' });
  await dropIndex.up(db());

  assert.ok(!(await bookingIndexNames()).includes(LEGACY_INDEX));
});

test('migrations: legacy user roles are mapped, current roles untouched', opts, async () => {
  const roles = ['agent', 'fleet_manager', 'finance_manager', 'support', 'customer', 'user', 'agency_manager', 'admin'];
  await db().collection('users').insertMany(roles.map((role) => ({ email: `${role}@test.com`, role })));

  await runMigrations(db());

  const stored = Object.fromEntries((await db().collection('users').find().toArray()).map((u) => [u.email.split('@')[0], u.role]));
  assert.deepEqual(stored, {
    agent: 'agency_manager',
    fleet_manager: 'agency_manager',
    finance_manager: 'user',
    support: 'user',
    customer: 'user',
    user: 'user',
    agency_manager: 'agency_manager',
    admin: 'admin',
  });
});

test('migrations: run in file order; a failure stops the run and is not recorded', opts, async () => {
  const calls = [];
  const migration = (name, up = async () => { calls.push(name); }) => ({ name, description: '', up });
  const migrations = [
    migration('001-a.js'),
    migration('002-b.js', async () => { calls.push('002-b.js'); throw new Error('boom'); }),
    migration('003-c.js'),
  ];

  await assert.rejects(runMigrations(db(), { migrations }), (error) => error instanceof MigrationError && /002-b\.js failed: boom/.test(error.message));
  assert.deepEqual(calls, ['001-a.js', '002-b.js']);
  assert.deepEqual(await appliedNames(), ['001-a.js']);
  assert.equal(await db().collection(LOCK_COLLECTION).countDocuments(), 0, 'the lock is released after a failure');

  // Once fixed, the next run resumes at the failed migration.
  migrations[1] = migration('002-b.js');
  calls.length = 0;
  assert.deepEqual(await runMigrations(db(), { migrations }), ['002-b.js', '003-c.js']);
  assert.deepEqual(calls, ['002-b.js', '003-c.js']);
  assert.deepEqual(await appliedNames(), ['001-a.js', '002-b.js', '003-c.js']);
});

test('migrations: a run is refused while another holds the lock', opts, async () => {
  await db().collection(LOCK_COLLECTION).insertOne({ _id: 'lock', lockedAt: new Date() });
  let ran = false;
  const migrations = [{ name: '001-a.js', description: '', up: async () => { ran = true; } }];

  await assert.rejects(runMigrations(db(), { migrations }), /Another migration run holds the lock/);
  assert.equal(ran, false);
  assert.equal(await db().collection(LOCK_COLLECTION).countDocuments(), 1, 'the other run keeps its lock');
});
