const assert = require('node:assert/strict');
const test = require('node:test');
const { assertReplicaSet, REPLICA_SET_REQUIRED_MESSAGE } = require('../config/connect');

// Minimal stand-in for `connection.db`: records the command and returns `reply`.
const fakeDb = (reply) => {
  const calls = [];
  return {
    calls,
    admin: () => ({
      command: async (cmd) => {
        calls.push(cmd);
        return reply;
      }
    })
  };
};

test('a standalone server is refused with an explicit message', async () => {
  const db = fakeDb({ isWritablePrimary: true, ok: 1 });

  await assert.rejects(assertReplicaSet(db), (err) => {
    assert.equal(err.message, REPLICA_SET_REQUIRED_MESSAGE);
    assert.match(err.message, /^MongoDB replica set required \(transactions\)/);
    return true;
  });
  assert.deepEqual(db.calls, [{ hello: 1 }]);
});

test('a replica set member is accepted', async () => {
  await assert.doesNotReject(assertReplicaSet(fakeDb({ setName: 'rs0', isWritablePrimary: true, ok: 1 })));
});

test('a sharded cluster router (mongos) is accepted', async () => {
  await assert.doesNotReject(assertReplicaSet(fakeDb({ msg: 'isdbgrid', ok: 1 })));
});

test('a failing hello command propagates its error', async () => {
  const db = { admin: () => ({ command: async () => { throw new Error('not authorized'); } }) };

  await assert.rejects(assertReplicaSet(db), /not authorized/);
});
