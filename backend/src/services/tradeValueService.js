/**
 * Trade value service
 * Downloads, matches, stores and serves trade values from:
 *   - FantasyPros Dynasty Trade Value Chart (latest monthly article)
 *   - DynastyProcess values.csv (weekly open data)
 * KeepTradeCut is never fetched (its terms forbid automated collection); the UI only links to
 * its trade calculator.
 *
 * Refresh is checked daily. If a fetch fails, the last good snapshot stays in use, and
 * when no snapshot exists the trade engine falls back to its built-in values.
 */

const axios = require('axios');
const src = require('../utils/tradeValueSources');

const DP_VALUES_URL = 'https://raw.githubusercontent.com/dynastyprocess/data/master/files/values.csv';
const DP_IDS_URL = 'https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv';
const FP_CRAWL_DELAY_MS = 5000; // fantasypros.com robots.txt: Crawl-delay: 5
const RECHECK_MS = 20 * 60 * 60 * 1000;
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; DraftAssist personal dynasty tool)',
  Accept: 'text/html,text/csv,text/plain,*/*',
};

// In-memory copy of the latest snapshots so trade requests don't hit the DB each time.
const cache = { fantasypros: null, dynastyprocess: null, loadedAt: null };

function defaultDeps() {
  return {
    http: axios,
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    now: () => new Date(),
    Snapshot: require('../models/TradeValueSnapshot'),
    Player: require('../models/Player'),
  };
}

function makePoliteGetter(deps) {
  let lastFpAt = 0;
  return async function get(url) {
    const isFp = /^https:\/\/www\.fantasypros\.com\//.test(url);
    if (isFp) {
      const wait = lastFpAt + FP_CRAWL_DELAY_MS - Date.now();
      if (lastFpAt && wait > 0) await deps.sleep(wait);
      lastFpAt = Date.now();
    }
    const resp = await deps.http.get(url, { headers: HEADERS, timeout: 20000, responseType: 'text', transformResponse: r => r });
    return String(resp.data ?? '');
  };
}

async function findLatestChartUrl(get, now) {
  const errors = [];
  try {
    const latest = src.pickLatestChart(src.extractChartLinks(await get(src.FP_INDEX_URL)));
    if (latest) return { ...latest, errors };
    errors.push('index page listed no monthly chart');
  } catch (err) {
    errors.push(`index page: ${err.message}`);
  }
  // Fallback: guess this month's and last month's article addresses.
  for (const url of src.candidateChartUrls(now)) {
    try {
      const html = await get(url);
      if (src.extractDatawrapperCharts(html).length > 0) return { url, ...src.parseChartSlug(url), html, errors };
    } catch {
      // try the next guess
    }
  }
  throw new Error(`Could not find the latest FantasyPros chart (${errors.join('; ')})`);
}

/** Download and parse the newest FantasyPros dynasty trade value chart. */
async function fetchFantasyProsChart(deps = defaultDeps()) {
  const get = makePoliteGetter(deps);
  const found = await findLatestChartUrl(get, deps.now());
  let html = found.html || await get(found.url);
  let charts = src.extractDatawrapperCharts(html);
  if (charts.length === 0) {
    html = await get(`${found.url}amp/`);
    charts = src.extractDatawrapperCharts(html);
  }
  if (charts.length === 0) throw new Error(`No player tables found in ${found.url}`);

  const players = [];
  const allOther = {};
  const tableErrors = [];
  // The article lists the tables QB, RB, WR, TE; use that order as a hint when a
  // table has no "All Other ..." row to name its position.
  const orderHint = charts.length === 4 ? ['QB', 'RB', 'WR', 'TE'] : [];
  for (const [i, chart] of charts.entries()) {
    try {
      const table = src.parseFpPositionTable(await get(chart.datasetUrl), orderHint[i] || null);
      if (!table) continue;
      players.push(...table.players);
      if (table.allOther) allOther[table.position] = table.allOther;
    } catch (err) {
      tableErrors.push(`${chart.id}: ${err.message}`);
    }
  }
  if (players.length === 0) throw new Error(`No player rows parsed from ${found.url}${tableErrors.length ? ` (${tableErrors.join('; ')})` : ''}`);

  return {
    source: 'fantasypros',
    label: found.label,
    month: found.month,
    year: found.year,
    sourceUrl: found.url,
    players,
    picks: src.parseFpPickTables(html),
    allOther,
    positions: [...new Set(players.map(p => p.position))],
  };
}

/** Download and parse DynastyProcess values.csv. */
async function fetchDynastyProcessValues(deps = defaultDeps()) {
  const get = makePoliteGetter(deps);
  const parsed = src.parseDynastyProcessCsv(await get(DP_VALUES_URL));
  return {
    source: 'dynastyprocess',
    label: parsed.scrapeDate ? `Week of ${parsed.scrapeDate}` : 'Latest',
    scrapeDate: parsed.scrapeDate,
    sourceUrl: 'https://github.com/dynastyprocess/data',
    players: parsed.players,
    picks: src.groupPicksByYear(parsed.picks),
  };
}

// Bump when matching rules change, so stored snapshots are matched again on the next check.
const MATCH_VERSION = 3;

/**
 * Real Sleeper IDs by name + position from DynastyProcess's player ID list. Fetched at most once
 * per refresh, only when a source needs matching. A failed fetch just skips that tie-break.
 */
function makeKnownIdsLoader(deps) {
  let pending = null;
  return () => {
    if (!pending) {
      pending = makePoliteGetter(deps)(DP_IDS_URL)
        .then(text => src.buildKnownSleeperIds(src.parseDynastyProcessIds(text)))
        .catch(err => {
          console.warn('[TradeValues] Player ID list unavailable, skipping ID tie-break:', err.message);
          return null;
        });
    }
    return pending;
  };
}

async function loadMatchablePlayers(Player) {
  return Player.find({ sleeperId: { $nin: [null, ''] }, position: { $in: ['QB', 'RB', 'WR', 'TE'] } })
    .select('sleeperId name position team isDevy')
    .lean();
}

function sameEdition(existing, fresh) {
  if (!existing) return false;
  if (fresh.source === 'fantasypros') return existing.sourceUrl === fresh.sourceUrl && existing.label === fresh.label;
  return existing.scrapeDate && existing.scrapeDate === fresh.scrapeDate;
}

async function refreshSource(kind, fetcher, { force, deps, loadKnownIds }) {
  const { Snapshot, Player } = deps;
  const now = deps.now();
  const existing = await Snapshot.findOne({ source: kind }).lean();
  const currentMatching = existing?.matchVersion === MATCH_VERSION;
  if (!force && currentMatching && existing?.checkedAt && now - new Date(existing.checkedAt) < RECHECK_MS) {
    return { source: kind, skipped: true, label: existing.label };
  }
  try {
    const fresh = await fetcher(deps);
    if (!force && currentMatching && sameEdition(existing, fresh) && (existing.players || []).length > 0) {
      await Snapshot.updateOne({ source: kind }, { $set: { checkedAt: now, lastError: null } });
      return { source: kind, unchanged: true, label: existing.label };
    }
    const knownIds = loadKnownIds ? await loadKnownIds() : null;
    const { matched, unmatched, ambiguous } = src.matchRowsToPlayers(fresh.players, await loadMatchablePlayers(Player), { knownIds });
    const unmatchedSet = new Set([...unmatched, ...ambiguous].map(r => `${r.name}|${r.position}`));
    const players = [
      ...matched,
      ...fresh.players.filter(p => unmatchedSet.has(`${p.name}|${p.position}`)),
    ];
    const doc = {
      ...fresh,
      players,
      matchedCount: matched.length,
      unmatched,
      ambiguous,
      matchVersion: MATCH_VERSION,
      fetchedAt: now,
      checkedAt: now,
      lastError: null,
    };
    delete doc.positions;
    await Snapshot.updateOne({ source: kind }, { $set: doc }, { upsert: true });
    cache[kind] = doc;
    return {
      source: kind,
      updated: true,
      label: doc.label,
      matched: matched.length,
      unmatched: unmatched.length,
      ambiguous: ambiguous.length,
      ambiguousSample: ambiguous.slice(0, 10).map(a => `${a.name} (${a.position})`),
    };
  } catch (err) {
    await Snapshot.updateOne({ source: kind }, { $set: { checkedAt: now, lastError: err.message } }, { upsert: true }).catch(() => {});
    return { source: kind, ok: false, error: err.message, keptLabel: existing?.label || null };
  }
}

/**
 * Check every source for a newer edition and store it. Safe to call often:
 * each source is re-checked at most once every 20 hours unless `force` is set.
 */
async function refreshTradeValues({ force = false, deps = defaultDeps() } = {}) {
  const loadKnownIds = makeKnownIdsLoader(deps);
  const fp = await refreshSource('fantasypros', fetchFantasyProsChart, { force, deps, loadKnownIds });
  const dp = await refreshSource('dynastyprocess', fetchDynastyProcessValues, { force, deps, loadKnownIds });
  await loadCache(deps);
  const market = await syncMarketValues(deps);
  return { fantasypros: fp, dynastyprocess: dp, market };
}

/**
 * Write each player's app-wide market value (FantasyPros chart, else DynastyProcess; superflex,
 * 0-10,000) onto Player.marketValue / marketRank / marketValueSource, and clear it for players
 * no longer on either source. Every record with that Sleeper ID gets the same value.
 */
async function syncMarketValues(deps = defaultDeps()) {
  const rows = src.marketValues(cache.fantasypros, cache.dynastyprocess);
  if (rows.length === 0) return { updated: 0, cleared: 0, skipped: 'no values loaded' };
  const ops = rows.map(r => ({
    updateMany: {
      filter: { sleeperId: r.sleeperId },
      update: { $set: { marketValue: r.value, marketRank: r.rank, marketValueSource: r.source } },
    },
  }));
  await deps.Player.bulkWrite(ops, { ordered: false });
  const cleared = await deps.Player.updateMany(
    { sleeperId: { $nin: rows.map(r => r.sleeperId) }, marketValue: { $gt: 0 } },
    { $set: { marketValue: 0, marketRank: null, marketValueSource: null } },
  );
  return { updated: rows.length, cleared: Number(cleared?.modifiedCount || 0) };
}

async function loadCache(deps = defaultDeps()) {
  const docs = await deps.Snapshot.find({}).lean();
  for (const doc of docs) cache[doc.source] = doc;
  cache.loadedAt = deps.now();
  return cache;
}

/** Valuation context for one league (superflex / TE premium / team count from its settings). */
function getValueContext(league = {}, { teams } = {}) {
  const settings = src.leagueValueSettings({ ...league, totalRosters: teams || league.totalRosters });
  return src.buildValueContext({
    fpSnapshot: cache.fantasypros,
    dpSnapshot: cache.dynastyprocess,
    settings,
  });
}

/** What the UI shows about where values came from. */
function getValueSourcesMeta(league = null, now = new Date()) {
  return {
    fantasypros: src.sourceMeta(cache.fantasypros, { now, kind: 'fantasypros' }),
    dynastyprocess: src.sourceMeta(cache.dynastyprocess, { now, kind: 'dynastyprocess' }),
    ktc: {
      label: 'KeepTradeCut',
      note: 'Not pulled into the app (KTC does not allow automated collection); open the KTC calculator to check a trade there.',
      calculatorUrl: 'https://keeptradecut.com/trade-calculator',
    },
    dynastyProcessCalculatorUrl: 'https://calc.dynastyprocess.com/',
    settings: league ? src.leagueValueSettings(league) : null,
    primary: cache.fantasypros?.players?.length ? 'fantasypros' : (cache.dynastyprocess?.players?.length ? 'dynastyprocess' : 'built-in'),
  };
}

function _setCacheForTests(next = {}) {
  cache.fantasypros = next.fantasypros || null;
  cache.dynastyprocess = next.dynastyprocess || null;
}

module.exports = {
  DP_VALUES_URL,
  DP_IDS_URL,
  FP_CRAWL_DELAY_MS,
  MATCH_VERSION,
  fetchFantasyProsChart,
  fetchDynastyProcessValues,
  refreshTradeValues,
  syncMarketValues,
  loadCache,
  getValueContext,
  getValueSourcesMeta,
  _setCacheForTests,
};
