const fs = require('node:fs');
const path = require('node:path');

/*
 * Data migration runner.
 *
 * - Migrations live in backend/migrations/, one file per migration, named
 *   `NNN-short-description.js` and applied in file-name order.
 * - A migration exports `{ description, up(db) }`; `db` is the native MongoDB
 *   driver `Db`, so a migration does not depend on today's Mongoose models.
 * - Each applied migration is recorded in the `migrations` collection
 *   (`_id` = file name) and never runs again. `up` must still be safe to rerun:
 *   if it fails half-way it is not recorded and runs again next time.
 * - A lock document in `migrations_lock` stops two runs (e.g. two instances
 *   deploying at once) from applying the same migrations concurrently.
 */

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');
const MIGRATIONS_COLLECTION = 'migrations';
const LOCK_COLLECTION = 'migrations_lock';
const LOCK_ID = 'lock';
const FILE_PATTERN = /^\d{3}-[a-z0-9-]+\.js$/;
const DUPLICATE_KEY = 11000;

class MigrationError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'MigrationError';
  }
}

/** Loads the migrations of `dir`, sorted by file name. */
const loadMigrations = (dir = MIGRATIONS_DIR) => fs.readdirSync(dir)
  .filter((file) => file.endsWith('.js'))
  .sort()
  .map((file) => {
    if (!FILE_PATTERN.test(file)) {
      throw new MigrationError(`Invalid migration file name "${file}": expected NNN-short-description.js`);
    }
    const migration = require(path.join(dir, file));
    if (typeof migration.up !== 'function') {
      throw new MigrationError(`Migration "${file}" must export an up(db) function`);
    }
    return { name: file, description: migration.description || '', up: migration.up };
  });

const acquireLock = async (db) => {
  try {
    await db.collection(LOCK_COLLECTION).insertOne({ _id: LOCK_ID, lockedAt: new Date() });
  } catch (error) {
    if (error.code === DUPLICATE_KEY) {
      throw new MigrationError(
        'Another migration run holds the lock. If no run is in progress (a previous one crashed), '
        + `remove it with: db.${LOCK_COLLECTION}.deleteOne({ _id: '${LOCK_ID}' })`
      );
    }
    throw error;
  }
};

const releaseLock = (db) => db.collection(LOCK_COLLECTION).deleteOne({ _id: LOCK_ID });

/**
 * Applies, in order, every migration not yet recorded in `migrations`.
 * Stops at the first failure (later migrations are not run).
 * Returns the names of the migrations applied by this run.
 */
const runMigrations = async (db, { migrations = loadMigrations(), log = () => {} } = {}) => {
  await acquireLock(db);
  try {
    const records = db.collection(MIGRATIONS_COLLECTION);
    const done = new Set((await records.find({}, { projection: { _id: 1 } }).toArray()).map((r) => r._id));
    const pending = migrations.filter((m) => !done.has(m.name));

    if (pending.length === 0) {
      log('No pending migration');
      return [];
    }

    const applied = [];
    for (const migration of pending) {
      log(`Applying ${migration.name}${migration.description ? ` (${migration.description})` : ''}`);
      const startedAt = Date.now();
      try {
        await migration.up(db, { log });
      } catch (error) {
        throw new MigrationError(`Migration ${migration.name} failed: ${error.message}`, { cause: error });
      }
      await records.insertOne({ _id: migration.name, description: migration.description, appliedAt: new Date(), durationMs: Date.now() - startedAt });
      applied.push(migration.name);
    }
    log(`Applied ${applied.length} migration(s)`);
    return applied;
  } finally {
    await releaseLock(db);
  }
};

module.exports = {
  runMigrations,
  loadMigrations,
  MigrationError,
  MIGRATIONS_DIR,
  MIGRATIONS_COLLECTION,
  LOCK_COLLECTION,
};
