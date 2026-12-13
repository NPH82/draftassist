/**
 * Team weak spots and trade ideas (pure functions, no I/O).
 *
 * How it works:
 *   1. Every roster in a league gets its best legal starting lineup for the league's
 *      starting slots (QB / RB / WR / TE / FLEX / SUPER_FLEX ...), scored either by
 *      projected points ("now") or by dynasty trade value ("dynasty").
 *   2. Each of your starting slots is ranked against the same slot on every other team.
 *      A slot is a weak spot when it ranks in the bottom half and sits clearly below
 *      the league median.
 *   3. For each weak spot, other managers' players who would raise your lineup are
 *      paired with a package from your roster that costs your lineup little and is
 *      close in trade value. The other manager's lineup change, their own weak spots
 *      and their win window decide how likely the deal is to appeal to them.
 */

const SKILL_POSITIONS = ['QB', 'RB', 'WR', 'TE'];

const SLOT_ELIGIBLE = {
  QB: ['QB'],
  RB: ['RB'],
  WR: ['WR'],
  TE: ['TE'],
  FLEX: ['RB', 'WR', 'TE'],
  WRRB_FLEX: ['RB', 'WR'],
  REC_FLEX: ['WR', 'TE'],
  SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'],
};

const NON_STARTING = new Set(['BN', 'TAXI', 'IR', 'RES']);
const REBUILD_LABELS = new Set(['Rebuilding', 'Re-Tooling']);
const FAIR_BAND_PCT = 18;
const YOUNG_AGE = 24;

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function median(values = []) {
  const sorted = values.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function idOf(player) {
  return String(player?.sleeperId ?? '');
}

/** Starting slots this tool can fill, plus the slots it ignores (K, DEF, IDP...). */
function starterSlots(rosterPositions = []) {
  const slots = [];
  const skipped = [];
  for (const raw of Array.isArray(rosterPositions) ? rosterPositions : []) {
    const slot = String(raw || '').toUpperCase();
    if (!slot || NON_STARTING.has(slot)) continue;
    if (SLOT_ELIGIBLE[slot]) slots.push(slot);
    else skipped.push(slot);
  }
  return { slots, skipped };
}

/**
 * Fantasy points for one week of Sleeper projected stats under a league's scoring.
 * Sleeper scores by multiplying each stat by the scoring setting with the same key
 * (TE premium is `bonus_rec_te` x TE receptions). Falls back to `pts_ppr` when the
 * league's scoring is unknown.
 */
function projectedPoints(stats, scoring) {
  if (!stats || typeof stats !== 'object') return 0;
  const entries = Object.entries(scoring || {});
  if (entries.length === 0) return round1(stats.pts_ppr);
  let total = 0;
  for (const [key, weight] of entries) {
    const value = Number(stats[key]);
    const w = Number(weight);
    if (Number.isFinite(value) && Number.isFinite(w)) total += value * w;
  }
  return Math.round(total * 100) / 100;
}

/**
 * Average projected points per week across several weeks of projections
 * ({ playerId: stats } maps). A week with no projection (bye, injury) counts as 0.
 */
function averageProjection(weeks = [], playerId, scoring) {
  if (weeks.length === 0) return 0;
  const id = String(playerId);
  const total = weeks.reduce((sum, week) => sum + projectedPoints(week?.[id], scoring), 0);
  return round1(total / weeks.length);
}

/**
 * Best lineup for the slots. Fixed-position slots are filled first, then the flex
 * slots from the narrowest to the widest, each with the best player left.
 * Returns { assignments: [{ slot, key, player, score }], total, bench }.
 */
function bestLineup(players = [], slots = [], scoreOf = () => 0) {
  const ranked = players
    .filter(p => p && SKILL_POSITIONS.includes(p.position))
    .map(p => ({ player: p, score: Number(scoreOf(p)) || 0 }))
    .sort((a, b) => b.score - a.score);
  const order = slots
    .map((slot, index) => ({ slot, index, eligible: SLOT_ELIGIBLE[slot] || [] }))
    .sort((a, b) => a.eligible.length - b.eligible.length || a.index - b.index);

  const used = new Set();
  const assignments = new Array(slots.length);
  for (const o of order) {
    const pick = ranked.find(r => !used.has(idOf(r.player)) && o.eligible.includes(r.player.position));
    if (pick) {
      used.add(idOf(pick.player));
      assignments[o.index] = { slot: o.slot, player: pick.player, score: pick.score };
    } else {
      assignments[o.index] = { slot: o.slot, player: null, score: 0 };
    }
  }
  labelSlots(assignments);
  const total = Math.round(assignments.reduce((s, a) => s + a.score, 0) * 10) / 10;
  const bench = ranked.filter(r => !used.has(idOf(r.player)));
  return { assignments, total, bench };
}

/** Name repeated slots best-first: RB1, RB2, FLEX1, FLEX2. A single slot keeps its name. */
function labelSlots(assignments) {
  const bySlot = {};
  for (const a of assignments) (bySlot[a.slot] = bySlot[a.slot] || []).push(a);
  for (const [slot, group] of Object.entries(bySlot)) {
    group.sort((a, b) => b.score - a.score);
    group.forEach((a, i) => { a.key = group.length > 1 ? `${slot}${i + 1}` : slot; });
  }
  return assignments;
}

function withoutIds(players, ids) {
  const drop = new Set(ids.map(String));
  return players.filter(p => !drop.has(idOf(p)));
}

/**
 * Lineup total after a trade. `active` players can start now; `incoming` players
 * become active on arrival.
 */
function lineupTotalAfter(team, { give = [], get = [] } = {}, slots, scoreOf) {
  const out = withoutIds(team.activePlayers, give.map(idOf));
  return bestLineup([...out, ...get], slots, scoreOf).total;
}

/**
 * Lineups and slot ranks for every team.
 * teams: [{ ownerId, rosterId, username, winWindow, players, inactiveIds }]
 * includeInactive: count taxi and injured-reserve players too (dynasty view).
 * Returns { slots, teams: [{ ...team, activePlayers, lineup, slotScores }], slotStats }.
 */
function analyzeLeague({ teams = [], slots = [], scoreOf, includeInactive = false }) {
  const analyzed = teams.map((team) => {
    const inactive = new Set(includeInactive ? [] : (team.inactiveIds || []).map(String));
    const players = (team.players || []).filter(Boolean);
    const activePlayers = players.filter(p => !inactive.has(idOf(p)));
    const lineup = bestLineup(activePlayers, slots, scoreOf);
    const slotScores = {};
    for (const a of lineup.assignments) slotScores[a.key] = a.score;
    return { ...team, players, activePlayers, lineup, slotScores };
  });

  const slotStats = {};
  for (const team of analyzed) {
    for (const [key, score] of Object.entries(team.slotScores)) {
      (slotStats[key] = slotStats[key] || { scores: [] }).scores.push(score);
    }
  }
  for (const stat of Object.values(slotStats)) {
    stat.median = round1(median(stat.scores));
    stat.best = round1(Math.max(...stat.scores));
  }
  return { slots, teams: analyzed, slotStats };
}

function rankAmong(score, scores) {
  return 1 + scores.filter(s => s > score).length;
}

/**
 * Weak spots for one team: starting slots in the bottom half of the league and at
 * least `minGapPct` below the league median. Sorted most severe first.
 */
function findWeakSpots(analysis, ownerId, { minGapPct = 0.1, maxSpots = 3 } = {}) {
  const team = analysis.teams.find(t => t.ownerId === ownerId);
  if (!team) return [];
  const count = analysis.teams.length;
  const spots = [];
  for (const a of team.lineup.assignments) {
    const stat = analysis.slotStats[a.key];
    const rank = rankAmong(a.score, stat.scores);
    const gap = stat.median - a.score;
    const gapPct = stat.median > 0 ? gap / stat.median : 0;
    if (rank <= Math.ceil(count / 2) || gapPct < minGapPct) continue;
    spots.push({
      key: a.key,
      slot: a.slot,
      positions: SLOT_ELIGIBLE[a.slot],
      player: a.player,
      score: round1(a.score),
      leagueMedian: stat.median,
      leagueBest: stat.best,
      rank,
      teams: count,
      gap: round1(gap),
      severity: gapPct + (rank / count) * 0.25,
    });
  }
  return spots.sort((x, y) => y.severity - x.severity).slice(0, maxSpots);
}

/** Slots where a team ranks in the top quarter. */
function findStrengths(analysis, ownerId) {
  const team = analysis.teams.find(t => t.ownerId === ownerId);
  if (!team) return [];
  const top = Math.max(1, Math.ceil(analysis.teams.length / 4));
  return team.lineup.assignments
    .map((a) => {
      const stat = analysis.slotStats[a.key];
      return { key: a.key, player: a.player, score: round1(a.score), rank: rankAmong(a.score, stat.scores), leagueMedian: stat.median };
    })
    .filter(s => s.player && s.rank <= top)
    .sort((a, b) => a.rank - b.rank);
}

function sumValue(players, valueOf) {
  return players.reduce((s, p) => s + (Number(valueOf(p)) || 0), 0);
}

function fairness(giveValue, getValue) {
  const base = Math.max(giveValue, getValue, 1);
  const deltaPercent = Math.round((Math.abs(giveValue - getValue) / base) * 100);
  return {
    isFair: deltaPercent <= FAIR_BAND_PCT,
    deltaPercent,
    givingValue: round1(giveValue),
    receivingValue: round1(getValue),
  };
}

/** Packages from your roster worth about `targetValue`: single players, then pairs. */
function givePackages(pool, targetValue, valueOf) {
  const priced = pool.filter(p => (Number(valueOf(p)) || 0) > 0);
  const lo = targetValue * 0.7;
  const hi = targetValue * 1.3;
  const packs = priced.filter(p => valueOf(p) >= lo && valueOf(p) <= hi).map(p => [p]);
  const small = priced.filter(p => valueOf(p) < targetValue).sort((a, b) => valueOf(b) - valueOf(a)).slice(0, 10);
  for (let i = 0; i < small.length; i += 1) {
    for (let j = i + 1; j < small.length; j += 1) {
      const v = valueOf(small[i]) + valueOf(small[j]);
      if (v >= lo && v <= hi) packs.push([small[i], small[j]]);
    }
  }
  // Below the band: the best one or two pieces, to be topped up with a pick.
  if (packs.length === 0 && small.length > 0) {
    const fallback = small.length > 1 && valueOf(small[0]) < targetValue * 0.7 ? [small[0], small[1]] : [small[0]];
    if (sumValue(fallback, valueOf) >= targetValue * 0.4) packs.push(fallback);
  }
  return packs;
}

function ageOf(p) {
  return Number(p?.age) || null;
}

/**
 * Trade ideas that fix your weak spots.
 * opts:
 *   ownerId     your Sleeper user id
 *   weakSpots   from findWeakSpots
 *   scoreOf     lineup score (projected points or value)
 *   valueOf     trade value on one scale (FantasyPros-scale value)
 *   minGain     smallest lineup gain worth suggesting (in scoreOf units)
 *   pickForGap  (valueGap) => { label, fpValue } or null, to top up a light package
 *   unit        label for scoreOf units ('pts/wk' or 'value')
 *   maxIdeas, perPartner, perGivePlayer (ideas that may send the same player of yours)
 */
function findTradeIdeas(analysis, opts = {}) {
  const {
    ownerId, weakSpots = [], scoreOf, valueOf, minGain = 1,
    pickForGap = null, unit = 'pts/wk', maxIdeas = 6, perPartner = 2, perGivePlayer = 2, candidatesPerPartner = 3,
  } = opts;
  const me = analysis.teams.find(t => t.ownerId === ownerId);
  if (!me || weakSpots.length === 0) return [];
  const slots = analysis.slots;
  const myBase = me.lineup.total;
  const myCost = new Map(
    me.players.map(p => [idOf(p), round1(myBase - lineupTotalAfter(me, { give: [p] }, slots, scoreOf))]),
  );

  const ideas = [];
  for (const spot of weakSpots) {
    for (const partner of analysis.teams) {
      if (partner.ownerId === ownerId) continue;
      const partnerWeak = findWeakSpots(analysis, partner.ownerId, { maxSpots: 4 });
      const partnerNeeds = new Set(partnerWeak.flatMap(w => (w.slot.includes('FLEX') ? [] : w.positions)));
      const rebuilding = REBUILD_LABELS.has(partner.winWindow);

      const targets = partner.players
        .filter(p => spot.positions.includes(p.position) && (Number(valueOf(p)) || 0) > 0)
        .map(p => ({ p, gain: round1(lineupTotalAfter(me, { get: [p] }, slots, scoreOf) - myBase) }))
        .filter(t => t.gain >= minGain)
        .sort((a, b) => b.gain - a.gain)
        .slice(0, candidatesPerPartner);

      for (const { p: target } of targets) {
        const targetValue = Number(valueOf(target)) || 0;
        // Don't offer the player who fills this same weak spot, or anyone who costs more than the target adds.
        const pool = me.players.filter(p => idOf(p) !== idOf(spot.player));
        let best = null;
        for (const give of givePackages(pool, targetValue, valueOf)) {
          const myNet = round1(lineupTotalAfter(me, { give, get: [target] }, slots, scoreOf) - myBase);
          if (myNet < minGain) continue;
          const theirNet = round1(lineupTotalAfter(partner, { give: [target], get: give }, slots, scoreOf) - partner.lineup.total);
          let giveValue = sumValue(give, valueOf);
          let pick = null;
          if (pickForGap && giveValue < targetValue * (1 - FAIR_BAND_PCT / 100)) {
            pick = pickForGap(targetValue - giveValue);
            if (pick) giveValue += Number(pick.fpValue) || 0;
          }
          const fair = fairness(giveValue, targetValue);
          const fillsTheirNeed = give.some(g => partnerNeeds.has(g.position));
          const youngGive = give.some(g => ageOf(g) !== null && ageOf(g) <= YOUNG_AGE + 1);
          const appeal = (theirNet >= 0 ? 0.3 : -Math.min(0.4, Math.abs(theirNet) / Math.max(1, partner.lineup.total) * 10))
            + (fillsTheirNeed ? 0.3 : 0)
            + (rebuilding && (youngGive || pick) ? 0.25 : 0)
            + (rebuilding && theirNet < 0 ? 0.2 : 0);
          const score = 1.5 * (myNet / Math.max(1, spot.leagueMedian || 1))
            + appeal
            - fair.deltaPercent / 100
            - (pick ? 0.05 : 0)
            - (give.length - 1) * 0.05;
          if (!best || score > best.score) {
            best = { give, pick, myNet, theirNet, fair, fillsTheirNeed, rebuilding, youngGive, score, partnerNeeds, valueOf };
          }
        }
        if (!best) continue;

        ideas.push({
          id: `${partner.rosterId}:${idOf(target)}:${best.give.map(idOf).join('+')}`,
          weakSpot: spot.key,
          partner: { ownerId: partner.ownerId, rosterId: partner.rosterId, username: partner.username, winWindow: partner.winWindow || null },
          get: [target],
          give: best.give,
          pick: best.pick,
          myLineupChange: best.myNet,
          partnerLineupChange: best.theirNet,
          unit,
          fairness: best.fair,
          partnerWeakSpots: partnerWeak.map(w => w.key),
          fillsPartnerNeed: best.fillsTheirNeed,
          rosterNote: rosterNote(partner, best.give.length, 1),
          reasons: ideaReasons({ spot, target, best, partner, unit, myCost }),
          score: Math.round(best.score * 1000) / 1000,
        });
      }
    }
  }

  // Best first; one idea per target player; at most `perPartner` ideas per manager and
  // `perGivePlayer` ideas that send the same player of yours, so the list has real options.
  ideas.sort((a, b) => b.score - a.score);
  const seenTargets = new Set();
  const perPartnerCount = {};
  const giveCount = {};
  const picked = [];
  for (const idea of ideas) {
    const tid = idOf(idea.get[0]);
    const pid = idea.partner.ownerId;
    const gids = idea.give.map(idOf);
    if (seenTargets.has(tid) || (perPartnerCount[pid] || 0) >= perPartner) continue;
    if (gids.some(g => (giveCount[g] || 0) >= perGivePlayer)) continue;
    seenTargets.add(tid);
    perPartnerCount[pid] = (perPartnerCount[pid] || 0) + 1;
    for (const g of gids) giveCount[g] = (giveCount[g] || 0) + 1;
    picked.push(idea);
    if (picked.length >= maxIdeas) break;
  }
  return picked;
}

function rosterNote(partner, theyGet, theySend) {
  const extra = theyGet - theySend;
  if (extra <= 0) return null;
  const name = partner.username || 'They';
  return `${name} gets ${extra} more player${extra > 1 ? 's' : ''} than they send, so they may need to drop someone.`;
}

function fmtChange(n, unit) {
  const sign = n > 0 ? '+' : '';
  return `${sign}${round1(n)} ${unit}`;
}

function possessive(name) {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}

function joinNames(players) {
  const names = players.map(p => p.name);
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function ideaReasons({ spot, target, best, partner, unit, myCost }) {
  const name = partner.username || 'This manager';
  const their = possessive(name);
  const reasons = [
    `Your ${spot.key} ranks ${spot.rank} of ${spot.teams} (${spot.score} vs league median ${spot.leagueMedian} ${unit}).`,
    `${target.name} changes your lineup by ${fmtChange(best.myNet, unit)} after what you give up.`,
  ];
  const costly = best.give.filter(g => (myCost.get(idOf(g)) || 0) > 0);
  if (costly.length === 0) reasons.push('Everyone you give is on your bench, so your lineup only gains.');
  if (best.theirNet > 0) reasons.push(`${their} lineup also improves (${fmtChange(best.theirNet, unit)}).`);
  else if (best.theirNet === 0) reasons.push(`${their} starting lineup stays the same.`);
  else reasons.push(`${their} lineup drops ${round1(Math.abs(best.theirNet))} ${unit}${best.rebuilding ? ', which matters less while they rebuild' : ''}.`);
  const fillers = best.give.filter(g => best.partnerNeeds && best.partnerNeeds.has(g.position));
  if (fillers.length > 0) reasons.push(`${joinNames(fillers)} ${fillers.length > 1 ? 'fill' : 'fills'} a weak spot on ${their} team.`);
  const targetAge = ageOf(target);
  const young = best.give.filter(g => ageOf(g) !== null && ageOf(g) <= YOUNG_AGE
    && targetAge !== null && targetAge >= ageOf(g) + 3
    && (Number(best.valueOf(g)) || 0) >= (Number(best.valueOf(target)) || 0) * 0.5);
  if (unit !== 'value' && young.length > 0) reasons.push(`${joinNames(young)} ${young.length > 1 ? 'are' : 'is'} young, so this trades future value for points now.`);
  if (best.rebuilding && (best.youngGive || best.pick)) reasons.push(`${name} is ${partner.winWindow}, so younger players and picks suit them.`);
  return reasons;
}

module.exports = {
  _internals: { joinNames, possessive, givePackages, fairness },
  SKILL_POSITIONS,
  SLOT_ELIGIBLE,
  starterSlots,
  projectedPoints,
  averageProjection,
  bestLineup,
  labelSlots,
  lineupTotalAfter,
  analyzeLeague,
  findWeakSpots,
  findStrengths,
  findTradeIdeas,
  givePackages,
  fairness,
  median,
};
