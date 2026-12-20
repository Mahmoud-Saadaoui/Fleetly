/*
 * Moves users to the simplified role model (user / agency_manager / admin).
 * Formerly scripts/migrate-roles.js.
 *
 *   agent, fleet_manager                -> agency_manager
 *   finance_manager, support, customer  -> user
 *   user, agency_manager, admin         unchanged
 */
const ROLE_MAPPING = [
  { from: ['agent', 'fleet_manager'], to: 'agency_manager' },
  { from: ['finance_manager', 'support', 'customer'], to: 'user' },
];

module.exports = {
  description: 'map legacy user roles to user / agency_manager / admin',
  up: async (db, { log = () => {} } = {}) => {
    const users = db.collection('users');
    for (const { from, to } of ROLE_MAPPING) {
      const { modifiedCount } = await users.updateMany({ role: { $in: from } }, { $set: { role: to } });
      log(`${from.join('/')} -> ${to}: ${modifiedCount}`);
    }
  },
};
