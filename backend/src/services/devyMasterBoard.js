/**
 * Devy master board + commissioner league sheets.
 *
 * backend/data/devyMasterBoard.json   -- merged 2028/2029/2030 class dynasty board
 * backend/data/devyLeagueRosters.json -- per-league devy ownership sheets (every listed
 *                                        player counts as already drafted in that league)
 *
 * seedDevyMasterBoard() upserts the board into Player so the devy pool can rank by it.
 * It never converts a known NFL veteran (isDevy === false with a team) into a devy record.
 */

const Player = require('../models/Player');
const { buildBoardIndex, canonicalDevyName } = require('../utils/devyTargeting');

const MASTER_BOARD = require('../../data/devyMasterBoard.json');
const LEAGUE_ROSTERS = require('../../data/devyLeagueRosters.json');

const BOARD_PLAYERS = Array.isArray(MASTER_BOARD.players) ? MASTER_BOARD.players : [];
const BOARD_INDEX = buildBoardIndex(BOARD_PLAYERS);

function getMasterBoard() {
  return BOARD_PLAYERS;
}

function getMasterBoardIndex() {
  return BOARD_INDEX;
}

function getLeagueSheets() {
  return Array.isArray(LEAGUE_ROSTERS.leagues) ? LEAGUE_ROSTERS.leagues : [];
}

function masterFields(p) {
  return {
    masterBoardRank: p.masterRank,
    masterBoardValue: p.value,
    masterBoardTier: p.tier,
    masterBoardClassRank: p.classRank,
    masterBoardFlags: Array.isArray(p.flags) ? p.flags : [],
    masterBoardNotes: [p.statsOrRecruiting, p.notes].filter(Boolean).join(' | ') || null,
    masterBoardSource: p.source || null,
  };
}

async function seedDevyMasterBoard() {
  const existing = await Player.find({ position: { $in: ['QB', 'RB', 'WR', 'TE'] } })
    .select('_id name position isDevy team devyClass college')
    .lean();
  const byKey = new Map();
  for (const doc of existing) {
    const key = `${canonicalDevyName(doc.name)}|${doc.position}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(doc);
  }

  let created = 0;
  let updated = 0;
  let skippedVeterans = 0;
  const now = new Date();

  // Clear stale master fields first so players who drop off the board lose their rank.
  await Player.updateMany(
    { masterBoardRank: { $ne: null } },
    { $set: { masterBoardRank: null, masterBoardValue: null, masterBoardTier: null, masterBoardClassRank: null } }
  ).catch(() => {});

  for (const p of BOARD_PLAYERS) {
    const key = `${canonicalDevyName(p.name)}|${p.position}`;
    const docs = byKey.get(key) || [];
    const veteran = docs.find((d) => d.isDevy === false && d.team);
    if (veteran) { skippedVeterans += 1; continue; }

    const fields = { ...masterFields(p), lastUpdated: now };
    if (docs.length > 0) {
      for (const doc of docs) {
        const set = { ...fields, isDevy: true };
        if (!doc.devyClass) set.devyClass = p.devyClass;
        if (!doc.college && p.college) set.college = p.college;
        await Player.updateOne({ _id: doc._id }, { $set: set });
        updated += 1;
      }
    } else {
      await Player.create({
        name: p.name,
        position: p.position,
        college: p.college || undefined,
        devyClass: p.devyClass,
        isDevy: true,
        isRookie: false,
        dataSource: 'devy-master-board',
        ...fields,
      });
      created += 1;
    }
  }

  console.log(`[DevyMasterBoard] seeded ${BOARD_PLAYERS.length} prospects: ${created} created, ${updated} updated, ${skippedVeterans} skipped (NFL veterans)`);
  return { total: BOARD_PLAYERS.length, created, updated, skippedVeterans };
}

module.exports = {
  getMasterBoard,
  getMasterBoardIndex,
  getLeagueSheets,
  seedDevyMasterBoard,
};
