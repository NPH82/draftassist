/**
 * Wording for the Trade Hub team check-up (weak spots and trade ideas).
 * Pure functions so the text is tested; the component only renders the strings.
 */

function fmt(n) {
  const v = Math.round((Number(n) || 0) * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** "+12.1 pts/wk", "-3 value", "no change". */
export function changeText(n, unit) {
  const v = Number(n) || 0;
  if (Math.abs(v) < 0.05) return 'no change';
  return `${v > 0 ? '+' : '-'}${fmt(Math.abs(v))} ${unit || ''}`.trim();
}

/** Ordinal rank: 1st, 2nd, 3rd, 11th, 12th, 21st. */
export function ordinal(n) {
  const v = Math.abs(Math.trunc(Number(n) || 0));
  const teen = v % 100;
  if (teen >= 11 && teen <= 13) return `${v}th`;
  return `${v}${{ 1: 'st', 2: 'nd', 3: 'rd' }[v % 10] || 'th'}`;
}

/** "TE: Sam Roush, 12th of 12 (6.5 vs median 16.5)". */
export function weakSpotLine(spot, unit) {
  if (!spot) return '';
  const who = spot.player?.name || 'empty';
  const unitText = unit ? ` ${unit}` : '';
  return `${spot.key}: ${who}, ${ordinal(spot.rank)} of ${spot.teams} (${fmt(spot.score)} vs median ${fmt(spot.leagueMedian)}${unitText})`;
}

/** "RB Kenneth Walker III (3rd)". */
export function strengthLine(s) {
  if (!s) return '';
  return `${s.key} ${s.player?.name || ''} (${ordinal(s.rank)})`.replace(/\s+/g, ' ');
}

/** Card headline: "Get Travis Kelce from AresSaints". */
export function ideaHeadline(idea) {
  const get = (idea?.getAssets || []).map(a => stripPos(a.label)).join(' + ') || 'a player';
  const who = idea?.partner?.username || 'another manager';
  return `Get ${get} from ${who}`;
}

function stripPos(label = '') {
  return String(label).replace(/ \([A-Z]+\)$/, '');
}

/** Value balance badge: { text, tone } with tone 'fair' | 'over' | 'under'. */
export function balanceBadge(fairness) {
  if (!fairness) return null;
  if (fairness.isFair) return { text: 'Fair value', tone: 'fair' };
  const over = Number(fairness.givingValue) > Number(fairness.receivingValue);
  return over
    ? { text: `You pay ~${fairness.deltaPercent}% more`, tone: 'over' }
    : { text: `~${fairness.deltaPercent}% in your favor`, tone: 'under' };
}

/** "Your lineup +12.1 pts/wk · Their lineup -8.7 pts/wk". */
export function lineupChangeLine(idea) {
  if (!idea) return '';
  return `Your lineup ${changeText(idea.myLineupChange, idea.unit)} · Their lineup ${changeText(idea.partnerLineupChange, idea.unit)}`;
}

/** Message to show for an AI write-up that didn't come back as ok. */
export function aiStatusMessage(ai, aiAvailable) {
  if (!ai) return aiAvailable ? '' : 'AI write-ups are off until an Anthropic API key is added on the server.';
  if (ai.status === 'ok') return '';
  return ai.message || 'The AI write-up is not available right now.';
}

/** Line under the title saying how lineups were scored. */
export function scoringNote(report) {
  if (!report) return '';
  const parts = [report.scoreLabel];
  if (report.valueSettings) parts.push(`values for ${report.valueSettings}`);
  if (report.rosterSource === 'saved') parts.push('rosters from your last sync');
  if (report.ignoredSlots?.length) parts.push(`${report.ignoredSlots.join(', ')} not checked`);
  return parts.filter(Boolean).join(' · ');
}
