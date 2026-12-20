const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadMigrations, MigrationError, MIGRATIONS_DIR } = require('../utils/migrations');

const tempDir = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleetly-migrations-'));
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
  return dir;
};

test('migrations: loadMigrations sorts by file name and ignores non-.js files', () => {
  const dir = tempDir({
    '010-third.js': 'module.exports = { description: "c", up: async () => {} };',
    '002-second.js': 'module.exports = { up: async () => {} };',
    '001-first.js': 'module.exports = { description: "a", up: async () => {} };',
    'README.md': '# notes',
  });
  const migrations = loadMigrations(dir);
  assert.deepEqual(migrations.map((m) => m.name), ['001-first.js', '002-second.js', '010-third.js']);
  assert.deepEqual(migrations.map((m) => m.description), ['a', '', 'c']);
});

test('migrations: loadMigrations rejects a badly named file', () => {
  const dir = tempDir({ 'drop-index.js': 'module.exports = { up: async () => {} };' });
  assert.throws(() => loadMigrations(dir), (error) => error instanceof MigrationError && /drop-index\.js/.test(error.message));
});

test('migrations: loadMigrations rejects a file without up()', () => {
  const dir = tempDir({ '001-empty.js': 'module.exports = {};' });
  assert.throws(() => loadMigrations(dir), /must export an up\(db\) function/);
});

test('migrations: the project migrations load in the expected order', () => {
  assert.deepEqual(loadMigrations(MIGRATIONS_DIR).map((m) => m.name), [
    '001-drop-legacy-booking-idempotency-index.js',
    '002-migrate-legacy-roles.js',
  ]);
});
