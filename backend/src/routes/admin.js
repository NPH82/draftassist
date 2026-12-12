/**
 * Admin routes -- manual scraper triggers and data management
 * Protected by requireAuth.
 */
const express = require('express');
const router = express.Router();
const { requireAuth, requireAdminAllowlist } = require('../middleware/auth');
const { refreshDailyRankings, refreshDepthCharts, loadPlayerData, refreshDevyRankings } = require('../scrapers/index');
const { learnFromUserLeagues, enrichProfilesWithDraftClass } = require('../services/learningEngine');
const Player = require('../models/Player');
const ManagerProfile = require('../models/ManagerProfile');
const sleeperService = require('../services/sleeperService');
const { importSleeperPlayers, syncSleeperIds: runSyncSleeperIds, importDevyPlayers } = require('../services/sleeperSync');
const adminGate = [requireAuth, requireAdminAllowlist];

// POST /api/admin/refresh/rankings -- trigger daily rankings scrape now
router.post('/refresh/rankings', adminGate, async (req, res) => {
  try {
    console.log('[Admin] Manual rankings refresh triggered');
    // Run async, respond immediately so the HTTP request doesn't time out
    refreshDailyRankings()
      .then(results => console.log('[Admin] Rankings refresh complete', results))
      .catch(err => console.error('[Admin] Rankings refresh error', err));
    res.json({ ok: true, message: 'Rankings refresh started -- data will update within ~60 seconds' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/refresh/trade-values -- check FantasyPros and DynastyProcess for a newer chart now
router.post('/refresh/trade-values', adminGate, async (req, res) => {
  try {
    const { refreshTradeValues } = require('../services/tradeValueService');
    console.log('[Admin] Manual trade value refresh triggered');
    refreshTradeValues({ force: true })
      .then(results => console.log('[Admin] Trade value refresh complete', JSON.stringify(results)))
      .catch(err => console.error('[Admin] Trade value refresh error', err));
    res.json({ ok: true, message: 'Trade value refresh started -- the chart month will update within a minute' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/refresh/depth-charts -- trigger weekly depth chart scrape now
router.post('/refresh/depth-charts', adminGate, async (req, res) => {
  try {
    console.log('[Admin] Manual depth chart refresh triggered');
    refreshDepthCharts()
      .then(() => console.log('[Admin] Depth charts refresh complete'))
      .catch(err => console.error('[Admin] Depth charts error', err));
    res.json({ ok: true, message: 'Depth chart refresh started -- data will update within ~60 seconds' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/load-player-data -- one-time deep load: PFR combine stats, ESPN draft results, RotoWire college injuries
router.post('/load-player-data', adminGate, async (req, res) => {
  try {
    console.log('[Admin] Manual player data load triggered');
    loadPlayerData()
      .then(r => console.log('[Admin] Player data load complete', r))
      .catch(err => console.error('[Admin] Player data load error', err));
    res.json({ ok: true, message: 'Player data load started (PFR + ESPN + RotoWire) -- data will update within ~2 minutes' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/data-status -- shows last updated timestamps per source
router.get('/data-status', adminGate, async (req, res) => {
  try {
    const RankingSnapshot = require('../models/RankingSnapshot');
    const [latestFp, latestKtc, latestUdg, playerCount, playersWithFp, playersWithKtc] = await Promise.all([
      RankingSnapshot.findOne({ source: 'fantasypros' }).sort({ snapshotDate: -1 }).lean(),
      RankingSnapshot.findOne({ source: 'ktc' }).sort({ snapshotDate: -1 }).lean(),
      RankingSnapshot.findOne({ source: 'underdog' }).sort({ snapshotDate: -1 }).lean(),
      Player.countDocuments(),
      Player.countDocuments({ fantasyProsRank: { $exists: true, $ne: null } }),
      Player.countDocuments({ ktcValue: { $exists: true, $ne: null } }),
    ]);
    res.json({
      playerCount,
      sources: {
        fantasyPros: { lastUpdated: latestFp?.snapshotDate || null, playersWithData: playersWithFp },
        ktc:         { lastUpdated: latestKtc?.snapshotDate || null, playersWithData: playersWithKtc },
        underdog:    { lastUpdated: latestUdg?.snapshotDate || null },
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/learn -- scan all user leagues + leaguemate leagues for completed drafts
// Skips any draft already processed. Runs async; returns immediately with job status.
router.post('/learn', adminGate, async (req, res) => {
  try {
    const userId = req.user.sleeperId;
    const leagues = await sleeperService.getUserLeagues(userId).catch(() => []);
    const leagueIds = leagues.map(l => l.league_id).filter(Boolean);

    if (leagueIds.length === 0) {
      return res.json({ ok: false, message: 'No leagues found for this user' });
    }

    // Run async -- respond immediately so Render doesn't time out
    learnFromUserLeagues(userId, leagueIds)
      .then(summary => console.log('[Admin] Learn complete:', summary))
      .catch(err => console.error('[Admin] Learn error:', err));

    res.json({
      ok: true,
      message: `Scanning ${leagueIds.length} leagues + leaguemate leagues for completed drafts. Manager profiles will update within ~2 minutes.`,
      leagueCount: leagueIds.length,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/manager-profiles -- scouting summaries for all leaguemates
// Optional query param ?leagueId=XXX narrows to a single league and adds win-window data.
router.get('/manager-profiles', adminGate, async (req, res) => {
  try {
    const userId = req.user.sleeperId;
    const { leagueId } = req.query;
    const League = require('../models/League');

    if (leagueId) {
      // ── League-scoped view ────────────────────────────────────────────────
      const [rosters, leagueDoc, usersMap] = await Promise.all([
        sleeperService.getRosters(leagueId).catch(() => []),
        League.findOne({ sleeperId: leagueId }).lean().catch(() => null),
        sleeperService.buildUserMap(leagueId).catch(() => ({})),
      ]);

      // Build a rosterMap keyed by ownerId so we can attach win-window data
      const cachedRosterByOwner = {};
      for (const r of (leagueDoc?.rosters || [])) {
        if (r.ownerId) cachedRosterByOwner[r.ownerId] = r;
      }

      const ownerIds = rosters.map(r => r.owner_id).filter(Boolean);
      const profiles = await ManagerProfile.find({ sleeperId: { $in: ownerIds } }).lean();
      const profileMap = Object.fromEntries(profiles.map(p => [p.sleeperId, p]));

      const baseEnriched = rosters.map((roster) => {
        const ownerId = roster.owner_id;
        const fallbackSleeperId = ownerId || `orphan-${roster.roster_id}`;
        const p = profileMap[ownerId];
        const cached = cachedRosterByOwner[ownerId] || {};
        const user = usersMap[ownerId] || {};
        return {
          sleeperId: fallbackSleeperId,
          username: p?.username || user.username || cached.ownerUsername || ownerId || 'Unassigned Team',
          teamName: user.teamName || cached.ownerTeamName || null,
          scoutingNotes: p?.scoutingNotes || [],
          positionWeights: p?.positionWeights,
          earlyRoundPositionWeights: p?.earlyRoundPositionWeights,
          topColleges: Object.entries(p?.collegeAffinities || {})
            .sort(([, a], [, b]) => b - a).slice(0, 3).map(([name, count]) => ({ name, count })),
          topNflTeams: Object.entries(p?.nflTeamAffinities || {})
            .sort(([, a], [, b]) => b - a).slice(0, 3).map(([team, count]) => ({ team, count })),
          playerPickCounts: p?.playerPickCounts,
          totalPicksObserved: p?.totalPicksObserved || 0,
          draftsObserved: p?.draftsObserved?.length || 0,
          seasonsObserved: p?.seasonsObserved || [],
          leaguesObserved: p?.leaguesObserved || [],
          draftQualityScore: p?.draftQualityScore ?? 50,
          draftValueOverExpected: p?.draftValueOverExpected ?? 0,
          draftHitRate: p?.draftHitRate ?? 0,
          draftQualityTier: p?.draftQualityTier || 'unknown',
          lastUpdated: p?.lastUpdated,
          // Win-window from cached league roster (league-specific context)
          winWindowLabel: cached.winWindowLabel || null,
          winWindowReason: cached.winWindowReason || null,
          positionalNeeds: cached.positionalNeeds || null,
          isCurrentUser: ownerId === userId,
        };
      });

      const enriched = await enrichProfilesWithDraftClass(baseEnriched);
      return res.json({ profiles: enriched, leagueId, totalLeaguemates: ownerIds.length - 1 });
    }

    // ── Default: all leaguemates across all leagues ───────────────────────
    const leagues = await sleeperService.getUserLeagues(userId).catch(() => []);

    // Collect all leaguemate Sleeper user IDs across all leagues
    const leaguemateIds = new Set();
    const userNameMap = {};
    for (const league of leagues) {
      try {
        const rosters = await sleeperService.getRosters(league.league_id);
        const usersMap = await sleeperService.buildUserMap(league.league_id).catch(() => ({}));
        for (const r of rosters) {
          if (r.owner_id && r.owner_id !== userId) {
            leaguemateIds.add(r.owner_id);
            if (usersMap[r.owner_id]) userNameMap[r.owner_id] = usersMap[r.owner_id];
          }
        }
      } catch { /* skip */ }
    }

    const profiles = await ManagerProfile.find({
      sleeperId: { $in: [...leaguemateIds] },
    }).lean();

    const profileMap = Object.fromEntries(profiles.map(p => [p.sleeperId, p]));
    const baseEnriched = [...leaguemateIds].map((sid) => {
      const p = profileMap[sid];
      const u = userNameMap[sid] || {};
      return {
        sleeperId: sid,
        username: p?.username || u.username || sid,
        teamName: u.teamName || null,
        scoutingNotes: p?.scoutingNotes || [],
        positionWeights: p?.positionWeights,
        earlyRoundPositionWeights: p?.earlyRoundPositionWeights,
        topColleges: Object.entries(p?.collegeAffinities || {})
          .sort(([, a], [, b]) => b - a).slice(0, 3).map(([name, count]) => ({ name, count })),
        topNflTeams: Object.entries(p?.nflTeamAffinities || {})
          .sort(([, a], [, b]) => b - a).slice(0, 3).map(([team, count]) => ({ team, count })),
        playerPickCounts: p?.playerPickCounts,
        totalPicksObserved: p?.totalPicksObserved || 0,
        draftsObserved: p?.draftsObserved?.length || 0,
        seasonsObserved: p?.seasonsObserved || [],
        leaguesObserved: p?.leaguesObserved || [],
        draftQualityScore: p?.draftQualityScore ?? 50,
        draftValueOverExpected: p?.draftValueOverExpected ?? 0,
        draftHitRate: p?.draftHitRate ?? 0,
        draftQualityTier: p?.draftQualityTier || 'unknown',
        lastUpdated: p?.lastUpdated,
      };
    });

    const enriched = await enrichProfilesWithDraftClass(baseEnriched);
    const totalProfiled = enriched.filter(p => p.totalPicksObserved > 0).length;

    res.json({
      profiles: enriched,
      totalLeaguemates: leaguemateIds.size,
      totalProfiled,
      unprofiled: leaguemateIds.size - totalProfiled,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/manager-search?q=TEXT -- search any manager by username (not limited to leaguemates)
router.get('/manager-search', adminGate, async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (q.length < 2) return res.json({ profiles: [] });

    const profiles = await ManagerProfile.find({
      $or: [
        { username: { $regex: q, $options: 'i' } },
        { sleeperId: { $regex: q, $options: 'i' } },
      ],
    }).limit(20).lean();

    const baseEnriched = profiles.map(p => ({
      sleeperId: p.sleeperId,
      username: p.username,
      scoutingNotes: p.scoutingNotes || [],
      positionWeights: p.positionWeights,
      earlyRoundPositionWeights: p.earlyRoundPositionWeights,
      topColleges: Object.entries(p.collegeAffinities || {})
        .sort(([, a], [, b]) => b - a).slice(0, 3).map(([name, count]) => ({ name, count })),
      topNflTeams: Object.entries(p.nflTeamAffinities || {})
        .sort(([, a], [, b]) => b - a).slice(0, 3).map(([team, count]) => ({ team, count })),
      playerPickCounts: p.playerPickCounts,
      totalPicksObserved: p.totalPicksObserved || 0,
      draftsObserved: p.draftsObserved?.length || 0,
      seasonsObserved: p.seasonsObserved || [],
      leaguesObserved: p.leaguesObserved || [],
      draftQualityScore: p.draftQualityScore ?? 50,
      draftValueOverExpected: p.draftValueOverExpected ?? 0,
      draftHitRate: p.draftHitRate ?? 0,
      draftQualityTier: p.draftQualityTier || 'unknown',
      lastUpdated: p.lastUpdated,
    }));

    const enriched = await enrichProfilesWithDraftClass(baseEnriched);
    res.json({ profiles: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/seed-devy-master-board -- (re)load backend/data/devyMasterBoard.json
router.post('/seed-devy-master-board', adminGate, async (req, res) => {
  try {
    const result = await require('../services/devyMasterBoard').seedDevyMasterBoard();
    res.json({ message: `Devy master board loaded (${result.total} prospects)`, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/seed-rookies/:year -- seed a draft class if not already in DB
router.post('/seed-rookies/:year', adminGate, async (req, res) => {
  const year = parseInt(req.params.year, 10);
  if (isNaN(year) || year < 2020 || year > 2030) {
    return res.status(400).json({ error: 'Invalid year' });
  }
  try {
    const existing = await Player.countDocuments({ nflDraftYear: year });
    if (existing > 0) {
      return res.json({ message: `${year} class already seeded (${existing} players found)`, seeded: 0 });
    }
    const { calculateDAS } = require('../services/scoringEngine');
    const seed = require(`../../data/rookieSeed${year}.json`);
    let count = 0;
    for (const p of seed) {
      const { score, breakdown } = calculateDAS(p);
      await Player.findOneAndUpdate(
        { name: p.name, position: p.position },
        { ...p, dasScore: score, dasBreakdown: breakdown, dataSource: 'seed' },
        { upsert: true }
      );
      count++;
    }
    res.json({ message: `Seeded ${count} players from ${year} class`, seeded: count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/sync-sleeper-ids -- back-fill sleeperId on players missing one
router.post('/sync-sleeper-ids', adminGate, async (req, res) => {
  try {
    const result = await runSyncSleeperIds();
    res.json({
      message: `Synced Sleeper IDs: ${result.updated} updated, ${result.notFound} not matched`,
      ...result,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/import-sleeper-players
// Upserts all skill-position players from Sleeper's /players/nfl into our DB.
router.post('/import-sleeper-players', adminGate, async (req, res) => {
  try {
    const result = await importSleeperPlayers();
    res.json({
      message: `Import complete: ${result.created} created, ${result.updated} updated, ${result.skipped} skipped (non-skill pos)`,
      ...result,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/import-devy-players
// Seeds college/devy prospects from Sleeper's /players/nfl (years_exp === -1) into our DB.
// Run once to seed, then re-run after each NFL draft to remove graduated prospects.
router.post('/import-devy-players', adminGate, async (req, res) => {
  try {
    const result = await importDevyPlayers();
    res.json({
      message: `Devy import complete: ${result.created} created, ${result.updated} updated, ${result.skipped} skipped`,
      ...result,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/devy-players
// Returns all isDevy=true records — useful for auditing what was seeded.
router.get('/devy-players', adminGate, async (req, res) => {
  try {
    const players = await Player.find({ isDevy: true })
      .select('name position college devyClass devyKtcValue devyKtcRank sheetRank sheetRating sleeperId dataSource bigBoardRank')
      .sort({ sheetRank: 1, devyKtcRank: 1, devyKtcValue: -1 })
      .lean();
    res.json({ count: players.length, players });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/fix-devy-flags
// Compares every isDevy=true DB record against the live Sleeper player map and strips isDevy
// from any player Sleeper no longer considers a devy prospect (retired, active NFL vet, etc.).
// Run this once to repair a polluted DB, then re-run after each NFL draft to clean up graduates.
router.post('/fix-devy-flags', adminGate, async (req, res) => {
  try {
    const { getAllPlayers } = require('../services/sleeperService');
    const sleeperMap = await getAllPlayers('nfl');

    const parseYearsExp = (sp = {}) => {
      const v = Number(sp.years_exp);
      return Number.isFinite(v) ? v : null;
    };

    const isValidDevy = (sp = {}) => {
      if (!sp || typeof sp !== 'object') return false;
      const yearsExp = parseYearsExp(sp);
      if (yearsExp === -1) return true;
      if (sp.active === false) return false;
      const statusLower = (sp.status || '').toLowerCase();
      if (statusLower === 'inactive' || statusLower === 'retired') return false;
      return yearsExp === 0 && !sp.team && !!sp.college;
    };

    const devyPlayers = await Player.find({ isDevy: true }).select('_id sleeperId name devyClass nflDraftYear team').lean();
    let cleared = 0;
    let kept = 0;
    const clearedNames = [];
    const currentYear = new Date().getFullYear();

    for (const p of devyPlayers) {
      // For scraper-sourced players without a Sleeper ID, use devyClass or nflDraftYear
      // as the graduation signal — these are the fields populated by KTC/NFLMDB/Sheet.
      if (!p.sleeperId) {
        const gradYear = Number(p.devyClass || p.nflDraftYear || 0);
        // Past classes are always done. Current-year class only clears if we
        // know they landed on an NFL team (p.team set); undrafted/returned players stay.
        const isPastClass = Number.isFinite(gradYear) && gradYear > 0 && gradYear < currentYear;
        const isCurrentClassDrafted = Number.isFinite(gradYear) && gradYear === currentYear && !!p.team;
        if (isPastClass || isCurrentClassDrafted) {
          await Player.updateOne({ _id: p._id }, { $set: { isDevy: false } });
          cleared++;
          if (clearedNames.length < 40) clearedNames.push(p.name);
        } else {
          kept++;
        }
        continue;
      }
      const sp = sleeperMap[p.sleeperId];
      if (isValidDevy(sp)) {
        kept++;
      } else {
        await Player.updateOne({ _id: p._id }, { $set: { isDevy: false } });
        cleared++;
        if (clearedNames.length < 40) clearedNames.push(p.name);
      }
    }

    console.log(`[Admin] fix-devy-flags: ${kept} kept, ${cleared} cleared`);
    res.json({
      ok: true,
      message: `Devy flag repair complete: ${kept} valid devy players kept, ${cleared} incorrectly tagged players cleared.`,
      kept,
      cleared,
      sample: clearedNames,
    });
  } catch (err) {
    console.error('[Admin] fix-devy-flags error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/refresh/devy-rankings
// Fetches the curated Google Sheet, KTC devy values, NFLMDB big board, and FP devy rankings.
// The sheet is the source of truth for ranking order; KTC remains a comparison signal.
// Safe to run repeatedly — fires async so the response returns immediately.
router.post('/refresh/devy-rankings', adminGate, async (req, res) => {
  try {
    console.log('[Admin] Devy rankings refresh triggered');
    refreshDevyRankings()
      .then(r => console.log('[Admin] Devy rankings refresh complete', JSON.stringify(r)))
      .catch(err => console.error('[Admin] Devy rankings refresh error', err));
    res.json({ ok: true, message: 'Devy rankings refresh started — Google Sheet + KTC + NFLMDB + FP will update within ~90 seconds' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/refresh/devy-rankings/sync
// Same as above but waits for completion and returns full results.
// Useful for one-time seeding or verifying the import.
router.post('/refresh/devy-rankings/sync', adminGate, async (req, res) => {
  try {
    console.log('[Admin] Devy rankings sync refresh triggered');
    const result = await refreshDevyRankings();
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[Admin] Devy rankings sync error', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
