/**
 * Prompt and response handling for the optional AI write-up of a team report.
 * The model only explains trade ideas the rule-based finder already built; it is told
 * not to add players, values or trades, and its answer is kept only for idea ids
 * that exist in the report.
 */

const ADVISOR_SYSTEM = [
  'You are a dynasty fantasy football trade advisor writing for one manager about one of their leagues.',
  'You get a JSON report built by their app: league settings, their weak starting slots, their strongest slots, and trade ideas.',
  'Write only from the report. Do not add players, trades, injuries, news or values that are not in it.',
  'When sites disagree on a player value (siteNotes), say so in plain words.',
  'Be direct and practical. Plain sentences, no headings, no emoji.',
].join(' ');

const ADVISOR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['teamSummary', 'ideas'],
  properties: {
    teamSummary: {
      type: 'string',
      description: 'Two or three sentences: where the team is weakest, where it is strong, and what kind of trade helps most.',
    },
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'writeup', 'pitch'],
        properties: {
          id: { type: 'string', description: 'The id of an idea from the report, unchanged.' },
          writeup: { type: 'string', description: 'Two or three sentences on why this trade helps, what it costs, and why the other manager might say yes.' },
          pitch: { type: 'string', description: 'One short, friendly sentence the manager could send the other manager with the offer.' },
        },
      },
    },
  },
};

function playerLine(p) {
  if (!p) return null;
  const bits = [p.name, p.position];
  if (p.team) bits.push(p.team);
  if (p.age) bits.push(`age ${p.age}`);
  return bits.join(', ');
}

function assetSummary(asset) {
  if (!asset) return null;
  return {
    label: asset.label,
    value: asset.fpValue,
    siteValues: asset.siteValues || {},
    siteNote: asset.comparison?.flagged ? asset.comparison.note : null,
  };
}

/** Compact JSON the model reads (keeps tokens down and leaves out ids it doesn't need). */
function reportForPrompt(report = {}) {
  return {
    league: report.leagueName,
    settings: report.valueSettings,
    mode: report.mode,
    scoredBy: report.scoreLabel,
    weakSpots: (report.weakSpots || []).map(w => ({
      slot: w.key,
      starter: playerLine(w.player),
      score: w.score,
      leagueMedian: w.leagueMedian,
      rank: `${w.rank} of ${w.teams}`,
    })),
    strengths: (report.strengths || []).slice(0, 4).map(s => ({
      slot: s.key,
      starter: playerLine(s.player),
      rank: s.rank,
    })),
    ideas: (report.ideas || []).map(i => ({
      id: i.id,
      fixes: i.weakSpot,
      withManager: i.partner?.username,
      theirWinWindow: i.partner?.winWindow || null,
      theirWeakSpots: i.partnerWeakSpots || [],
      youGet: (i.getAssets || []).map(assetSummary),
      youGive: (i.giveAssets || []).map(assetSummary),
      yourLineupChange: `${i.myLineupChange} ${i.unit}`,
      theirLineupChange: `${i.partnerLineupChange} ${i.unit}`,
      valueBalance: i.fairness,
      rosterNote: i.rosterNote || null,
      siteNotes: i.valueNotes || [],
    })),
  };
}

function buildAdvisorMessages(report) {
  const data = JSON.stringify(reportForPrompt(report));
  return {
    system: ADVISOR_SYSTEM,
    messages: [{
      role: 'user',
      content: `Here is the report for my team in ${report.leagueName || 'this league'}.\n\n${data}\n\nWrite the team summary and a write-up and pitch for every idea, keeping each idea's id.`,
    }],
  };
}

/**
 * Parse and check the model's JSON. Keeps ideas whose id is in `ideaIds`, once each.
 * Returns { teamSummary, ideas: { [id]: { writeup, pitch } } } or null when unusable.
 */
function parseAdvisorResponse(text, ideaIds = []) {
  let data;
  try {
    data = JSON.parse(String(text || ''));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || typeof data.teamSummary !== 'string') return null;
  const allowed = new Set(ideaIds.map(String));
  const ideas = {};
  for (const item of Array.isArray(data.ideas) ? data.ideas : []) {
    const id = String(item?.id ?? '');
    if (!allowed.has(id) || ideas[id]) continue;
    if (typeof item.writeup !== 'string' || !item.writeup.trim()) continue;
    ideas[id] = { writeup: item.writeup.trim(), pitch: typeof item.pitch === 'string' ? item.pitch.trim() : '' };
  }
  return { teamSummary: data.teamSummary.trim(), ideas };
}

module.exports = {
  ADVISOR_SYSTEM,
  ADVISOR_SCHEMA,
  reportForPrompt,
  buildAdvisorMessages,
  parseAdvisorResponse,
};
