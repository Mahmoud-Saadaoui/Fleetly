/*
 * The booking index (customer, idempotencyKey) was replaced by the partial
 * unique index `customer_idempotency_unique` (models/booking.js). The old one
 * refused a customer's second booking without an idempotency key, so it must
 * be dropped on databases created before that change.
 */
const LEGACY_INDEX = 'customer_1_idempotencyKey_1';
const NAMESPACE_NOT_FOUND = 26;
const INDEX_NOT_FOUND = 27;

module.exports = {
  description: `drop the legacy bookings index ${LEGACY_INDEX}`,
  up: async (db, { log = () => {} } = {}) => {
    try {
      await db.collection('bookings').dropIndex(LEGACY_INDEX);
      log(`Dropped bookings index ${LEGACY_INDEX}`);
    } catch (error) {
      // Absent index or absent collection: nothing to do.
      if (error.code === INDEX_NOT_FOUND || error.code === NAMESPACE_NOT_FOUND) {
        log(`Bookings index ${LEGACY_INDEX} not present`);
        return;
      }
      throw error;
    }
  },
};
