const rateLimit = require('express-rate-limit');

const WINDOW_MS = 15 * 60 * 1000;

const DEFAULT_API_MAX = 1000;
const DEFAULT_AUTH_MAX = 10;

// validateEnv range-checks these at startup; the fallback only covers an unset value.
const readMax = (value, fallback) => (value ? Number(value) : fallback);

const limitedResponse = (message) => ({ success: false, message });

/**
 * Builds the limiters from an environment object, so tests can use fresh
 * counters and their own thresholds.
 *
 * The API limiter is mounted on /api only: /health and /ready stay outside it,
 * so load-balancer probes are never throttled.
 */
const createRateLimiters = (env = process.env) => ({
  // Brute-force protection for login, registration and invitation acceptance.
  // Only failed attempts (status >= 400) count, so a user who signs in
  // repeatedly is never locked out.
  authLimiter: rateLimit({
    windowMs: WINDOW_MS,
    limit: readMax(env.RATE_LIMIT_AUTH_MAX, DEFAULT_AUTH_MAX),
    message: limitedResponse('Too many authentication attempts, please try again later'),
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true
  }),

  apiLimiter: rateLimit({
    windowMs: WINDOW_MS,
    limit: readMax(env.RATE_LIMIT_API_MAX, DEFAULT_API_MAX),
    message: limitedResponse('Too many requests, please try again later'),
    standardHeaders: true,
    legacyHeaders: false
  })
});

const { authLimiter, apiLimiter } = createRateLimiters();

module.exports = {
  createRateLimiters,
  authLimiter,
  apiLimiter,
  DEFAULT_API_MAX,
  DEFAULT_AUTH_MAX
};
