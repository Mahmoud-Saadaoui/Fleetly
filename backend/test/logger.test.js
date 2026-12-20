const assert = require('node:assert/strict');
const test = require('node:test');
const { Writable } = require('node:stream');
const winston = require('winston');

const logger = require('../utils/logger');

// Captures the serialised lines the shared logger hands to a transport.
const captureLogs = (t) => {
  const lines = [];
  const transport = new winston.transports.Stream({
    stream: new Writable({
      write(chunk, encoding, callback) {
        lines.push(chunk.toString());
        callback();
      }
    })
  });
  logger.add(transport);
  t.after(() => logger.remove(transport));
  return lines;
};

const lastEntry = (lines) => {
  assert.ok(lines.length > 0, 'the logger wrote nothing');
  return JSON.parse(lines.at(-1));
};

test('logger.info writes a JSON line to its transports', (t) => {
  const lines = captureLogs(t);

  logger.info('Server started', { port: 5001 });

  const entry = lastEntry(lines);
  assert.equal(entry.level, 'info');
  assert.equal(entry.message, 'Server started');
  assert.equal(entry.port, 5001);
  assert.equal(entry.service, 'fleetly-api');
  assert.ok(entry.timestamp);
});

test('sensitive metadata is redacted, including nested and camelCase keys', (t) => {
  const lines = captureLogs(t);

  logger.warn('Login attempt', {
    email: 'client@example.com',
    password: 'p',
    nested: { token: 't', accessToken: 'a', keep: 'visible' },
    headers: [{ Authorization: 'Bearer x' }]
  });

  const entry = lastEntry(lines);
  assert.equal(entry.password, '[REDACTED]');
  assert.equal(entry.nested.token, '[REDACTED]');
  assert.equal(entry.nested.accessToken, '[REDACTED]');
  assert.equal(entry.nested.keep, 'visible');
  assert.equal(entry.headers[0].Authorization, '[REDACTED]');
  assert.equal(entry.email, 'client@example.com');
  assert.doesNotMatch(lines.at(-1), /Bearer x/);
});

test('logger.error keeps the message and stack of an Error', (t) => {
  const lines = captureLogs(t);

  logger.error(new Error('Database unreachable'));

  const entry = lastEntry(lines);
  assert.equal(entry.level, 'error');
  assert.equal(entry.message, 'Database unreachable');
  assert.match(entry.stack, /Database unreachable/);
});

test('an Error passed as metadata keeps its message', (t) => {
  const lines = captureLogs(t);

  logger.error('Request failed', { cause: new Error('boom') });

  const entry = lastEntry(lines);
  assert.equal(entry.message, 'Request failed');
  assert.equal(entry.cause.message, 'boom');
});

test('circular metadata does not crash the logger', (t) => {
  const lines = captureLogs(t);
  const meta = { name: 'loop' };
  meta.self = meta;

  logger.info('Circular', { meta });

  const entry = lastEntry(lines);
  assert.equal(entry.meta.self, '[Circular]');
});

test('redaction does not mutate the caller metadata', (t) => {
  captureLogs(t);
  const nested = { token: 'secret-value' };

  logger.info('No side effects', { nested });

  assert.equal(nested.token, 'secret-value');
});
