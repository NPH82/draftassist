/**
 * One-time cleanup of KeepTradeCut data the app collected before the KTC pull
 * was removed (KTC's terms forbid automated collection). Removes the ktcValue,
 * ktcRank, devyKtcValue and devyKtcRank fields from every Player record and
 * deletes RankingSnapshot rows with source 'ktc'.
 *
 * Runs at startup. It is idempotent: once the data is gone every later run
 * matches nothing, so no flag is stored. The native collections are used
 * because the fields are no longer in the Mongoose schemas, and strict mode
 * would drop them from the query.
 */

const KTC_FIELDS = ['ktcValue', 'ktcRank', 'devyKtcValue', 'devyKtcRank'];

function defaultDeps() {
  return {
    players: require('../models/Player').collection,
    snapshots: require('../models/RankingSnapshot').collection,
  };
}

async function clearLegacyKtcData(deps = defaultDeps()) {
  const filter = { $or: KTC_FIELDS.map(f => ({ [f]: { $exists: true } })) };
  const unset = Object.fromEntries(KTC_FIELDS.map(f => [f, '']));
  const players = await deps.players.updateMany(filter, { $unset: unset });
  const snapshots = await deps.snapshots.deleteMany({ source: 'ktc' });
  return {
    playersMatched: Number(players?.matchedCount || 0),
    playersCleared: Number(players?.modifiedCount || 0),
    snapshotsDeleted: Number(snapshots?.deletedCount || 0),
  };
}

module.exports = { clearLegacyKtcData, KTC_FIELDS };
