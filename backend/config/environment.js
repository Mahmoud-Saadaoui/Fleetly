const NODE_ENVIRONMENTS = ['development', 'test', 'staging', 'production'];

// Staging mirrors production: same security requirements, real data shapes.
const PRODUCTION_LIKE_ENVIRONMENTS = new Set(['staging', 'production']);

const isProductionLike = (env = process.env) => PRODUCTION_LIKE_ENVIRONMENTS.has(env.NODE_ENV);

module.exports = { NODE_ENVIRONMENTS, isProductionLike };
