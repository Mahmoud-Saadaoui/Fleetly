const mongoose = require("mongoose")
const logger = require('../utils/logger');

// Note: mongoose's global `sanitizeFilter` option is intentionally NOT enabled.
// It wraps every filter value in `$eq` (including server-built ones), which
// breaks legitimate operator queries ($in, $ne, $lt, ...). NoSQL operator
// injection from user input is handled by `middlewares/sanitizeRequest.js`.

const REPLICA_SET_REQUIRED_MESSAGE = 'MongoDB replica set required (transactions): '
    + 'bookings use multi-document transactions, which a standalone server does not support. '
    + 'Use MongoDB Atlas, or start a local replica set (e.g. `mongod --replSet rs0` then `rs.initiate()`) '
    + 'and add `?replicaSet=rs0` to MONGO_URI.';

/**
 * Throws unless the connected deployment supports transactions: a replica set
 * member (`setName`) or a sharded cluster router (`msg: 'isdbgrid'`).
 */
const assertReplicaSet = async (db) => {
    const hello = await db.admin().command({ hello: 1 });
    if (!hello?.setName && hello?.msg !== 'isdbgrid') {
        throw new Error(REPLICA_SET_REQUIRED_MESSAGE);
    }
};

const dbConnect = async () => {
    await mongoose.connect(process.env.MONGO_URI, {
        maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE) || 20,
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 5000,
        socketTimeoutMS: 45000
    });

    try {
        await assertReplicaSet(mongoose.connection.db);
    } catch (error) {
        // Close the pool so the process can exit instead of idling on an
        // unusable connection.
        await mongoose.disconnect();
        throw error;
    }

    logger.info('Connected to MongoDB');
}

module.exports = dbConnect
module.exports.assertReplicaSet = assertReplicaSet
module.exports.REPLICA_SET_REQUIRED_MESSAGE = REPLICA_SET_REQUIRED_MESSAGE
