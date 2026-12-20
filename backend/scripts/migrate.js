require('dotenv').config();
const mongoose = require('mongoose');
const dbConnect = require('../config/connect');
const { runMigrations, MigrationError } = require('../utils/migrations');

/*
 * Applies pending data migrations (backend/migrations/) to MONGO_URI.
 * Usage: npm run migrate
 */
const main = async () => {
  try {
    if (!process.env.MONGO_URI) throw new MigrationError('MONGO_URI is not set');
    await dbConnect();
    await runMigrations(mongoose.connection.db, { log: (message) => console.log(message) });
    process.exitCode = 0;
  } catch (error) {
    console.error(error instanceof MigrationError ? `Migration failed: ${error.message}` : error);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  }
};

main();
