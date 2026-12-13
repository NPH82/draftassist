/**
 * Draft Assistant Score (DAS) Engine
 *
 * Produces a 0-100 numeric score for each player based on position-specific
 * weighted inputs. Weights are fixed per the spec.
 *
 * Score breakdown (all positions share a 40-pt universal bucket + 60-pt position-specific bucket)
 */

// ── Constants ─────────────────────────────────────────────────────────────────

const CURRENT_YEAR = new Date().getFullYear();

// NFL round -> capital score (out of 25)
const DRAFT_CAPITAL_BY_ROUND = { 1: 25, 2: 18, 3: 12, 4: 7, 5: 4, 6: 2, 7: 1 };

// Age thresholds for dynasty runway penalty
const AGE_THRESHOLDS = {
  QB: { peak: 27, cliff: 35, weight: 0.5 },
  WR: { peak: 23, cliff: 29, weight: 1.0 },
  RB: { peak: 23, cliff: 27, weight: 2.0 }, // most aggressive
  TE: { peak: 25, cliff: 30, weight: 0.7 },
};

// ── Shared helpers ────────────────────────────────────────────────────────────

function draftCapitalScore(round, pick) {
  const roundScore = DRAFT_CAPITAL_BY_ROUND[round] ?? 0;
  // Penalize later picks within the round (up to -3 pts for the last pick of a round)
  const pickPenalty = round ? Math.min(3, (pick % 32) / 32 * 3) : 0;
  return Math.max(0, roundScore - pickPenalty);
}

function injuryPenalty(collegeInjuries = [], nflInjuries = [], currentStatus = 'Active') {
  let penalty = 0;
  // College injuries: -1 per significant missed game block
  for (const inj of collegeInjuries) {
    if (inj.games > 4) penalty += 3;
    else if (inj.games > 1) penalty += 1.5;
    else penalty += 0.5;
  }
  // NFL injuries (historical)
  for (const inj of nflInjuries) {
    if (inj.games > 4) penalty += 4;
    else if (inj.games > 1) penalty += 2;
    else penalty += 1;
  }
  // Current status
  if (currentStatus === 'IR') penalty += 5;
  else if (currentStatus === 'Out') penalty += 3;
  else if (currentStatus === 'Doubtful') penalty += 2;
  else if (currentStatus === 'Questionable') penalty += 1;

  return Math.min(20, penalty); // cap at -20 pts
}

function athleticsScore(fortyTime, verticalJump, ras) {
  let score = 0;
  // 40 time: sub-4.4 = elite (10 pts), sub-4.5 = good (7), sub-4.6 = average (4)
  if (fortyTime) {
    if (fortyTime < 4.35) score += 10;
    else if (fortyTime < 4.45) score += 8;
    else if (fortyTime < 4.55) score += 6;
    else if (fortyTime < 4.65) score += 3;
    else score += 1;
  }
  // Vertical: 40+ = elite (5 pts), 35+ = good (3)
  if (verticalJump) {
    if (verticalJump >= 40) score += 5;
    else if (verticalJump >= 37) score += 3;
    else if (verticalJump >= 33) score += 1;
  }
  // RAS: 0-10 scale (up to 5 pts)
  if (ras != null) score += (ras / 10) * 5;

  return Math.min(15, score);
}

function ageRunwayScore(age, position) {
  const { peak, cliff, weight } = AGE_THRESHOLDS[position] || AGE_THRESHOLDS.WR;
  if (!age) return 5; // unknown age -- neutral
  if (age <= peak) return 10;
  // Linear decay from peak to cliff
  const decay = Math.max(0, (age - peak) / (cliff - peak));
  return Math.max(0, 10 - decay * 10 * weight);
}

// ── Position-specific score buckets (0-60) ────────────────────────────────────

function wrScore(player) {
  let score = 0;

  // Receiving quality (primary -- up to 30 pts)
  // Priority: college YPRR > college yards/rec (proxy) > NFL YPRR > draft capital fallback
  const yprr = player.collegeYprr || player.yprr;
  const ypr  = player.collegeYardsPerRec;

  if (yprr) {
    // YPRR scale: elite dynasty WRs run 2.5+ in college, good is 1.8+
    if (yprr >= 3.0) score += 30;
    else if (yprr >= 2.5) score += 25;
    else if (yprr >= 2.0) score += 19;
    else if (yprr >= 1.5) score += 13;
    else score += 7;
  } else if (ypr) {
    // College yards per reception proxy (elite ~16+, good ~13+, avg ~10+)
    if (ypr >= 16) score += 26;
    else if (ypr >= 14) score += 21;
    else if (ypr >= 12) score += 15;
    else if (ypr >= 10) score += 10;
    else score += 5;
  } else {
    // No production data -- draft capital is the best available signal
    const round = player.nflDraftRound || 7;
    if (round === 1) score += 18;
    else if (round === 2) score += 13;
    else if (round === 3) score += 8;
    else score += 4;
  }

  // Target competition / depth chart (up to 15 pts)
  const depth = player.depthChartPosition || 2;
  score += Math.max(0, 15 - (depth - 1) * 5);

  // Draft capital bonus -- Rd1 WRs have the highest floor (up to 15 pts)
  if (player.nflDraftRound === 1) score += 15;
  else if (player.nflDraftRound === 2) score += 10;
  else if (player.nflDraftRound === 3) score += 6;
  else score += 2;

  return Math.min(60, score);
}

function rbScore(player) {
  let score = 0;

  // Pass-catching role -- college single-season max receptions (up to 20 pts)
  const rec = player.collegeReceptions || 0;
  if (rec >= 30) score += 20;
  else if (rec >= 20) score += 15;
  else if (rec >= 10) score += 9;
  else if (rec > 0) score += 4;
  else {
    // No college reception data -- fall back to NFL target share (vets) or capital
    const ts = player.targetShare || 0;
    if (ts > 0) score += Math.min(15, ts * 100);
    else {
      const round = player.nflDraftRound || 7;
      if (round === 1) score += 12;
      else if (round === 2) score += 8;
      else if (round === 3) score += 4;
      else score += 2;
    }
  }

  // Rushing efficiency -- college yards per carry (up to 15 pts)
  const ypc = player.collegeRushYpc || 0;
  if (ypc >= 6.5) score += 15;
  else if (ypc >= 5.5) score += 11;
  else if (ypc >= 4.5) score += 7;
  else if (ypc > 0) score += 3;
  // 0 if no data -- draft capital in universal bucket carries the load

  // Age runway (up to 25 pts) -- RBs most penalized for age
  const age = player.age || 22;
  if (age <= 21) score += 25;
  else if (age <= 22) score += 21;
  else if (age <= 23) score += 16;
  else if (age <= 24) score += 11;
  else if (age <= 25) score += 6;
  else score += 0;

  return Math.min(60, score);
}

function qbScore(player) {
  let score = 0;
  // Draft capital (primary for QB -- up to 30 pts)
  const round = player.nflDraftRound || 7;
  if (round === 1) score += 30;
  else if (round === 2) score += 18;
  else if (round === 3) score += 10;
  else score += 3;

  // College competition level (up to 20 pts)
  const conf = player.conferenceStrength;
  if (conf === 'CFP' || conf === 'Power5') score += 20;
  else if (conf === 'MidMajor') score += 10;
  else score += 5;

  // Depth chart / starting role (up to 10 pts)
  const depth = player.depthChartPosition || 2;
  score += Math.max(0, 10 - (depth - 1) * 5);

  return Math.min(60, score);
}

function teScore(player) {
  let score = 0;

  // Pass-catcher classification (up to 20 pts)
  score += player.isPassCatcher ? 20 : 8;

  // College receiving quality (up to 10 pts)
  // Use college YPRR if available, else yards/rec proxy
  const yprr = player.collegeYprr;
  const ypr  = player.collegeYardsPerRec;
  if (yprr) {
    if (yprr >= 2.5) score += 10;
    else if (yprr >= 1.8) score += 7;
    else if (yprr >= 1.2) score += 4;
    else score += 2;
  } else if (ypr) {
    if (ypr >= 14) score += 10;
    else if (ypr >= 11) score += 7;
    else if (ypr >= 9)  score += 4;
    else score += 2;
  }
  // No data: 0 bonus (draft capital in universal + below covers it)

  // Draft capital (up to 20 pts)
  const round = player.nflDraftRound || 7;
  if (round === 1) score += 20;
  else if (round === 2) score += 14;
  else if (round === 3) score += 8;
  else score += 2;

  // Depth chart (up to 10 pts)
  const depth = player.depthChartPosition || 2;
  score += Math.max(0, 10 - (depth - 1) * 4);

  return Math.min(60, score);
}

// ── Main scoring function ─────────────────────────────────────────────────────

function calculateDAS(player) {
  const pos = player.position;

  // Universal bucket (40 pts max)
  const capital = draftCapitalScore(player.nflDraftRound, player.nflDraftPick);
  const injury = injuryPenalty(player.collegeInjuryHistory, player.nflInjuryHistory, player.currentInjuryStatus);
  const athletics = athleticsScore(
    player.athletics?.fortyTime,
    player.athletics?.verticalJump,
    player.athletics?.ras
  );
  const ageRunway = ageRunwayScore(player.age, pos);

  const universalRaw = capital + athletics + ageRunway - injury;
  const universalScore = Math.max(0, Math.min(40, universalRaw));

  // Position-specific bucket (60 pts max)
  let posScore = 0;
  if (pos === 'WR') posScore = wrScore(player);
  else if (pos === 'RB') posScore = rbScore(player);
  else if (pos === 'QB') posScore = qbScore(player);
  else if (pos === 'TE') posScore = teScore(player);

  const total = Math.round(universalScore + posScore);

  return {
    score: Math.min(100, total),
    breakdown: {
      draftCapital: Math.round(capital),
      injuryPenalty: Math.round(injury),
      athletics: Math.round(athletics),
      ageRunway: Math.round(ageRunway),
      positionSpecific: Math.round(posScore),
    },
  };
}

// ── Value gap detection ───────────────────────────────────────────────────────

const VALUE_GAP_THRESHOLD = 5; // rank positions difference

function detectValueGap(player) {
  const fpRank = player.fantasyProsRank;
  const marketRank = player.marketRank; // trade-chart order (FantasyPros chart, else DynastyProcess)
  if (!fpRank || !marketRank) return null;

  const diff = fpRank - marketRank; // positive = trade charts rank higher, negative = FP rankings rank higher
  if (Math.abs(diff) < VALUE_GAP_THRESHOLD) return null;

  return {
    isGap: true,
    favors: diff > 0 ? 'Trade charts' : 'FantasyPros',
    rankDiff: Math.abs(diff),
  };
}

// ── Personal rank scoring ─────────────────────────────────────────────────────

/**
 * Converts a manager's personal player rank to a 0–100 score so it can be
 * blended with dasScore on the same scale.
 * Rank 1 → 98, linear decay of 2 pts per rank position, rank 50+ → 0.
 * Returns null when personalRank is not set (signals "use DAS only").
 */
function calcPersonalRankScore(rank) {
  if (rank == null) return null;
  return Math.max(0, 100 - (rank - 1) * 2);
}

module.exports = { calculateDAS, detectValueGap, calcPersonalRankScore };
