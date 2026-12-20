const assert = require('node:assert/strict');
const test = require('node:test');
const { validateEnv } = require('../config/validateEnv');
const { isProductionLike } = require('../config/environment');

const BASE = {
  MONGO_URI: 'mongodb://localhost:27017/fleetly?replicaSet=rs0',
  JWT_SECRET: 'a-development-secret',
  JWT_EXPIRES_IN: '1h'
};

const PRODUCTION = {
  ...BASE,
  NODE_ENV: 'production',
  JWT_SECRET: 'production-secret-with-at-least-32-characters',
  CLIENT_PRODUCTION_DOMAIN: 'https://app.example.com',
  CLIENT_ALLOWED_ORIGINS: 'https://app.example.com,https://www.example.com',
  TRUST_PROXY_HOPS: '1'
};

const without = (env, ...names) => {
  const copy = { ...env };
  names.forEach((name) => delete copy[name]);
  return copy;
};

test('a minimal development environment is valid', () => {
  assert.doesNotThrow(() => validateEnv({ ...BASE }));
  assert.doesNotThrow(() => validateEnv({ ...BASE, NODE_ENV: 'development' }));
  assert.doesNotThrow(() => validateEnv({ ...BASE, NODE_ENV: 'test' }));
});

test('missing required variables are all reported', () => {
  assert.throws(
    () => validateEnv({ JWT_EXPIRES_IN: '1h', JWT_SECRET: '  ' }),
    /Missing required environment variables: MONGO_URI, JWT_SECRET$/
  );
});

test('an unknown NODE_ENV is refused', () => {
  assert.throws(() => validateEnv({ ...BASE, NODE_ENV: 'prod' }), /NODE_ENV must be one of: development, test, staging, production/);
});

test('a complete production environment is valid', () => {
  assert.doesNotThrow(() => validateEnv({ ...PRODUCTION }));
});

test('staging is accepted and held to the production requirements', () => {
  assert.doesNotThrow(() => validateEnv({ ...PRODUCTION, NODE_ENV: 'staging' }));
  assert.throws(
    () => validateEnv({ ...PRODUCTION, NODE_ENV: 'staging', JWT_SECRET: 'too-short' }),
    /JWT_SECRET must contain at least 32 characters/
  );
  assert.throws(
    () => validateEnv(without({ ...PRODUCTION, NODE_ENV: 'staging' }, 'TRUST_PROXY_HOPS')),
    /TRUST_PROXY_HOPS is required in production/
  );
});

test('isProductionLike is true only for staging and production', () => {
  assert.equal(isProductionLike({ NODE_ENV: 'production' }), true);
  assert.equal(isProductionLike({ NODE_ENV: 'staging' }), true);
  assert.equal(isProductionLike({ NODE_ENV: 'development' }), false);
  assert.equal(isProductionLike({ NODE_ENV: 'test' }), false);
  assert.equal(isProductionLike({}), false);
});

test('production requires TRUST_PROXY_HOPS to be set explicitly', () => {
  assert.throws(() => validateEnv(without(PRODUCTION, 'TRUST_PROXY_HOPS')), /TRUST_PROXY_HOPS is required in production/);
  assert.throws(() => validateEnv({ ...PRODUCTION, TRUST_PROXY_HOPS: ' ' }), /TRUST_PROXY_HOPS is required in production/);
  // 0 is a deliberate choice (API exposed directly) and stays allowed.
  assert.doesNotThrow(() => validateEnv({ ...PRODUCTION, TRUST_PROXY_HOPS: '0' }));
});

test('development does not require TRUST_PROXY_HOPS', () => {
  assert.doesNotThrow(() => validateEnv(without({ ...BASE, NODE_ENV: 'development' }, 'TRUST_PROXY_HOPS')));
});

test('integer settings are range-checked in every environment', () => {
  assert.throws(() => validateEnv({ ...BASE, TRUST_PROXY_HOPS: '-1' }), /TRUST_PROXY_HOPS must be an integer between 0 and 10/);
  assert.throws(() => validateEnv({ ...BASE, PORT: '70000' }), /PORT must be an integer between 1 and 65535/);
  assert.throws(() => validateEnv({ ...BASE, MONGO_MAX_POOL_SIZE: '1.5' }), /MONGO_MAX_POOL_SIZE must be an integer/);
  assert.throws(() => validateEnv({ ...BASE, BCRYPT_ROUNDS: '9' }), /BCRYPT_ROUNDS must be an integer between 10 and 15/);
  assert.throws(() => validateEnv({ ...PRODUCTION, TRUST_PROXY_HOPS: 'two' }), /TRUST_PROXY_HOPS must be an integer/);
  assert.throws(() => validateEnv({ ...BASE, RATE_LIMIT_API_MAX: '0' }), /RATE_LIMIT_API_MAX must be an integer between 1 and 1000000/);
  assert.throws(() => validateEnv({ ...BASE, RATE_LIMIT_AUTH_MAX: 'ten' }), /RATE_LIMIT_AUTH_MAX must be an integer between 1 and 1000/);
  assert.doesNotThrow(() => validateEnv({ ...BASE, RATE_LIMIT_API_MAX: '5000', RATE_LIMIT_AUTH_MAX: '20' }));
});

test('production requires a strong JWT secret', () => {
  assert.throws(() => validateEnv({ ...PRODUCTION, JWT_SECRET: 'short' }), /JWT_SECRET must contain at least 32 characters in production/);
});

test('production requires an HTTPS client domain', () => {
  assert.throws(() => validateEnv(without(PRODUCTION, 'CLIENT_PRODUCTION_DOMAIN')), /CLIENT_PRODUCTION_DOMAIN is required in production/);
  assert.throws(() => validateEnv({ ...PRODUCTION, CLIENT_PRODUCTION_DOMAIN: 'http://app.example.com' }), /CLIENT_PRODUCTION_DOMAIN must be a valid HTTPS URL/);
  assert.throws(() => validateEnv({ ...PRODUCTION, CLIENT_PRODUCTION_DOMAIN: 'not a url' }), /CLIENT_PRODUCTION_DOMAIN must be a valid HTTPS URL/);
});

test('production requires HTTPS allowed origins', () => {
  assert.throws(() => validateEnv(without(PRODUCTION, 'CLIENT_ALLOWED_ORIGINS')), /CLIENT_ALLOWED_ORIGINS is required in production/);
  assert.throws(() => validateEnv({ ...PRODUCTION, CLIENT_ALLOWED_ORIGINS: ' , ' }), /CLIENT_ALLOWED_ORIGINS is required in production/);
  assert.throws(
    () => validateEnv({ ...PRODUCTION, CLIENT_ALLOWED_ORIGINS: 'https://app.example.com,http://localhost:5173' }),
    /CLIENT_ALLOWED_ORIGINS must contain only valid HTTPS URLs in production: http:\/\/localhost:5173/
  );
});

test('an OAuth provider needs both its id and secret', () => {
  assert.throws(
    () => validateEnv({ ...BASE, GOOGLE_CLIENT_ID: 'id' }),
    /GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must both be set when Google OAuth is configured/
  );
  assert.throws(
    () => validateEnv({ ...PRODUCTION, FACEBOOK_APP_SECRET: 'secret' }),
    /FACEBOOK_APP_ID and FACEBOOK_APP_SECRET must both be set when Facebook OAuth is configured/
  );
  assert.doesNotThrow(() => validateEnv({ ...BASE, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' }));
});

test('production OAuth requires an HTTPS callback URL', () => {
  const google = { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' };
  assert.throws(() => validateEnv({ ...PRODUCTION, ...google }), /GOOGLE_CALLBACK_URL is required in production/);
  assert.throws(
    () => validateEnv({ ...PRODUCTION, ...google, GOOGLE_CALLBACK_URL: 'http://api.example.com/api/auth/google/callback' }),
    /GOOGLE_CALLBACK_URL must be a valid HTTPS URL in production/
  );
  assert.doesNotThrow(() => validateEnv({ ...PRODUCTION, ...google, GOOGLE_CALLBACK_URL: 'https://api.example.com/api/auth/google/callback' }));
});

test('defaults to process.env when called without arguments', () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, BASE, { NODE_ENV: 'test' });
    assert.doesNotThrow(() => validateEnv());
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
