const winston = require('winston');
const path = require('path');

const SENSITIVE_KEYS = ['password', 'token', 'accessToken', 'refreshToken', 'authorization', 'cookie', 'secret', 'apiKey', 'creditCard', 'cvv'];

const SENSITIVE_KEYS_LOWER = SENSITIVE_KEYS.map((key) => key.toLowerCase());
const isSensitiveKey = (key) => {
  const lowerKey = key.toLowerCase();
  return SENSITIVE_KEYS_LOWER.some((sensitive) => lowerKey.includes(sensitive));
};

/**
 * Returns a redacted copy of a nested value. Errors keep their (non-enumerable)
 * name/message/stack; circular references are replaced instead of recursing.
 */
const redact = (value, seen = new WeakSet()) => {
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) return value.map((item) => redact(item, seen));

  const redacted = {};
  if (value instanceof Error) {
    redacted.name = value.name;
    redacted.message = value.message;
    if (value.stack) redacted.stack = value.stack;
  }
  for (const [key, nested] of Object.entries(value)) {
    redacted[key] = isSensitiveKey(key) ? '[REDACTED]' : redact(nested, seen);
  }
  return redacted;
};

// Winston routes and serialises entries through Symbol keys (level, message,
// splat) stored on `info` itself, so the entry must be redacted in place:
// returning a rebuilt object drops those symbols and every transport then
// silently discards the entry.
const redactFormat = winston.format((info) => {
  const seen = new WeakSet([info]);
  for (const key of Object.keys(info)) {
    if (key === 'level' || key === 'message') continue;
    info[key] = isSensitiveKey(key) ? '[REDACTED]' : redact(info[key], seen);
  }
  return info;
});

// Define log format
const logFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  winston.format.splat(),
  redactFormat(),
  winston.format.json()
);

// Console format for development
const consoleFormat = winston.format.combine(
  winston.format.colorize(),
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    let msg = `${timestamp} [${level}]: ${message}`;
    if (Object.keys(meta).length > 0 && meta.stack) {
      msg += `\n${meta.stack}`;
    } else if (Object.keys(meta).length > 0) {
      msg += `\n${JSON.stringify(meta, null, 2)}`;
    }
    return msg;
  })
);

// Create logger instance
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: logFormat,
  defaultMeta: { service: 'fleetly-api' },
  transports: [
    // Write all logs to file with rotation
    new winston.transports.File({
      filename: path.join(__dirname, '../logs/error.log'),
      level: 'error',
      maxsize: 5242880, // 5MB
      maxFiles: 10
    }),
    new winston.transports.File({
      filename: path.join(__dirname, '../logs/combined.log'),
      maxsize: 5242880, // 5MB
      maxFiles: 10
    })
  ]
});

// Add console transport in development, stdout in production for log aggregation
if (process.env.NODE_ENV !== 'production') {
  logger.add(new winston.transports.Console({
    format: consoleFormat
  }));
} else {
  logger.add(new winston.transports.Console({
    format: logFormat
  }));
}

module.exports = logger;
