/**
 * Team report: weak spots, strengths and trade ideas for the user's team in one league.
 * See utils/teamWeakSpots.js for the method.
 *
 * Mode "now" scores lineups by Sleeper's projected points under the league's own
 * scoring, averaged over the next three weeks. Mode "dynasty" scores them by trade
 * value (latest FantasyPros chart for the league's settings, DynastyProcess for
 * players not on it). When projections can't be read (off-season, Sleeper down),
 * "now" falls back to "dynasty" and says so.
 */

const tw = require('../utils/teamWeakSpots');

const PROJECTION_WEEKS = 3;
const LAST_REGULAR_WEEK = 18;

function defaultDeps() {
  return {
    sleeper: require('./sleeperService'),
    Player: require('../models/Player'),
  };
}

function pickRecord(records = []) {
  // Duplicate records can share a Sleeper id; prefer the NFL (non-devy) one with a skill position.
  const skill = records.filter(r => tw.SKILL_POSITIONS.includes(r.position));
  return skill.find(r => !r.isDevy) || skill[0] || null;
}

async function loadPlayers(Player, ids) {
  const docs = await Player.find({ sleeperId: { $in: ids } })
    .select('sleeperId name position team age isDevy currentInjuryStatus fantasyProsValue marketValue')
    .lean();
  const grouped = {};
  for (const d of docs) (grouped[d.sleeperId] = grouped[d.sleeperId] || []).push(d);
  const map = {};
  for (const [id, recs] of Object.entries(grouped)) {
    const rec = pickRecord(recs);
    if (rec) map[id] = rec;
  }
  return map;
}

/** Live Sleeper rosters, falling back to the copy saved at the last league sync. */
async function loadRosters(league, sleeper) {
  const cached = league.rosters || [];
  const byRosterId = Object.fromEntries(cached.map(r => [r.rosterId, r]));
  try {
    const live = await sleeper.getRosters(league.sleeperId);
    if (Array.isArray(live) && live.length > 0) {
      return {
        source: 'live',
        rosters: live.map((r) => {
          const saved = byRosterId[r.roster_id] || {};
          return {
            rosterId: r.roster_id,
            ownerId: r.owner_id,
            username: saved.ownerUsername || saved.ownerTeamName || `Team ${r.roster_id}`,
            winWindow: saved.winWindowLabel || null,
            playerIds: (r.players || []).map(String),
            inactiveIds: [...(r.taxi || []), ...(r.reserve || [])].map(String),
          };
        }),
      };
    }
  } catch (err) {
    console.warn(`[TeamReport] Live rosters unavailable for ${league.sleeperId}: ${err.message}`);
  }
  return {
    source: 'saved',
    rosters: cached.map(r => ({
      rosterId: r.rosterId,
      ownerId: r.ownerId,
      username: r.ownerUsername || r.ownerTeamName || `Team ${r.rosterId}`,
      winWindow: r.winWindowLabel || null,
      playerIds: [...new Set([...(r.allPlayerIds || []), ...(r.playerIds || [])])].map(String),
      inactiveIds: (r.taxiPlayerIds || []).map(String),
    })),
  };
}

/** Projections for the next weeks, or null when they can't be used. */
async function loadProjections(sleeper) {
  try {
    const state = await sleeper.getNflState();
    if (!state || state.season_type !== 'regular') return null;
    const first = Number(state.week) || 1;
    const weeks = [];
    for (let w = first; w < first + PROJECTION_WEEKS && w <= LAST_REGULAR_WEEK; w += 1) weeks.push(w);
    const data = await Promise.all(weeks.map(w => sleeper.getWeekProjections(state.season, w)));
    const usable = data.filter(d => d && Object.keys(d).length > 0);
    if (usable.length === 0) return null;
    return { season: state.season, weeks, data: usable };
  } catch (err) {
    console.warn(`[TeamReport] Projections unavailable: ${err.message}`);
    return null;
  }
}

function weekLabel(weeks) {
  if (weeks.length === 1) return `week ${weeks[0]}`;
  return `weeks ${weeks[0]}-${weeks[weeks.length - 1]}`;
}

/**
 * Build the report for one league.
 * opts: { league, sleeperId, mode, valueOf, assetOf, valueNotesFor, pickForGap, valueSettings, projections }
 *   valueOf(player)  -> trade value (FantasyPros scale) for this league's settings
 *   assetOf(player)  -> display asset with site values and comparison
 *   pickForGap(gap)  -> { type, label, fpValue } pick to top up a light package
 */
async function buildTeamReport(opts, deps = defaultDeps()) {
  const { league, sleeperId, valueOf, assetOf, valueNotesFor = () => [], pickForGap = null, valueSettings = null } = opts;
  const requested = opts.mode === 'dynasty' ? 'dynasty' : 'now';
  const { slots, skipped } = tw.starterSlots(league.rosterPositions);
  const base = {
    leagueId: league.sleeperId,
    leagueName: league.name,
    valueSettings,
    requestedMode: requested,
    ignoredSlots: [...new Set(skipped)],
  };

  const { source, rosters } = await loadRosters(league, deps.sleeper);
  if (!rosters.some(r => r.ownerId === sleeperId)) {
    return { ...base, mode: requested, error: 'Your roster was not found in this league.', weakSpots: [], strengths: [], ideas: [] };
  }
  if (slots.length === 0) {
    return { ...base, mode: requested, error: 'This league has no QB, RB, WR or TE starting slots to check.', weakSpots: [], strengths: [], ideas: [] };
  }

  const allIds = [...new Set(rosters.flatMap(r => r.playerIds))];
  const playerMap = await loadPlayers(deps.Player, allIds);

  let mode = requested;
  let note = null;
  let projections = null;
  if (mode === 'now') {
    projections = opts.projections !== undefined ? opts.projections : await loadProjections(deps.sleeper);
    if (!projections) {
      mode = 'dynasty';
      note = 'Weekly projections aren\'t available right now, so lineups are compared by dynasty value instead.';
    }
  }

  const scoring = league.scoringSettings || {};
  const projCache = new Map();
  const scoreOf = mode === 'now'
    ? (p) => {
      const id = String(p.sleeperId);
      if (!projCache.has(id)) projCache.set(id, tw.averageProjection(projections.data, id, scoring));
      return projCache.get(id);
    }
    : p => Number(valueOf(p)) || 0;
  const unit = mode === 'now' ? 'pts/wk' : 'value';

  const teams = rosters.map(r => ({
    ownerId: r.ownerId,
    rosterId: r.rosterId,
    username: r.username,
    winWindow: r.winWindow,
    players: r.playerIds.map(id => playerMap[id]).filter(Boolean),
    inactiveIds: r.inactiveIds,
  }));

  const analysis = tw.analyzeLeague({ teams, slots, scoreOf, includeInactive: mode === 'dynasty' });
  const weakSpots = tw.findWeakSpots(analysis, sleeperId);
  const strengths = tw.findStrengths(analysis, sleeperId);
  const ideas = tw.findTradeIdeas(analysis, {
    ownerId: sleeperId,
    weakSpots,
    scoreOf,
    valueOf,
    pickForGap,
    unit,
    minGain: mode === 'now' ? 1.5 : 3,
  });
  const me = analysis.teams.find(t => t.ownerId === sleeperId);

  return {
    ...base,
    mode,
    note,
    unit,
    scoreLabel: mode === 'now'
      ? `Projected points per week, ${weekLabel(projections.weeks)}, with this league's scoring`
      : 'Dynasty trade value for this league\'s settings',
    rosterSource: source,
    lineup: me.lineup.assignments.map(a => ({ key: a.key, player: slim(a.player), score: a.score })),
    weakSpots: weakSpots.map(w => ({ ...w, player: slim(w.player), severity: undefined })),
    strengths: strengths.map(s => ({ ...s, player: slim(s.player) })),
    ideas: ideas.map((idea) => {
      const getAssets = idea.get.map(assetOf);
      const giveAssets = [...idea.give.map(assetOf), ...(idea.pick ? [{ ...idea.pick, type: 'pick' }] : [])];
      return {
        id: idea.id,
        weakSpot: idea.weakSpot,
        partner: idea.partner,
        partnerWeakSpots: idea.partnerWeakSpots,
        getAssets,
        giveAssets,
        myLineupChange: idea.myLineupChange,
        partnerLineupChange: idea.partnerLineupChange,
        unit: idea.unit,
        fairness: idea.fairness,
        rosterNote: idea.rosterNote,
        reasons: idea.reasons,
        valueNotes: valueNotesFor([...getAssets, ...giveAssets]),
      };
    }),
  };
}

function slim(p) {
  if (!p) return null;
  return { sleeperId: p.sleeperId, name: p.name, position: p.position, team: p.team || null, age: p.age || null };
}

module.exports = { buildTeamReport, loadRosters, loadProjections, pickRecord, weekLabel };
