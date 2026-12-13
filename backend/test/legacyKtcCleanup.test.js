const test = require('node:test');
const assert = require('node:assert/strict');

const { clearLegacyKtcData, KTC_FIELDS } = require('../src/services/legacyKtcCleanup');

test('clearLegacyKtcData unsets every KTC field and deletes ktc snapshots', async () => {
  const calls = {};
  const deps = {
    players: {
      updateMany: async (filter, update) => {
        calls.players = { filter, update };
        return { matchedCount: 1200, modifiedCount: 1200 };
      },
    },
    snapshots: {
      deleteMany: async (filter) => {
        calls.snapshots = filter;
        return { deletedCount: 45000 };
      },
    },
  };
  const result = await clearLegacyKtcData(deps);
  assert.deepEqual(result, { playersMatched: 1200, playersCleared: 1200, snapshotsDeleted: 45000 });
  assert.deepEqual(KTC_FIELDS, ['ktcValue', 'ktcRank', 'devyKtcValue', 'devyKtcRank']);
  assert.deepEqual(calls.players.filter.$or.map(c => Object.keys(c)[0]), KTC_FIELDS);
  assert.deepEqual(calls.players.update, { $unset: { ktcValue: '', ktcRank: '', devyKtcValue: '', devyKtcRank: '' } });
  assert.deepEqual(calls.snapshots, { source: 'ktc' });
});

test('clearLegacyKtcData reports zero once the data is gone', async () => {
  const deps = {
    players: { updateMany: async () => ({ matchedCount: 0, modifiedCount: 0 }) },
    snapshots: { deleteMany: async () => ({}) },
  };
  assert.deepEqual(await clearLegacyKtcData(deps), { playersMatched: 0, playersCleared: 0, snapshotsDeleted: 0 });
});
