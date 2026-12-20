const { NODE_ENVIRONMENTS, isProductionLike } = require('./environment');

const REQUIRED_VARIABLES = ['MONGO_URI', 'JWT_SECRET', 'JWT_EXPIRES_IN'];

const OAUTH_PROVIDERS = [
  { label: 'Google', id: 'GOOGLE_CLIENT_ID', secret: 'GOOGLE_CLIENT_SECRET', callback: 'GOOGLE_CALLBACK_URL' },
  { label: 'Facebook', id: 'FACEBOOK_APP_ID', secret: 'FACEBOOK_APP_SECRET', callback: 'FACEBOOK_CALLBACK_URL' }
];

const isSet = (value) => Boolean(value?.trim());

const validateInteger = (env, name, { min, max }) => {
  if (!env[name]) return;

  const value = Number(env[name]);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
};

const assertHttpsUrl = (value, message) => {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(message);
  }
  if (url.protocol !== 'https:') throw new Error(message);
};

const validateOAuthProvider = (env, provider, productionLike) => {
  if (!env[provider.id] && !env[provider.secret]) return;

  if (!isSet(env[provider.id]) || !isSet(env[provider.secret])) {
    throw new Error(`${provider.id} and ${provider.secret} must both be set when ${provider.label} OAuth is configured`);
  }

  if (productionLike) {
    if (!isSet(env[provider.callback])) {
      throw new Error(`${provider.callback} is required in production when ${provider.label} OAuth is configured`);
    }
    assertHttpsUrl(env[provider.callback], `${provider.callback} must be a valid HTTPS URL in production`);
  }
};

const validateProductionSettings = (env) => {
  if (env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must contain at least 32 characters in production');
  }

  if (!isSet(env.CLIENT_PRODUCTION_DOMAIN)) {
    throw new Error('CLIENT_PRODUCTION_DOMAIN is required in production');
  }
  assertHttpsUrl(env.CLIENT_PRODUCTION_DOMAIN, 'CLIENT_PRODUCTION_DOMAIN must be a valid HTTPS URL in production');

  const allowedOrigins = (env.CLIENT_ALLOWED_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean);
  if (allowedOrigins.length === 0) {
    throw new Error('CLIENT_ALLOWED_ORIGINS is required in production');
  }
  for (const origin of allowedOrigins) {
    assertHttpsUrl(origin, `CLIENT_ALLOWED_ORIGINS must contain only valid HTTPS URLs in production: ${origin}`);
  }

  // Behind a reverse proxy every client otherwise shares the proxy's IP, so
  // per-IP rate limits would lock everyone out at once. Set it explicitly,
  // to 0 when the API is exposed directly.
  if (!isSet(env.TRUST_PROXY_HOPS)) {
    throw new Error('TRUST_PROXY_HOPS is required in production (number of reverse proxies in front of the API, 0 if none)');
  }
};

/**
 * Validates the environment at startup and throws on the first problem.
 * Staging is held to the same requirements as production.
 */
const validateEnv = (env = process.env) => {
  const missingVariables = REQUIRED_VARIABLES.filter((name) => !isSet(env[name]));
  if (missingVariables.length > 0) {
    throw new Error(`Missing required environment variables: ${missingVariables.join(', ')}`);
  }

  if (env.NODE_ENV && !NODE_ENVIRONMENTS.includes(env.NODE_ENV)) {
    throw new Error(`NODE_ENV must be one of: ${NODE_ENVIRONMENTS.join(', ')}`);
  }

  validateInteger(env, 'PORT', { min: 1, max: 65535 });
  validateInteger(env, 'TRUST_PROXY_HOPS', { min: 0, max: 10 });
  validateInteger(env, 'MONGO_MAX_POOL_SIZE', { min: 1, max: 500 });
  validateInteger(env, 'BCRYPT_ROUNDS', { min: 10, max: 15 });
  validateInteger(env, 'RATE_LIMIT_API_MAX', { min: 1, max: 1000000 });
  validateInteger(env, 'RATE_LIMIT_AUTH_MAX', { min: 1, max: 1000 });

  const productionLike = isProductionLike(env);
  if (productionLike) validateProductionSettings(env);

  for (const provider of OAUTH_PROVIDERS) {
    validateOAuthProvider(env, provider, productionLike);
  }
};

module.exports = { validateEnv };
