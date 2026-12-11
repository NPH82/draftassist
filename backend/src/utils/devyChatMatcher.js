/**
 * Devy chat pick matcher.
 *
 * Pure function (no DB / network) behind the "Paste draft chat" box: managers
 * often announce devy picks in league chat ("Caleb Hawkins RB OkSt", "Hawkins RB")
 * before the commissioner sheet is updated. Given pasted chat text and the
 * league's currently available devy players, it returns which players each line
 * appears to name, with a confidence level. It never hides anyone itself: the
 * user confirms each match with one tap.
 *
 * Confidence levels, strongest first:
 *  - "exact":   the player's full name (nickname, suffix and punctuation ignored)
 *  - "close":   a same-length run of words that is a near spelling of the full name
 *  - "surname": the surname plus the player's position in the same line ("Hawkins RB")
 */

const { canonicalDevyName, boardNameKeys, similarity } = require('./devyTargeting');

const CLOSE_MATCH_MIN = 0.88;
const MAX_LINES = 200;
const MAX_LINE_LENGTH = 300;
const MIN_SURNAME_LENGTH = 3;
const POSITION_TOKENS = new Set(['qb', 'rb', 'wr', 'te', 'edge', 'de', 'dt', 'dl', 'lb', 'cb', 'db']);
const CONFIDENCE_RANK = { exact: 3, close: 2, surname: 1 };

function containsRun(tokens, run) {
  if (!run.length || run.length > tokens.length) return false;
  for (let start = 0; start + run.length <= tokens.length; start += 1) {
    let same = true;
    for (let i = 0; i < run.length; i += 1) {
      if (tokens[start + i] !== run[i]) { same = false; break; }
    }
    if (same) return true;
  }
  return false;
}

function hasCloseRun(tokens, run) {
  if (run.length < 2 || run.length > tokens.length) return false;
  const target = run.join(' ');
  for (let start = 0; start + run.length <= tokens.length; start += 1) {
    const window = tokens.slice(start, start + run.length);
    // The surname must at least start with the same letter, so "John Smith"
    // never reads as a near spelling of "Joan Smyth" by first-name luck alone.
    if (window[window.length - 1][0] !== run[run.length - 1][0]) continue;
    if (similarity(window.join(' '), target) >= CLOSE_MATCH_MIN) return true;
  }
  return false;
}

function primaryPosition(position) {
  return String(position || '').toLowerCase().split('/')[0].trim();
}

function prepareCandidates(players) {
  const prepared = [];
  for (const player of (players || [])) {
    const name = String(player?.name || '').trim();
    if (!name) continue;
    const keys = boardNameKeys(name).map((key) => key.split(' ')).filter((run) => run.length);
    if (!keys.length) continue;
    const surname = keys[0][keys[0].length - 1];
    prepared.push({
      name,
      position: player.position || null,
      sleeperId: player.sleeperId || null,
      pos: primaryPosition(player.position),
      keys,
      surname,
    });
  }
  return prepared;
}

function bestConfidence(candidate, tokens, linePositions) {
  if (candidate.keys.some((run) => containsRun(tokens, run))) return 'exact';
  if (candidate.keys.some((run) => hasCloseRun(tokens, run))) return 'close';
  if (
    candidate.surname.length >= MIN_SURNAME_LENGTH
    && candidate.pos
    && linePositions.has(candidate.pos)
    && tokens.includes(candidate.surname)
  ) {
    return 'surname';
  }
  return null;
}

/**
 * @param {string} text pasted chat (one message per line)
 * @param {Array<{name: string, position?: string, sleeperId?: string}>} players available devy players
 * @returns {{ lines: Array, matchedCount: number, unmatchedLines: string[] }}
 */
function matchChatPicks(text, players) {
  const candidates = prepareCandidates(players);
  const rawLines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim().slice(0, MAX_LINE_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_LINES);

  const lines = [];
  const unmatchedLines = [];
  const matchedNames = new Set();

  for (const line of rawLines) {
    const matches = matchLine(line, candidates);
    if (!matches.length) {
      unmatchedLines.push(line);
      continue;
    }
    lines.push({ line, matches });
    for (const m of matches) matchedNames.add(m.name);
  }

  return { lines, matchedCount: matchedNames.size, unmatchedLines };
}

/**
 * Same matching for chat messages read from Sleeper: one entry per message that
 * names an available player, with who posted it and when. Never hides anyone.
 * @param {Array<{messageId, authorId, authorName, text, createdMs}>} messages
 */
function detectChatPicks(messages, players) {
  const candidates = prepareCandidates(players);
  const picks = [];
  for (const message of (messages || [])) {
    const line = String(message?.text || '').trim().slice(0, MAX_LINE_LENGTH);
    if (!line) continue;
    const matches = matchLine(line, candidates);
    if (!matches.length) continue;
    picks.push({
      messageId: message.messageId || null,
      authorId: message.authorId || null,
      authorName: message.authorName || null,
      createdMs: message.createdMs || 0,
      line,
      matches,
    });
  }
  return picks;
}

function matchLine(line, candidates) {
  const tokens = canonicalDevyName(line).split(' ').filter(Boolean);
  const linePositions = new Set(tokens.filter((token) => POSITION_TOKENS.has(token)));

  let matches = [];
  for (const candidate of candidates) {
    const confidence = bestConfidence(candidate, tokens, linePositions);
    if (!confidence) continue;
    matches.push({
      name: candidate.name,
      position: candidate.position,
      sleeperId: candidate.sleeperId,
      confidence,
      surname: candidate.surname,
    });
  }

  // A full-name hit covers weaker hits on the same surname in that line
  // ("Caleb Hawkins RB" should not also offer another RB named Hawkins).
  const exactSurnames = new Set(matches.filter((m) => m.confidence === 'exact').map((m) => m.surname));
  matches = matches
    .filter((m) => m.confidence === 'exact' || !exactSurnames.has(m.surname))
    .sort((a, b) => CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence] || a.name.localeCompare(b.name));

  // Two or more weaker matches sharing a surname means the line is ambiguous.
  const surnameCounts = new Map();
  for (const m of matches) surnameCounts.set(m.surname, (surnameCounts.get(m.surname) || 0) + 1);
  return matches.map(({ surname, ...rest }) => ({
    ...rest,
    ambiguous: rest.confidence !== 'exact' && surnameCounts.get(surname) > 1,
  }));
}

module.exports = {
  matchChatPicks,
  detectChatPicks,
};
