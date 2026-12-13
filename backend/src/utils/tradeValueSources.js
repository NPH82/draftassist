/**
 * Trade value sources -- pure parsing, matching and valuation helpers.
 *
 * Sources:
 *   - FantasyPros Dynasty Trade Value Chart (monthly article). Player tables are
 *     Datawrapper embeds (Name, Age, Team, Trade Value, SF Value | TEP Value, Value Change);
 *     rookie pick tables are plain HTML tables (Pick, 1QB, SF).
 *   - DynastyProcess values.csv (open data, GPL-3.0, updated weekly).
 *   KeepTradeCut is not fetched or stored: its terms forbid automated collection, so the app only
 *   links to the KTC trade calculator for the user to check a trade there.
 *
 * Network access and persistence live in services/tradeValueService.js so that
 * everything in this file can be unit tested with fixtures.
 */

const cheerio = require('cheerio');

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

const FP_HOST = 'www.fantasypros.com';
const FP_INDEX_URL = 'https://www.fantasypros.com/content/nfl/dynasty-nfl/nfl-trade-value-chart/';
const CHART_SLUG_RE = /dynasty-trade-value-chart-([a-z]+)-(\d{4})-update/i;
const DATAWRAPPER_RE = /datawrapper\.dwcdn\.net\/([A-Za-z0-9]{4,10})\/(\d{1,3})\b/g;

const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);
const TEAM_ALIASES = { JAC: 'JAX', WSH: 'WAS', LVR: 'LV', OAK: 'LV', LA: 'LAR', STL: 'LAR', SD: 'LAC', KCC: 'KC', GBP: 'GB', NOS: 'NO', NEP: 'NE', SFO: 'SF', TBB: 'TB' };
const POSITION_WORDS = { QB: 'QB', QBS: 'QB', RB: 'RB', RBS: 'RB', WR: 'WR', WRS: 'WR', TE: 'TE', TES: 'TE' };
const SPREAD_FLAG_POINTS = 15;

// ── Generic helpers ───────────────────────────────────────────────────────────

function cleanCell(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/&nbsp;| /g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[−–—]/g, '-')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function toNumber(value) {
  const text = cleanCell(value).replace(/,/g, '');
  if (!/^[+-]?\d+(\.\d+)?$/.test(text)) return null;
  return Number(text);
}

function countOutsideQuotes(line, ch) {
  let inQuotes = false;
  let count = 0;
  for (const c of line) {
    if (c === '"') inQuotes = !inQuotes;
    else if (c === ch && !inQuotes) count += 1;
  }
  return count;
}

function detectDelimiter(headerLine) {
  const options = ['\t', ',', ';'];
  let best = ',';
  let bestCount = 0;
  for (const ch of options) {
    const n = countOutsideQuotes(headerLine, ch);
    if (n > bestCount) { best = ch; bestCount = n; }
  }
  return best;
}

/**
 * Parse CSV / TSV / semicolon-separated text with quoted fields.
 * Returns an array of rows (arrays of strings). Blank lines are dropped.
 */
function parseDelimited(text) {
  const source = String(text || '').replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/).find(l => l.trim()) || '';
  const delimiter = detectDelimiter(firstLine);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    if (inQuotes) {
      if (c === '"' && source[i + 1] === '"') { field += '"'; i += 1; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === delimiter) {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some(v => v.trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  row.push(field);
  if (row.some(v => v.trim() !== '')) rows.push(row);
  return rows;
}

function normalizePlayerName(name) {
  const tokens = String(name || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  while (tokens.length > 2 && NAME_SUFFIXES.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(' ');
}

function normalizeTeam(team) {
  const t = cleanCell(team).toUpperCase();
  return TEAM_ALIASES[t] || t;
}

// ── FantasyPros: finding the latest monthly article ──────────────────────────

function parseChartSlug(url) {
  const match = String(url || '').match(CHART_SLUG_RE);
  if (!match) return null;
  const monthIndex = MONTHS.indexOf(match[1].toLowerCase());
  if (monthIndex < 0) return null;
  const year = Number(match[2]);
  const month = monthIndex + 1;
  return { month, year, label: `${MONTHS[monthIndex][0].toUpperCase()}${MONTHS[monthIndex].slice(1)} ${year}` };
}

function canonicalChartUrl(rawUrl, base = FP_INDEX_URL) {
  let parsed;
  try { parsed = new URL(String(rawUrl || ''), base); } catch { return null; }
  if (parsed.protocol !== 'https:' || parsed.hostname !== FP_HOST) return null;
  let path = parsed.pathname.replace(/\/amp\/?$/, '/');
  if (!path.endsWith('/')) path += '/';
  if (!parseChartSlug(path)) return null;
  return `https://${FP_HOST}${path}`;
}

function extractChartLinks(html, base = FP_INDEX_URL) {
  const $ = cheerio.load(String(html || ''));
  const seen = new Set();
  const links = [];
  $('a[href]').each((_, el) => {
    const url = canonicalChartUrl($(el).attr('href'), base);
    if (url && !seen.has(url)) { seen.add(url); links.push(url); }
  });
  return links;
}

function pickLatestChart(links = []) {
  let best = null;
  let bestKey = -1;
  for (const url of links) {
    const info = parseChartSlug(url);
    if (!info) continue;
    const key = info.year * 12 + info.month;
    if (key > bestKey) { bestKey = key; best = { url, ...info }; }
  }
  return best;
}

/**
 * Fallback guesses when the index page can't be read. FantasyPros' folder month is
 * not consistent (e.g. /2026/6/, /2026/03/ for an April chart), so try the slug month
 * and the month before it, with and without zero padding, for this month then last month.
 */
function candidateChartUrls(now = new Date()) {
  const urls = [];
  const push = (u) => { if (!urls.includes(u)) urls.push(u); };
  for (let back = 0; back < 2; back += 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const slug = `fantasy-football-rankings-dynasty-trade-value-chart-${MONTHS[month - 1]}-${year}-update/`;
    const prev = new Date(Date.UTC(year, month - 2, 1));
    const folders = [
      [year, month],
      [prev.getUTCFullYear(), prev.getUTCMonth() + 1],
    ];
    for (const [fy, fm] of folders) {
      push(`https://${FP_HOST}/${fy}/${String(fm).padStart(2, '0')}/${slug}`);
      push(`https://${FP_HOST}/${fy}/${fm}/${slug}`);
    }
  }
  return urls;
}

function chartIsStale(snapshot, now = new Date()) {
  if (!snapshot || !snapshot.year || !snapshot.month) return true;
  const nowKey = now.getUTCFullYear() * 12 + now.getUTCMonth() + 1;
  const chartKey = snapshot.year * 12 + snapshot.month;
  if (chartKey >= nowKey) return false;
  // A new chart usually posts in the first days of the month: allow a week's grace.
  return !(chartKey === nowKey - 1 && now.getUTCDate() <= 7);
}

// ── FantasyPros: article contents ────────────────────────────────────────────

function extractDatawrapperCharts(html) {
  const seen = new Set();
  const charts = [];
  const text = String(html || '');
  let match;
  DATAWRAPPER_RE.lastIndex = 0;
  while ((match = DATAWRAPPER_RE.exec(text)) !== null) {
    const id = match[1];
    if (seen.has(id)) continue;
    seen.add(id);
    charts.push({ id, version: Number(match[2]), datasetUrl: `https://datawrapper.dwcdn.net/${id}/${match[2]}/dataset.csv` });
  }
  return charts;
}

function findHeader(headers, pattern, exclude) {
  return headers.findIndex(h => pattern.test(h) && !(exclude && exclude.test(h)));
}

function positionFromAllOther(name) {
  const m = cleanCell(name).match(/^all other\s+([a-z]+)/i);
  return m ? (POSITION_WORDS[m[1].toUpperCase()] || null) : null;
}

/**
 * Parse one FantasyPros position table (Datawrapper dataset text).
 * Returns { position, players: [...], allOther } or null when the table isn't a player table.
 */
function parseFpPositionTable(text, hintPosition = null) {
  const rows = parseDelimited(text);
  if (rows.length < 2) return null;
  const headers = rows[0].map(h => cleanCell(h).toLowerCase());
  const iName = findHeader(headers, /^(name|player)$/);
  const iValue = findHeader(headers, /value/, /(sf|superflex|2qb|tep|premium|change)/);
  if (iName < 0 || iValue < 0) return null;
  const iTeam = findHeader(headers, /^team$/);
  const iAge = findHeader(headers, /^age$/);
  const iSf = findHeader(headers, /(sf|superflex|2qb)/, /change/);
  const iTep = findHeader(headers, /(tep|premium)/, /change/);
  const iRank = findHeader(headers, /^(rank|#)$/);

  let position = hintPosition;
  let allOther = null;
  const players = [];

  rows.slice(1).forEach((row) => {
    const name = cleanCell(row[iName]);
    if (!name) return;
    const value = toNumber(row[iValue]);
    const sfValue = iSf >= 0 ? toNumber(row[iSf]) : null;
    const tepValue = iTep >= 0 ? toNumber(row[iTep]) : null;
    const allOtherPos = positionFromAllOther(name);
    if (allOtherPos) {
      position = allOtherPos;
      allOther = { value, sfValue, tepValue };
      return;
    }
    if (value === null) return;
    players.push({
      name,
      team: iTeam >= 0 ? normalizeTeam(row[iTeam]) : null,
      age: iAge >= 0 ? toNumber(row[iAge]) : null,
      value,
      sfValue,
      tepValue,
      rank: (iRank >= 0 ? toNumber(row[iRank]) : null) || players.length + 1,
    });
  });

  if (!position && iTep >= 0) position = 'TE';
  if (!position && iSf >= 0) position = 'QB';
  if (!position || players.length === 0) return null;
  return { position, players: players.map(p => ({ ...p, position })), allOther };
}

function findYearNear($, el) {
  let node = $(el);
  for (let depth = 0; depth < 4 && node.length; depth += 1) {
    const caption = depth === 0 ? cleanCell(node.find('caption').text()) : '';
    const capYear = caption.match(/\b(20\d{2})\b/);
    if (capYear) return Number(capYear[1]);
    const prev = node.prevAll('h1,h2,h3,h4,h5,h6,p').slice(0, 3);
    for (let i = 0; i < prev.length; i += 1) {
      const m = cleanCell($(prev[i]).text()).match(/\b(20\d{2})\b/);
      if (m) return Number(m[1]);
    }
    node = node.parent();
  }
  return null;
}

/**
 * Parse the rookie pick tables (Pick | 1QB | SF) from the article HTML.
 * Returns [{ year, picks: [{ label, value1qb, valueSf }] }] in page order.
 */
function parseFpPickTables(html) {
  const $ = cheerio.load(String(html || ''));
  const tables = [];
  $('table').each((_, table) => {
    const rows = $(table).find('tr').toArray();
    if (rows.length < 2) return;
    const headers = $(rows[0]).find('th,td').toArray().map(c => cleanCell($(c).text()).toLowerCase());
    const iPick = findHeader(headers, /^pick/);
    const i1qb = findHeader(headers, /^1\s*qb$/);
    const iSf = findHeader(headers, /^(sf|superflex|2qb)$/);
    if (iPick < 0 || (i1qb < 0 && iSf < 0)) return;
    const picks = [];
    rows.slice(1).forEach((tr) => {
      const cells = $(tr).find('th,td').toArray().map(c => cleanCell($(c).text()));
      const label = cells[iPick];
      if (!label || !parsePickLabel(label)) return;
      const value1qb = i1qb >= 0 ? toNumber(cells[i1qb]) : null;
      const valueSf = iSf >= 0 ? toNumber(cells[iSf]) : null;
      if (value1qb === null && valueSf === null) return;
      picks.push({ label, value1qb, valueSf });
    });
    if (picks.length > 0) tables.push({ year: findYearNear($, table), picks });
  });
  return tables;
}

// ── Pick labels and lookup ───────────────────────────────────────────────────

function parsePickLabel(label) {
  const text = cleanCell(label).replace(/^(\d{4})\s+/, '').replace(/^pick\s+/i, '');
  let m = text.match(/^(\d)\.(\d{1,2})\s*-\s*(\d)\.(\d{1,2})$/);
  if (m) return { type: 'range', fromRound: +m[1], fromSlot: +m[2], toRound: +m[3], toSlot: +m[4] };
  m = text.match(/^(\d)\.(\d{1,2})$/);
  if (m) return { type: 'slot', round: +m[1], slot: +m[2] };
  m = text.match(/^(early|mid|middle|late)\s+(\d)(st|nd|rd|th)\b/i);
  if (m) return { type: 'tier', round: +m[2], tier: m[1].toLowerCase().startsWith('mid') ? 'mid' : m[1].toLowerCase() };
  m = text.match(/^round\s*(\d)\s*\+$/i) || text.match(/^(\d)(st|nd|rd|th)\s*(round)?\s*\+$/i);
  if (m) return { type: 'roundPlus', round: +m[1] };
  m = text.match(/^(\d)(st|nd|rd|th)(\s+round)?$/i) || text.match(/^round\s*(\d)$/i);
  if (m) return { type: 'round', round: +m[1] };
  if (/^all others?$/i.test(text)) return { type: 'rest' };
  return null;
}

function scaleSlotToTwelve(slot, teams = 12) {
  const t = Math.max(1, Number(teams) || 12);
  return Math.min(12, Math.max(1, Math.round(((slot - 0.5) / t) * 12 + 0.5)));
}

function tierForSlot(slot, teams = 12) {
  const t = Math.max(1, Number(teams) || 12);
  if (slot <= t / 3) return 'early';
  if (slot > (2 * t) / 3) return 'late';
  return 'mid';
}

function overallToRoundSlot(overall, teams = 12) {
  const t = Math.max(1, Number(teams) || 12);
  return { round: Math.ceil(overall / t), slot: ((overall - 1) % t) + 1 };
}

// Representative 12-team slot for a tier when only the tier is known.
const TIER_SLOT = { early: 2, mid: 6, late: 11 };

function pickEntryValue(entry, format) {
  if (format === 'sf') return entry.valueSf ?? entry.value1qb;
  return entry.value1qb ?? entry.valueSf;
}

/**
 * Value of a pick (round/slot in a league of `teams`) from a parsed pick table.
 * Slots are scaled to a 12-team board because the charts are published for 12 teams.
 */
function lookupPickValue(picks = [], { round, slot = null, teams = 12, tier = null }, format = '1qb') {
  const parsed = picks.map(p => ({ entry: p, d: parsePickLabel(p.label) })).filter(x => x.d);
  const wantTier = tier || (slot ? tierForSlot(slot, teams) : 'mid');
  const s12 = slot ? scaleSlotToTwelve(slot, teams) : TIER_SLOT[wantTier];
  const val = x => pickEntryValue(x.entry, format);

  const exact = parsed.find(x => x.d.type === 'slot' && x.d.round === round && x.d.slot === s12);
  if (exact) return val(exact);
  const key = round * 100 + s12;
  const range = parsed.find(x => x.d.type === 'range'
    && key >= x.d.fromRound * 100 + x.d.fromSlot && key <= x.d.toRound * 100 + x.d.toSlot);
  if (range) return val(range);

  const tiers = parsed.filter(x => x.d.type === 'tier' && x.d.round === round);
  if (tiers.length > 0) {
    const hit = tiers.find(x => x.d.tier === wantTier);
    if (hit) return val(hit);
    const early = tiers.find(x => x.d.tier === 'early');
    const late = tiers.find(x => x.d.tier === 'late');
    if (wantTier === 'mid' && early && late) return Math.round(((val(early) + val(late)) / 2) * 10) / 10;
    return val(wantTier === 'early' ? (early || tiers[0]) : (late || tiers[tiers.length - 1]));
  }

  const whole = parsed.find(x => x.d.type === 'round' && x.d.round === round);
  if (whole) return val(whole);
  const plus = parsed.filter(x => x.d.type === 'roundPlus' && round >= x.d.round)
    .sort((a, b) => b.d.round - a.d.round)[0];
  if (plus) return val(plus);
  const rest = parsed.find(x => x.d.type === 'rest');
  return rest ? val(rest) : null;
}

// ── DynastyProcess ───────────────────────────────────────────────────────────

/**
 * Parse DynastyProcess files/values.csv.
 * Columns: player,pos,team,age,draft_year,ecr_1qb,ecr_2qb,ecr_pos,value_1qb,value_2qb,scrape_date,fp_id
 * Rookie picks are rows with pos "PICK" (e.g. "2027 Pick 1.01", "2027 Early 1st").
 */
function parseDynastyProcessCsv(text) {
  const rows = parseDelimited(text);
  if (rows.length < 2) throw new Error('DynastyProcess values file is empty');
  const headers = rows[0].map(h => cleanCell(h).toLowerCase());
  const col = name => headers.indexOf(name);
  const iName = col('player');
  const iPos = col('pos');
  const i1 = col('value_1qb');
  const i2 = col('value_2qb');
  if (iName < 0 || iPos < 0 || i1 < 0 || i2 < 0) {
    throw new Error('DynastyProcess values file is missing expected columns');
  }
  const iTeam = col('team');
  const iAge = col('age');
  const iDate = col('scrape_date');
  const iFp = col('fp_id');

  const players = [];
  const picks = [];
  let scrapeDate = null;
  for (const row of rows.slice(1)) {
    const name = cleanCell(row[iName]);
    const pos = cleanCell(row[iPos]).toUpperCase();
    const value1qb = toNumber(row[i1]);
    const value2qb = toNumber(row[i2]);
    if (!name || (value1qb === null && value2qb === null)) continue;
    if (iDate >= 0 && !scrapeDate) scrapeDate = cleanCell(row[iDate]) || null;
    if (pos === 'PICK') {
      const year = Number((name.match(/^(20\d{2})/) || [])[1]) || null;
      const label = name.replace(/^20\d{2}\s+/, '').replace(/^pick\s+/i, '');
      if (parsePickLabel(label)) picks.push({ year, label, value1qb, valueSf: value2qb });
      continue;
    }
    if (!['QB', 'RB', 'WR', 'TE'].includes(pos)) continue;
    players.push({
      name,
      position: pos,
      team: iTeam >= 0 ? normalizeTeam(row[iTeam]) : null,
      age: iAge >= 0 ? toNumber(row[iAge]) : null,
      value1qb,
      value2qb,
      fpId: iFp >= 0 ? cleanCell(row[iFp]) || null : null,
    });
  }
  if (players.length === 0) throw new Error('DynastyProcess values file had no player rows');
  return { scrapeDate, players, picks };
}

/**
 * Parse DynastyProcess db_playerids.csv into [{ name, position, sleeperId }] for skill players.
 * Used only to tell apart app records that share a name but carry different Sleeper IDs.
 */
function parseDynastyProcessIds(text) {
  const rows = parseDelimited(text);
  if (rows.length < 2) throw new Error('DynastyProcess player ID file is empty');
  const headers = rows[0].map(h => cleanCell(h).toLowerCase());
  const iName = headers.indexOf('name');
  const iPos = headers.indexOf('position');
  const iSleeper = headers.indexOf('sleeper_id');
  if (iName < 0 || iPos < 0 || iSleeper < 0) throw new Error('DynastyProcess player ID file is missing expected columns');
  const out = [];
  for (const row of rows.slice(1)) {
    const name = cleanCell(row[iName]);
    const position = cleanCell(row[iPos]).toUpperCase();
    const sleeperId = cleanCell(row[iSleeper]);
    if (!name || !sleeperId || sleeperId.toUpperCase() === 'NA') continue;
    if (!['QB', 'RB', 'WR', 'TE'].includes(position)) continue;
    out.push({ name, position, sleeperId });
  }
  return out;
}

/** Map of "normalized name|POS" -> Set of real Sleeper IDs, from parseDynastyProcessIds rows. */
function buildKnownSleeperIds(idRows = []) {
  const map = new Map();
  for (const r of idRows) {
    const key = `${normalizePlayerName(r.name)}|${r.position}`;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(String(r.sleeperId));
  }
  return map;
}

/** Group flat pick rows into [{ year, picks }] sorted by year. */
function groupPicksByYear(picks = []) {
  const byYear = new Map();
  for (const p of picks) {
    const key = p.year || null;
    if (!byYear.has(key)) byYear.set(key, []);
    byYear.get(key).push({ label: p.label, value1qb: p.value1qb, valueSf: p.valueSf });
  }
  return [...byYear.entries()]
    .sort((a, b) => (a[0] || 9999) - (b[0] || 9999))
    .map(([year, list]) => ({ year, picks: list }));
}

// ── Matching source rows to app players ──────────────────────────────────────

/**
 * Match source rows ({ name, position, team }) to app players ({ sleeperId, name, position, team, isDevy }).
 * App records are grouped by Sleeper ID first, because the same Sleeper player can have more than
 * one record (an old seed or devy record that later got the same Sleeper ID). Those all point to one
 * player, so they count as one candidate.
 * A row matches only when name + position leave exactly one Sleeper ID (NFL over devy, then team
 * breaks ties, then `knownIds`: the real Sleeper IDs from DynastyProcess's player ID list, which
 * rules out records carrying a wrong ID). Nothing is guessed: everything else is returned as
 * unmatched or ambiguous.
 */
function matchRowsToPlayers(rows = [], players = [], { knownIds = null } = {}) {
  // name -> sleeperId -> { sleeperId, positions, teams, anyNfl }
  const index = new Map();
  for (const p of players) {
    if (!p || !p.sleeperId || !p.name) continue;
    const key = normalizePlayerName(p.name);
    if (!index.has(key)) index.set(key, new Map());
    const byId = index.get(key);
    const id = String(p.sleeperId);
    if (!byId.has(id)) byId.set(id, { sleeperId: id, positions: new Set(), teams: new Set(), anyNfl: false });
    const group = byId.get(id);
    group.positions.add(String(p.position || '').toUpperCase());
    const team = normalizeTeam(p.team);
    if (team) group.teams.add(team);
    if (!p.isDevy) group.anyNfl = true;
  }

  const matched = [];
  const unmatched = [];
  const ambiguous = [];
  for (const row of rows) {
    const byId = index.get(normalizePlayerName(row.name));
    let candidates = byId ? [...byId.values()].filter(g => g.positions.has(row.position)) : [];
    if (candidates.length > 1) {
      const nfl = candidates.filter(g => g.anyNfl);
      if (nfl.length > 0) candidates = nfl;
    }
    if (candidates.length > 1 && row.team) {
      const sameTeam = candidates.filter(g => g.teams.has(row.team));
      if (sameTeam.length > 0) candidates = sameTeam;
    }
    if (candidates.length > 1 && knownIds) {
      const real = knownIds.get(`${normalizePlayerName(row.name)}|${row.position}`);
      const known = real ? candidates.filter(g => real.has(g.sleeperId)) : [];
      if (known.length > 0) candidates = known;
    }
    if (candidates.length === 1) {
      matched.push({ ...row, sleeperId: candidates[0].sleeperId });
    } else if (candidates.length > 1) {
      ambiguous.push({ name: row.name, position: row.position, team: row.team, candidates: candidates.map(c => c.sleeperId) });
    } else {
      unmatched.push({ name: row.name, position: row.position, team: row.team });
    }
  }
  return { matched, unmatched, ambiguous };
}

// ── League settings and valuation ────────────────────────────────────────────

function leagueValueSettings(league = {}) {
  const positions = Array.isArray(league.rosterPositions) ? league.rosterPositions : [];
  const qbSlots = positions.filter(p => p === 'QB').length;
  const superflex = Boolean(league.isSuperFlex) || positions.includes('SUPER_FLEX') || qbSlots >= 2;
  const tePremium = Number(league.scoringSettings?.bonus_rec_te || 0) || 0;
  const teams = Number(league.totalRosters) || 12;
  const parts = [`${teams}-team`, superflex ? 'Superflex' : '1QB'];
  if (tePremium > 0) parts.push(`TE premium +${tePremium}`);
  return { superflex, tePremium, teams, format: superflex ? 'sf' : '1qb', label: parts.join(', ') };
}

function fpEntryValue(entry, settings = {}) {
  if (!entry) return null;
  if (entry.position === 'QB' && settings.superflex) return entry.sfValue ?? entry.value;
  if (entry.position === 'TE' && settings.tePremium > 0) return entry.tepValue ?? entry.value;
  return entry.value;
}

function dpEntryValue(entry, settings = {}) {
  if (!entry) return null;
  return settings.superflex ? (entry.value2qb ?? entry.value1qb) : (entry.value1qb ?? entry.value2qb);
}

function maxOf(values) {
  let best = 0;
  for (const v of values) if (Number(v) > best) best = Number(v);
  return best;
}

/**
 * Build the per-request valuation context for one league's settings.
 * fpSnapshot / dpSnapshot: { label, players: [{ sleeperId, ... }], picks: [{ year, picks }] }
 */
function buildValueContext({ fpSnapshot = null, dpSnapshot = null, settings = leagueValueSettings({}) } = {}) {
  const fpMap = new Map();
  const dpMap = new Map();
  for (const p of fpSnapshot?.players || []) if (p.sleeperId) fpMap.set(String(p.sleeperId), p);
  for (const p of dpSnapshot?.players || []) if (p.sleeperId) dpMap.set(String(p.sleeperId), p);
  const fpTop = maxOf((fpSnapshot?.players || []).map(p => fpEntryValue(p, settings)));
  const dpTop = maxOf((dpSnapshot?.players || []).map(p => dpEntryValue(p, settings)));
  return {
    settings,
    fpMap,
    dpMap,
    fpPicks: fpSnapshot?.picks || [],
    dpPicks: dpSnapshot?.picks || [],
    tops: { fantasypros: fpTop, dynastyprocess: dpTop },
    labels: { fantasypros: fpSnapshot?.label || null, dynastyprocess: dpSnapshot?.label || null },
  };
}

function pctOfTop(value, top) {
  if (!(value > 0) || !(top > 0)) return null;
  return Math.round((value / top) * 100);
}

const SOURCE_NAMES = { fantasypros: 'FantasyPros', dynastyprocess: 'DynastyProcess' };

/**
 * Compare a player's value across sites as a percent of each site's top player in this format.
 * Raw scales differ (FP ~0-100, DP ~0-10,000), so percent-of-top is the comparable number.
 */
function compareSources(raw = {}, tops = {}) {
  const pct = {};
  for (const key of Object.keys(SOURCE_NAMES)) {
    const p = pctOfTop(raw[key], tops[key]);
    if (p !== null) pct[key] = p;
  }
  const keys = Object.keys(pct);
  if (keys.length < 2) return { pct, spread: 0, flagged: false, high: null, low: null, note: null };
  const high = keys.reduce((a, b) => (pct[b] > pct[a] ? b : a));
  const low = keys.reduce((a, b) => (pct[b] < pct[a] ? b : a));
  const spread = pct[high] - pct[low];
  const flagged = spread >= SPREAD_FLAG_POINTS;
  return {
    pct,
    spread,
    flagged,
    high,
    low,
    note: flagged
      ? `${SOURCE_NAMES[high]} values this player ${spread} pts higher than ${SOURCE_NAMES[low]} (as % of each site's top player)`
      : null,
  };
}

/**
 * Resolve one player's values for a league.
 * primary: FantasyPros chart value (0-100 scale) when the player is on the chart;
 * otherwise DynastyProcess converted onto the FP scale; otherwise null (caller falls back).
 */
function resolvePlayerValues(player, ctx) {
  const empty = { primary: null, primarySource: null, raw: {}, comparison: compareSources({}, {}) };
  if (!player || !ctx) return empty;
  const id = String(player.sleeperId || '');
  const fpEntry = ctx.fpMap.get(id);
  const dpEntry = ctx.dpMap.get(id);
  const raw = {};
  const fp = fpEntryValue(fpEntry, ctx.settings);
  const dp = dpEntryValue(dpEntry, ctx.settings);
  if (fp > 0) raw.fantasypros = fp;
  if (dp > 0) raw.dynastyprocess = dp;
  const comparison = compareSources(raw, ctx.tops);

  let primary = null;
  let primarySource = null;
  if (raw.fantasypros) {
    primary = raw.fantasypros;
    primarySource = 'fantasypros';
  } else if (raw.dynastyprocess && ctx.tops.dynastyprocess > 0 && ctx.tops.fantasypros > 0) {
    primary = Math.max(1, Math.round((raw.dynastyprocess / ctx.tops.dynastyprocess) * ctx.tops.fantasypros));
    primarySource = 'dynastyprocess';
  }
  return { primary, primarySource, raw, comparison };
}

// ── App-wide market value (replaces the old KTC values) ─────────────────────

const MARKET_SCALE = 10000;
const MARKET_SETTINGS = { superflex: true, tePremium: 0 };

/**
 * One league-independent dynasty value per player, on a 0-10,000 scale, for the parts of the app
 * that rank or tier players outside a specific league's trade (draft board, Team check-up, devy
 * pool). FantasyPros chart first, DynastyProcess for players not on the chart, both in superflex
 * as a percent of that site's top player. Rank 1 = highest value.
 * Returns [{ sleeperId, value, rank, source }].
 */
function marketValues(fpSnapshot, dpSnapshot, settings = MARKET_SETTINGS) {
  const ctx = buildValueContext({ fpSnapshot, dpSnapshot, settings });
  const ids = new Set([...ctx.fpMap.keys(), ...ctx.dpMap.keys()]);
  const out = [];
  for (const id of ids) {
    const fp = fpEntryValue(ctx.fpMap.get(id), settings);
    const dp = dpEntryValue(ctx.dpMap.get(id), settings);
    let value = 0;
    let source = null;
    if (fp > 0 && ctx.tops.fantasypros > 0) {
      value = Math.round((fp / ctx.tops.fantasypros) * MARKET_SCALE);
      source = 'fantasypros';
    } else if (dp > 0 && ctx.tops.dynastyprocess > 0) {
      value = Math.round((dp / ctx.tops.dynastyprocess) * MARKET_SCALE);
      source = 'dynastyprocess';
    }
    if (value > 0) out.push({ sleeperId: id, value, source });
  }
  out.sort((a, b) => b.value - a.value || a.sleeperId.localeCompare(b.sleeperId));
  out.forEach((row, i) => { row.rank = i + 1; });
  return out;
}

/**
 * Value of the pick at `overall` in the current draft from the FantasyPros chart
 * (first pick table = the next rookie draft). Returns null when no chart is loaded.
 */
function resolvePickValue(ctx, overall, teams) {
  if (!ctx || !ctx.fpPicks || ctx.fpPicks.length === 0 || !(overall > 0)) return null;
  const t = teams || ctx.settings?.teams || 12;
  const { round, slot } = overallToRoundSlot(overall, t);
  return lookupPickValue(ctx.fpPicks[0].picks, { round, slot, teams: t }, ctx.settings?.format);
}

/**
 * Future pick options (a later draft year) from the chart, for bridging value gaps.
 * Returns [{ label, fpValue }] sorted by value, or [] when unavailable.
 */
function futurePickOptions(ctx) {
  if (!ctx || !ctx.fpPicks || ctx.fpPicks.length < 2) return [];
  const table = ctx.fpPicks[1];
  const yearPrefix = table.year ? `${table.year} ` : 'Future ';
  const ordinal = r => ['1st', '2nd', '3rd', '4th', '5th'][r - 1] || `${r}th`;
  const options = [];
  for (let round = 1; round <= 4; round += 1) {
    for (const tier of ['early', 'mid', 'late']) {
      const value = lookupPickValue(table.picks, { round, tier }, ctx.settings?.format);
      if (value > 0) {
        options.push({ label: `${yearPrefix}${ordinal(round)} (${tier[0].toUpperCase()}${tier.slice(1)})`, fpValue: value });
      }
    }
  }
  return options.sort((a, b) => a.fpValue - b.fpValue);
}

function sourceMeta(snapshot, { now = new Date(), kind } = {}) {
  if (!snapshot) return { available: false };
  return {
    available: Array.isArray(snapshot.players) && snapshot.players.length > 0,
    label: snapshot.label || null,
    sourceUrl: snapshot.sourceUrl || null,
    fetchedAt: snapshot.fetchedAt || null,
    checkedAt: snapshot.checkedAt || null,
    lastError: snapshot.lastError || null,
    stale: kind === 'fantasypros' ? chartIsStale(snapshot, now) : false,
    matchedCount: snapshot.matchedCount || 0,
    unmatchedCount: (snapshot.unmatched || []).length,
    ambiguousCount: (snapshot.ambiguous || []).length,
    unmatchedSample: (snapshot.unmatched || []).slice(0, 25).map(u => `${u.name} (${u.position})`),
    ambiguousSample: (snapshot.ambiguous || []).slice(0, 25).map(u => `${u.name} (${u.position})`),
  };
}

module.exports = {
  FP_INDEX_URL,
  SPREAD_FLAG_POINTS,
  cleanCell,
  toNumber,
  parseDelimited,
  normalizePlayerName,
  normalizeTeam,
  parseChartSlug,
  canonicalChartUrl,
  extractChartLinks,
  pickLatestChart,
  candidateChartUrls,
  chartIsStale,
  extractDatawrapperCharts,
  parseFpPositionTable,
  parseFpPickTables,
  parsePickLabel,
  scaleSlotToTwelve,
  tierForSlot,
  overallToRoundSlot,
  lookupPickValue,
  parseDynastyProcessCsv,
  groupPicksByYear,
  matchRowsToPlayers,
  MARKET_SCALE,
  marketValues,
  parseDynastyProcessIds,
  buildKnownSleeperIds,
  leagueValueSettings,
  fpEntryValue,
  dpEntryValue,
  buildValueContext,
  compareSources,
  resolvePlayerValues,
  resolvePickValue,
  futurePickOptions,
  sourceMeta,
};
