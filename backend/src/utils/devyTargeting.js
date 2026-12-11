/**
 * Devy targeting helpers.
 *
 * Pure functions (no DB / network) used by the devy-pool route to:
 *  - match a Sleeper league to its commissioner devy ownership sheet
 *  - resolve sheet names (typos, nicknames, suffixes) to master-board players
 *  - compute the user's positional devy needs
 *  - rank available devy prospects by dynasty value weighted by need
 */

const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);

// Superflex devy roster balance the user wants to carry (devy prospects still in college).
const DEFAULT_DEVY_TARGETS = Object.freeze({ QB: 3, RB: 3, WR: 4, TE: 1 });
const DEFAULT_NEED_WEIGHT = 0.12;
const FUZZY_MATCH_MIN = 0.88;

function stripAccents(value) {
  return String(value || '').normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

/**
 * Canonical comparable name: lower case, accents/quotes/parenthetical nicknames,
 * punctuation and generational suffixes removed.
 * "Jayden \"Duke\" Scott" -> "jayden scott", "Eugene Hilton Jr." -> "eugene hilton",
 * "Ezavier (EJ) Crowell" -> "ezavier crowell".
 */
function canonicalDevyName(value) {
  const cleaned = stripAccents(value)
    .toLowerCase()
    .replace(/["“”][^"“”]*["“”]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/['’.]/g, '')
    .replace(/-/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ');
  return cleaned
    .split(/\s+/)
    .filter(Boolean)
    .filter((token) => !NAME_SUFFIXES.has(token))
    .join(' ');
}

/** All lookup keys for a board name, including the parenthetical first name ("AK (Akylin) Dear"). */
function boardNameKeys(value) {
  const keys = [canonicalDevyName(value)];
  const paren = String(value || '').match(/\(([^)]+)\)/);
  if (paren) {
    const tokens = canonicalDevyName(value).split(' ');
    const last = tokens[tokens.length - 1];
    keys.push(canonicalDevyName(`${paren[1]} ${last}`));
  }
  return [...new Set(keys.filter(Boolean))];
}

function leagueNameKey(value) {
  return stripAccents(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Finds the commissioner sheet for a Sleeper league by name. Exact (punctuation-
 * insensitive) match first, then containment either way ("Xtreme. Devy" vs "Xtreme Devy (1.13)").
 */
function findLeagueSheet(leagueName, sheets) {
  const key = leagueNameKey(leagueName);
  if (!key || !Array.isArray(sheets)) return null;
  const keyed = sheets.map((sheet) => ({ sheet, key: leagueNameKey(sheet.leagueName) }));
  const exact = keyed.find((row) => row.key === key);
  if (exact) return exact.sheet;
  const partial = keyed.find((row) => row.key && (row.key.includes(key) || key.includes(row.key)));
  return partial ? partial.sheet : null;
}

// Optimal string alignment distance: Levenshtein plus adjacent transpositions
// ("Jamie" vs "Jaime" counts as one edit).
function editDistance(a, b) {
  const s = String(a);
  const t = String(b);
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  const d = Array.from({ length: s.length + 1 }, (_, i) => [i, ...new Array(t.length).fill(0)]);
  for (let j = 0; j <= t.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= s.length; i += 1) {
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[s.length][t.length];
}

function similarity(a, b) {
  const maxLen = Math.max(String(a).length, String(b).length);
  if (!maxLen) return 0;
  return 1 - editDistance(a, b) / maxLen;
}

function buildBoardIndex(board) {
  const index = new Map();
  for (const player of (board || [])) {
    for (const key of boardNameKeys(player.name)) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(player);
    }
  }
  return index;
}

/**
 * Resolves a sheet/note name to a board player. Exact canonical match first; fuzzy
 * matching is limited to the same position so "Dante Moore" (QB) never resolves to
 * "Dakorien Moore" (WR).
 */
function resolveBoardPlayer(name, position, index) {
  const key = canonicalDevyName(name);
  if (!key || !index) return null;
  const exact = index.get(key);
  if (exact && exact.length) {
    const samePos = exact.find((p) => !position || p.position === position);
    return { player: samePos || exact[0], match: 'exact', score: 1 };
  }
  const pos = String(position || '').toUpperCase();
  if (!pos || pos.includes('IDP')) return null;
  let best = null;
  let bestScore = 0;
  for (const [candidateKey, players] of index.entries()) {
    const candidate = players.find((p) => p.position === pos);
    if (!candidate) continue;
    const score = similarity(key, candidateKey);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  if (best && bestScore >= FUZZY_MATCH_MIN) {
    return { player: best, match: 'fuzzy', score: Math.round(bestScore * 100) / 100 };
  }
  return null;
}

/**
 * Turns a league sheet into exclusion names and the user's own still-in-college holdings.
 * Players with a draftYear at or before graduationYear have left the devy pool.
 */
function summarizeLeagueSheet(sheet, index, { graduationYear } = {}) {
  const excludedNames = new Set();
  const mine = [];
  const unmatched = [];
  const resolved = [];
  if (!sheet || !Array.isArray(sheet.players)) {
    return { excludedNames, mine, unmatched, resolved };
  }
  for (const row of sheet.players) {
    const graduated = Number.isFinite(Number(row.draftYear))
      && Number.isFinite(Number(graduationYear))
      && Number(row.draftYear) <= Number(graduationYear);
    const hit = resolveBoardPlayer(row.name, row.position, index);
    excludedNames.add(canonicalDevyName(row.name));
    if (hit) excludedNames.add(canonicalDevyName(hit.player.name));
    if (hit) resolved.push({ sheetName: row.name, boardName: hit.player.name, match: hit.match, score: hit.score });
    else if (!graduated) unmatched.push(row.name);
    if (row.mine && !graduated) {
      mine.push({
        name: hit ? hit.player.name : row.name,
        position: hit ? hit.player.position : row.position,
        devyClass: hit ? hit.player.devyClass : null,
        masterRank: hit ? hit.player.masterRank : null,
        onBoard: !!hit,
      });
    }
  }
  return { excludedNames, mine, unmatched, resolved };
}

/**
 * Counts the user's devy prospects that are still valuable devy assets (class after
 * graduationYear, or unknown class when not graduated) and returns open slots per position.
 */
function computeDevyNeeds(myDevyRows, { targets = DEFAULT_DEVY_TARGETS, graduationYear } = {}) {
  const held = {};
  const seen = new Set();
  for (const row of (myDevyRows || [])) {
    const key = canonicalDevyName(row.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const cls = Number(row.devyClass);
    if (Number.isFinite(cls) && Number.isFinite(Number(graduationYear)) && cls <= Number(graduationYear)) continue;
    const pos = String(row.position || '').toUpperCase();
    if (!Object.prototype.hasOwnProperty.call(targets, pos)) continue;
    held[pos] = (held[pos] || 0) + 1;
  }
  const needs = {};
  for (const [pos, want] of Object.entries(targets)) {
    needs[pos] = Math.max(0, want - (held[pos] || 0));
  }
  return { held, needs, targets: { ...targets } };
}

/** Dynasty value on a 0-100 scale: master board first, then KTC devy value, then sheet rank. */
function devyBaseValue(row) {
  const master = Number(row?.masterBoardValue);
  if (Number.isFinite(master) && master > 0) return master;
  const ktc = Number(row?.devyKtcValue || 0);
  if (ktc > 0) return Math.min(100, ktc / 100);
  const sheetRank = Number(row?.sheetRank);
  if (Number.isFinite(sheetRank) && sheetRank > 0) return 90 * (0.985 ** (sheetRank - 1));
  return 0;
}

function rankDevyTargets(available, needs, { limit = 10, needWeight = DEFAULT_NEED_WEIGHT } = {}) {
  return (available || [])
    .map((row) => {
      const base = devyBaseValue(row);
      const need = Number(needs?.[row.position] || 0);
      const targetScore = Math.round(base * (1 + needWeight * need) * 10) / 10;
      const reasons = [];
      if (Number.isFinite(Number(row.masterBoardRank))) reasons.push(`Master board #${row.masterBoardRank}`);
      if (need > 0) reasons.push(`fills ${row.position} need (${need} open)`);
      if (row.devyClass) reasons.push(`${row.devyClass} class`);
      if (Array.isArray(row.masterBoardFlags) && row.masterBoardFlags.length) {
        reasons.push(`watch: ${row.masterBoardFlags.join(', ')}`);
      }
      return { ...row, baseValue: Math.round(base * 10) / 10, targetScore, needAtPosition: need, targetReasons: reasons };
    })
    .filter((row) => row.baseValue > 0)
    .sort((a, b) => b.targetScore - a.targetScore || b.baseValue - a.baseValue)
    .slice(0, limit);
}

/**
 * Index of every devy prospect known to be owned in a league, from any source
 * (commissioner sheet, Sleeper roster notes, draft picks, reports, snapshots).
 * Entries are { name, position? }. Used as a last guard so an owned player can
 * never be listed as available or recommended as a target.
 */
function buildOwnedDevyIndex(entries) {
  const exact = new Set();
  const byPosition = new Map(); // position -> [{ key, surname, single }]
  for (const entry of (entries || [])) {
    const rawName = typeof entry === 'string' ? entry : entry?.name;
    const key = canonicalDevyName(rawName);
    if (!key) continue;
    exact.add(key);
    const pos = String((typeof entry === 'string' ? '' : entry?.position) || '').toUpperCase().split('/')[0];
    if (!pos) continue;
    const tokens = key.split(' ');
    if (!byPosition.has(pos)) byPosition.set(pos, []);
    byPosition.get(pos).push({ key, surname: tokens[tokens.length - 1], single: tokens.length === 1 });
  }
  return { exact, byPosition };
}

/**
 * True when the player matches an owned entry: same canonical name (suffixes,
 * nicknames and punctuation ignored), a near-identical name at the same position
 * (typos such as "Nate Shepard"), or a surname-only note at the same position
 * ("Hawkins RB").
 */
function isOwnedDevyPlayer(player, ownedIndex) {
  if (!player || !ownedIndex) return false;
  const key = canonicalDevyName(player.name);
  if (!key) return false;
  if (ownedIndex.exact.has(key)) return true;
  const pos = String(player.position || '').toUpperCase();
  const candidates = ownedIndex.byPosition.get(pos) || [];
  const tokens = key.split(' ');
  const surname = tokens[tokens.length - 1];
  for (const owned of candidates) {
    if (owned.single && owned.surname === surname) return true;
    if (similarity(owned.key, key) >= FUZZY_MATCH_MIN) return true;
  }
  return false;
}

module.exports = {
  DEFAULT_DEVY_TARGETS,
  canonicalDevyName,
  boardNameKeys,
  leagueNameKey,
  findLeagueSheet,
  similarity,
  buildBoardIndex,
  resolveBoardPlayer,
  summarizeLeagueSheet,
  computeDevyNeeds,
  devyBaseValue,
  rankDevyTargets,
  buildOwnedDevyIndex,
  isOwnedDevyPlayer,
};
