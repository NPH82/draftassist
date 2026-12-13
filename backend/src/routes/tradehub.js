/**
 * Trade Hub routes (off-season mode)
 */

const express = require('express');
const router = express.Router();

const { requireAuth } = require('../middleware/auth');
const League = require('../models/League');
const Player = require('../models/Player');
const { resolvePlayerValues } = require('../utils/tradeValueSources');
const { futurePickForGap } = require('../services/tradeEngine');
const { getValueContext, getValueSourcesMeta } = require('../services/tradeValueService');
const { buildTeamReport } = require('../services/teamReportService');
const { writeUpReport, isConfigured: aiConfigured } = require('../services/tradeAdvisorLlm');

const POSITION_TARGETS = { QB: 2, RB: 5, WR: 6, TE: 2 };

// Trade value on the FantasyPros scale for this league's format. Uses the latest
// monthly chart (or DynastyProcess) when loaded; stored values otherwise.
function playerValue(p, ctx = null) {
  if (!p) return 0;
  if (ctx) {
    const resolved = resolvePlayerValues(p, ctx);
    if (resolved.primary > 0) return resolved.primary;
  }
  if ((p.fantasyProsValue || 0) > 0) return p.fantasyProsValue;
  if ((p.marketValue || 0) > 0) return Math.round(p.marketValue / 140);
  return 0;
}

function countPositions(players = []) {
  const counts = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const p of players) {
    if (counts[p.position] !== undefined) counts[p.position] += 1;
  }
  return counts;
}

function rankNeeds(players = []) {
  const counts = countPositions(players);
  return Object.keys(POSITION_TARGETS)
    .map(pos => ({ pos, deficit: Math.max(0, POSITION_TARGETS[pos] - (counts[pos] || 0)) }))
    .sort((a, b) => b.deficit - a.deficit);
}

function fairnessFromValues(give, receive) {
  const giveTotal = give.reduce((s, a) => s + (a.fpValue || 0), 0);
  const receiveTotal = receive.reduce((s, a) => s + (a.fpValue || 0), 0);
  if (giveTotal === 0 && receiveTotal === 0) {
    return { isFair: true, deltaPercent: 0, givingValue: 0, receivingValue: 0 };
  }
  const delta = Math.abs(giveTotal - receiveTotal);
  const base = Math.max(giveTotal, receiveTotal, 1);
  const deltaPercent = Math.round((delta / base) * 100);
  return {
    isFair: deltaPercent <= 18,
    deltaPercent,
    givingValue: Math.round(giveTotal * 10) / 10,
    receivingValue: Math.round(receiveTotal * 10) / 10,
  };
}

function playerAsset(p, ctx) {
  const resolved = ctx ? resolvePlayerValues(p, ctx) : null;
  return {
    type: 'player',
    label: `${p.name} (${p.position})`,
    fpValue: playerValue(p, ctx),
    valueSource: resolved?.primary > 0 ? resolved.primarySource : 'stored',
    siteValues: resolved?.raw || {},
    comparison: resolved?.comparison || null,
  };
}

function valueNotesFor(assets = []) {
  return assets
    .filter(a => a.comparison && a.comparison.flagged)
    .map(a => `${a.label.replace(/ \([A-Z]+\)$/, '')}: ${a.comparison.note}`);
}

function pickSweetenerAsset(targetFp, ctx = null) {
  if (ctx && ctx.fpPicks && ctx.fpPicks.length > 1) {
    const pick = futurePickForGap(targetFp, ctx);
    return { type: 'pick', label: pick.label, fpValue: pick.fpValue, valueSource: 'fantasypros' };
  }
  if (targetFp >= 25) return { type: 'pick', label: '2027 1st (est.)', fpValue: 26 };
  if (targetFp >= 18) return { type: 'pick', label: '2027 2nd (est.)', fpValue: 16 };
  return { type: 'pick', label: '2027 3rd (est.)', fpValue: 9 };
}

// GET /api/tradehub -- trade suggestions across all leagues
router.get('/', requireAuth, async (req, res) => {
  try {
    const { sleeperId } = req.user;

    const allMyLeagues = await League.find({ 'rosters.ownerId': sleeperId }).lean();
    const allPlayers = await Player.find({}).lean();
    const playerMap = Object.fromEntries(allPlayers.map(p => [p.sleeperId, p]));

    const byLeague = allMyLeagues.map((league) => {
      // Values follow this league's settings (superflex / TE premium / team count).
      const ctx = getValueContext(league);
      const pv = p => playerValue(p, ctx);
      const myRoster = (league.rosters || []).find(r => r.ownerId === sleeperId);
      if (!myRoster) {
        return { leagueId: league.sleeperId, leagueName: league.name, valueSettings: ctx.settings.label, trades: [] };
      }

      // Build an exact id→ownerId map for this league so each player ID maps to one owner only.
      // This prevents players appearing under the wrong manager when sleeperId field lookups overlap.
      const idToOwner = new Map();
      for (const roster of (league.rosters || [])) {
        const ids = [...(roster.allPlayerIds || []), ...(roster.playerIds || [])];
        for (const id of ids) {
          if (!idToOwner.has(id)) idToOwner.set(id, roster.ownerId);
        }
      }

      const myIds = new Set([...(myRoster.allPlayerIds || []), ...(myRoster.playerIds || [])]);
      const myPlayers = [...myIds]
        .filter(id => idToOwner.get(id) === sleeperId)
        .map(id => playerMap[id])
        .filter(Boolean);
      const rankedNeeds = rankNeeds(myPlayers);
      const strictNeeds = rankedNeeds.filter(n => n.deficit > 0);
      const myNeeds = strictNeeds.length > 0 ? strictNeeds : rankedNeeds.slice(0, 2);

      const myCounts = countPositions(myPlayers);
      const surplusPositions = Object.keys(POSITION_TARGETS)
        .filter(pos => (myCounts[pos] || 0) > POSITION_TARGETS[pos]);

      const partnerRosters = (league.rosters || []).filter(r => r.ownerId !== sleeperId);
      const trades = [];
      const seenTargetIds = new Set();

      for (const need of myNeeds.slice(0, 2)) {
        for (const partner of partnerRosters) {
          if (trades.length >= 6) break;

          // Only include IDs that the idToOwner map confirms belong to this partner.
          const partnerIds = [...new Set([...(partner.allPlayerIds || []), ...(partner.playerIds || [])])]
            .filter(id => idToOwner.get(id) === partner.ownerId);
          const partnerPlayers = partnerIds
            .map(id => playerMap[id])
            .filter(Boolean);

          const candidate = partnerPlayers
            .filter(p => p.position === need.pos && pv(p) > 0)
            .sort((a, b) => pv(b) - pv(a))[0];

          if (!candidate) continue;
          if (seenTargetIds.has(String(candidate.sleeperId || candidate._id))) continue;

          const candidateFp = pv(candidate);

          let offer = myPlayers
            .filter(p => p.position !== need.pos && pv(p) > 0)
            .filter(p => surplusPositions.length === 0 || surplusPositions.includes(p.position))
            .sort((a, b) => Math.abs(pv(a) - candidateFp) - Math.abs(pv(b) - candidateFp))[0];

          if (!offer) {
            offer = myPlayers
              .filter(p => pv(p) > 0)
              .sort((a, b) => Math.abs(pv(a) - candidateFp) - Math.abs(pv(b) - candidateFp))[0];
          }

          const targetAssets = [playerAsset(candidate, ctx)];

          let yourAssets;
          if (offer) {
            yourAssets = [playerAsset(offer, ctx)];
          } else {
            yourAssets = [pickSweetenerAsset(candidateFp, ctx)];
          }

          const fairness = fairnessFromValues(yourAssets, targetAssets);

          trades.push({
            type: 'buy',
            summary: `Acquire ${candidate.name} for ${need.pos} depth`,
            reason: `You need ${need.pos}. ${partner.ownerUsername || partner.ownerName || 'This manager'} has ${candidate.name} available at a reasonable value band.`,
            targetManager: {
              rosterId: partner.rosterId,
              username: partner.ownerUsername || partner.ownerName || partner.ownerId,
            },
            targetAssets,
            yourAssets,
            fairness,
            valueNotes: valueNotesFor([...targetAssets, ...yourAssets]),
          });

          seenTargetIds.add(String(candidate.sleeperId || candidate._id));
        }
      }

      return {
        leagueId: league.sleeperId,
        leagueName: league.name,
        valueSettings: ctx.settings.label,
        trades,
      };
    });

    res.json({ byLeague, valueSources: getValueSourcesMeta() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const TEAM_REPORT_CONCURRENCY = 4;

// GET /api/tradehub/team-report?leagueId=&mode=now|dynasty&ai=1
// Weak spots and trade ideas for your team. Without leagueId: every league you're in.
// ai=1 (one league only) adds an AI write-up when ANTHROPIC_API_KEY is set.
router.get('/team-report', requireAuth, async (req, res) => {
  try {
    const { sleeperId } = req.user;
    const mode = req.query.mode === 'dynasty' ? 'dynasty' : 'now';
    const wantAi = req.query.ai === '1' && Boolean(req.query.leagueId);
    const filter = { 'rosters.ownerId': sleeperId };
    if (req.query.leagueId) filter.sleeperId = String(req.query.leagueId);
    const leagues = await League.find(filter).lean();
    if (req.query.leagueId && leagues.length === 0) return res.status(404).json({ error: 'League not found' });

    const buildOne = async (league) => {
      const ctx = getValueContext(league);
      try {
        const report = await buildTeamReport({
          league,
          sleeperId,
          mode,
          valueOf: p => playerValue(p, ctx),
          assetOf: p => playerAsset(p, ctx),
          valueNotesFor,
          pickForGap: gap => pickSweetenerAsset(gap, ctx),
          valueSettings: ctx.settings.label,
        });
        if (wantAi) report.ai = await writeUpReport(report, { userId: sleeperId });
        return report;
      } catch (err) {
        console.error(`[TradeHub] Team report failed for ${league.sleeperId}:`, err.message);
        return { leagueId: league.sleeperId, leagueName: league.name, error: 'Could not build this league\'s report.', weakSpots: [], strengths: [], ideas: [] };
      }
    };
    // A few leagues at a time keeps Sleeper requests polite when you're in many leagues.
    const reports = new Array(leagues.length);
    let next = 0;
    const worker = async () => {
      while (next < leagues.length) {
        const i = next;
        next += 1;
        reports[i] = await buildOne(leagues[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(TEAM_REPORT_CONCURRENCY, leagues.length) }, worker));
    res.json({ reports, aiAvailable: aiConfigured(), valueSources: getValueSourcesMeta() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/tradehub/value-sources -- which chart editions are loaded, and this league's settings
router.get('/value-sources', requireAuth, async (req, res) => {
  try {
    const league = req.query.leagueId
      ? await League.findOne({ sleeperId: String(req.query.leagueId), 'rosters.ownerId': req.user.sleeperId }).lean()
      : null;
    res.json(getValueSourcesMeta(league));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports._internals = { playerValue, playerAsset, valueNotesFor, pickSweetenerAsset, fairnessFromValues };
