const test = require('node:test');
const assert = require('node:assert/strict');

const service = require('../src/services/tradeValueService');
const engine = require('../src/services/tradeEngine');
const { buildValueContext, leagueValueSettings } = require('../src/utils/tradeValueSources');

const INDEX_URL = 'https://www.fantasypros.com/content/nfl/dynasty-nfl/nfl-trade-value-chart/';
const DEC_URL = 'https://www.fantasypros.com/2026/12/fantasy-football-rankings-dynasty-trade-value-chart-december-2026-update/';

const PAGES = {
  [INDEX_URL]: `<a href="${DEC_URL}">December</a>
    <a href="https://www.fantasypros.com/2026/11/fantasy-football-rankings-dynasty-trade-value-chart-november-2026-update/">November</a>`,
  [DEC_URL]: `
    <iframe src="https://datawrapper.dwcdn.net/AAAA1/1/"></iframe>
    <iframe src="https://datawrapper.dwcdn.net/BBBB2/1/"></iframe>
    <iframe src="https://datawrapper.dwcdn.net/CCCC3/1/"></iframe>
    <iframe src="https://datawrapper.dwcdn.net/DDDD4/1/"></iframe>
    <h3>2027 picks</h3>
    <table><tr><th>Pick</th><th>1QB</th><th>SF</th></tr>
      <tr><td>1.01</td><td>75</td><td>76</td></tr>
      <tr><td>1.02</td><td>66</td><td>71</td></tr>
      <tr><td>Early 2nd</td><td>20</td><td>21</td></tr>
      <tr><td>Late 2nd</td><td>12</td><td>13</td></tr>
    </table>
    <h3>2028 picks</h3>
    <table><tr><th>Pick</th><th>1QB</th><th>SF</th></tr>
      <tr><td>Early 1st</td><td>45</td><td>48</td></tr>
      <tr><td>Late 1st</td><td>30</td><td>33</td></tr>
      <tr><td>2nd</td><td>14</td><td>15</td></tr>
      <tr><td>All others</td><td>3</td><td>3</td></tr>
    </table>`,
  'https://datawrapper.dwcdn.net/AAAA1/1/dataset.csv': 'Name\tTeam\tTrade Value\tSF Value\nJosh Allen\tBUF\t51\t100\n\tAll Other QBs\t1\t2',
  'https://datawrapper.dwcdn.net/BBBB2/1/dataset.csv': 'Name\tTeam\tTrade Value\nJahmyr Gibbs\tDET\t91\nMystery Back\tNYJ\t5',
  'https://datawrapper.dwcdn.net/CCCC3/1/dataset.csv': "Name\tTeam\tTrade Value\nJa'Marr Chase\tCIN\t95",
  'https://datawrapper.dwcdn.net/DDDD4/1/dataset.csv': 'Name\tTeam\tTrade Value\tTEP Value\nBrock Bowers\tLV\t75\t87',
  [service.DP_VALUES_URL]: [
    'player,pos,team,age,draft_year,ecr_1qb,ecr_2qb,ecr_pos,value_1qb,value_2qb,scrape_date,fp_id',
    'Josh Allen,QB,BUF,30,2018,20,1,1,5000,10000,2026-12-08,1',
    'Jahmyr Gibbs,RB,DET,24,2023,1,3,1,9800,9000,2026-12-08,2',
    "Ja'Marr Chase,WR,CIN,26,2021,2,4,1,5500,5200,2026-12-08,3",
  ].join('\n'),
};

const APP_PLAYERS = [
  { sleeperId: '4984', name: 'Josh Allen', position: 'QB', team: 'BUF' },
  { sleeperId: '9221', name: 'Jahmyr Gibbs', position: 'RB', team: 'DET' },
  { sleeperId: '7564', name: "Ja'Marr Chase", position: 'WR', team: 'CIN' },
  { sleeperId: '11604', name: 'Brock Bowers', position: 'TE', team: 'LV' },
];

function chain(result) {
  const q = { select: () => q, sort: () => q, lean: async () => result };
  return q;
}

function makeDeps({ pages = PAGES, now = new Date(Date.UTC(2026, 11, 12, 8)), players = APP_PLAYERS } = {}) {
  const store = new Map();
  const calls = [];
  const sleeps = [];
  const writes = [];
  const clears = [];
  return {
    store,
    calls,
    sleeps,
    writes,
    clears,
    deps: {
      http: {
        get: async (url) => {
          calls.push(url);
          if (!(url in pages)) throw new Error(`HTTP 404 ${url}`);
          return { data: pages[url] };
        },
      },
      sleep: async (ms) => { sleeps.push(ms); },
      now: () => now,
      Snapshot: {
        findOne: ({ source }) => chain(store.get(source) || null),
        find: () => chain([...store.values()]),
        updateOne: async ({ source }, { $set }) => {
          store.set(source, { ...(store.get(source) || { source }), ...$set });
        },
      },
      Player: {
        find: () => chain(players),
        bulkWrite: async (ops) => { writes.push(ops); return { modifiedCount: ops.length }; },
        updateMany: async (filter, update) => { clears.push({ filter, update }); return { modifiedCount: 0 }; },
      },
    },
  };
}

test('refreshTradeValues stores the newest FantasyPros month and DynastyProcess week', async () => {
  const { deps, store, calls, sleeps } = makeDeps();
  const result = await service.refreshTradeValues({ deps });
  assert.equal(result.fantasypros.updated, true);
  assert.equal(result.fantasypros.label, 'December 2026');
  assert.equal(result.fantasypros.unmatched, 1); // "Mystery Back" isn't in the app, so it isn't guessed
  assert.equal(result.dynastyprocess.label, 'Week of 2026-12-08');

  const fp = store.get('fantasypros');
  assert.equal(fp.sourceUrl, DEC_URL);
  assert.equal(fp.matchedCount, 4);
  assert.equal(fp.players.find(p => p.name === 'Brock Bowers').position, 'TE');
  assert.equal(fp.players.find(p => p.name === "Ja'Marr Chase").position, 'WR');
  assert.equal(fp.picks.length, 2);
  assert.ok(!('positions' in fp));
  assert.equal(calls[0], INDEX_URL);
  // robots.txt asks for 5 seconds between FantasyPros requests
  assert.ok(sleeps.length === 0 || sleeps.every(ms => ms <= service.FP_CRAWL_DELAY_MS));

  const meta = service.getValueSourcesMeta({ isSuperFlex: true, totalRosters: 10 }, new Date(Date.UTC(2026, 11, 12)));
  assert.equal(meta.primary, 'fantasypros');
  assert.equal(meta.fantasypros.label, 'December 2026');
  assert.equal(meta.fantasypros.unmatchedCount, 1);
  assert.equal(meta.dynastyprocess.label, 'Week of 2026-12-08');
  assert.equal(meta.ktc.calculatorUrl, 'https://keeptradecut.com/trade-calculator');
  assert.equal(meta.settings.label, '10-team, Superflex');

  const ctx = service.getValueContext({ isSuperFlex: true }, { teams: 12 });
  assert.equal(engine.playerTradeValues({ sleeperId: '4984' }, ctx).consensus, 100);
  assert.equal(engine.fpPickValue(2, 12, ctx), 71);
});

test('a second check within 20 hours is skipped, and an unchanged edition only updates the check time', async () => {
  const { deps, calls } = makeDeps();
  await service.refreshTradeValues({ deps });
  const before = calls.length;
  const skipped = await service.refreshTradeValues({ deps });
  assert.equal(skipped.fantasypros.skipped, true);
  assert.equal(calls.length, before);

  const later = makeDeps({ now: new Date(Date.UTC(2026, 11, 13, 12)) });
  for (const [k, v] of (await (async () => { const d = makeDeps(); await service.refreshTradeValues({ deps: d.deps }); return d.store; })())) {
    later.store.set(k, v);
  }
  const unchanged = await service.refreshTradeValues({ deps: later.deps });
  assert.equal(unchanged.fantasypros.unchanged, true);
  assert.equal(unchanged.dynastyprocess.unchanged, true);
});

test('a snapshot matched under older rules is matched again even within 20 hours', async () => {
  const first = makeDeps();
  await service.refreshTradeValues({ deps: first.deps });
  const again = makeDeps();
  for (const [k, v] of first.store) again.store.set(k, { ...v, matchVersion: 1 });
  const result = await service.refreshTradeValues({ deps: again.deps });
  assert.equal(result.fantasypros.updated, true);
  assert.equal(result.dynastyprocess.updated, true);
  assert.deepEqual(result.fantasypros.ambiguousSample, []);
  assert.equal(again.store.get('fantasypros').matchVersion, service.MATCH_VERSION);
});

test('the DynastyProcess player ID list picks the record with the real Sleeper ID', async () => {
  // a seed record with a wrong Sleeper ID, same name, position and team as the real one
  const players = [...APP_PLAYERS, { sleeperId: '99999', name: 'Brock Bowers', position: 'TE', team: 'LV' }];
  const idsCsv = 'name,merge_name,position,team,sleeper_id\nBrock Bowers,brock bowers,TE,LV,11604\nJosh Allen,josh allen,LB,JAX,NA';

  const without = makeDeps({ players });
  const before = await service.refreshTradeValues({ deps: without.deps });
  assert.equal(before.fantasypros.ambiguous, 1);
  assert.deepEqual(before.fantasypros.ambiguousSample, ['Brock Bowers (TE)']);

  const withIds = makeDeps({ players, pages: { ...PAGES, [service.DP_IDS_URL]: idsCsv } });
  const after = await service.refreshTradeValues({ deps: withIds.deps });
  assert.equal(after.fantasypros.ambiguous, 0);
  assert.equal(withIds.store.get('fantasypros').players.find(p => p.name === 'Brock Bowers').sleeperId, '11604');
  // fetched once and shared by both sources
  assert.equal(withIds.calls.filter(u => u === service.DP_IDS_URL).length, 1);
});

test('a failed fetch keeps the last good chart and records the error', async () => {
  const good = makeDeps();
  await service.refreshTradeValues({ deps: good.deps });
  const broken = makeDeps({ pages: {}, now: new Date(Date.UTC(2026, 11, 14)) });
  for (const [k, v] of good.store) broken.store.set(k, v);
  const result = await service.refreshTradeValues({ deps: broken.deps, force: true });
  assert.equal(result.fantasypros.ok, false);
  assert.equal(result.fantasypros.keptLabel, 'December 2026');
  assert.match(broken.store.get('fantasypros').lastError, /Could not find the latest FantasyPros chart/);
  assert.equal(broken.store.get('fantasypros').players.length, 5);
  assert.equal(result.dynastyprocess.ok, false);
});

test('when the index page fails, this month\'s article address is guessed', async () => {
  const pages = { ...PAGES };
  delete pages[INDEX_URL];
  const { deps } = makeDeps({ pages });
  const chart = await service.fetchFantasyProsChart(deps);
  assert.equal(chart.label, 'December 2026');
  assert.equal(chart.sourceUrl, DEC_URL);
});

test('the AMP page is used when the main article has no tables, and empty tables are an error', async () => {
  const pages = { ...PAGES, [DEC_URL]: '<p>no tables</p>', [`${DEC_URL}amp/`]: PAGES[DEC_URL] };
  const { deps } = makeDeps({ pages });
  const chart = await service.fetchFantasyProsChart(deps);
  assert.equal(chart.players.length, 5);

  const empty = makeDeps({ pages: { ...PAGES, [DEC_URL]: '<p>no tables</p>', [`${DEC_URL}amp/`]: '<p>none</p>' } });
  await assert.rejects(service.fetchFantasyProsChart(empty.deps), /No player tables/);

  const badTables = makeDeps({
    pages: { [INDEX_URL]: PAGES[INDEX_URL], [DEC_URL]: '<iframe src="https://datawrapper.dwcdn.net/ZZZZ9/2/"></iframe>' },
  });
  await assert.rejects(service.fetchFantasyProsChart(badTables.deps), /No player rows parsed .*ZZZZ9/);
});

test('trade engine falls back to built-in values when no chart is loaded', () => {
  service._setCacheForTests({});
  const ctx = service.getValueContext({}, { teams: 12 });
  assert.equal(engine.fpPickValue(1, 12, ctx), 68);
  assert.equal(engine.fpPickValue(1), engine.builtInPickValue(1));
  const p = { sleeperId: 'x', fantasyProsValue: 40, ktcValue: 9999 };
  assert.equal(engine.playerTradeValues(p, ctx).consensus, 40);
  assert.equal(engine.futurePickForGap(12, ctx).label, '2027 2nd (Mid)');
  assert.equal(service.getValueSourcesMeta().primary, 'built-in');
});

test('trade packages carry per-site values and use chart picks for the league format', () => {
  const fpSnapshot = {
    label: 'December 2026',
    players: [{ sleeperId: 'p1', name: 'Test Back', position: 'RB', value: 30 }],
    picks: [
      { year: 2027, picks: [{ label: '1.01', value1qb: 75, valueSf: 76 }, { label: '1.05', value1qb: 56, valueSf: 61 }] },
      { year: 2028, picks: [{ label: 'Early 1st', value1qb: 45, valueSf: 48 }, { label: 'Late 1st', value1qb: 30, valueSf: 33 }, { label: '2nd', value1qb: 14, valueSf: 15 }] },
    ],
  };
  const dpSnapshot = { label: 'Week of 2026-12-08', players: [{ sleeperId: 'p1', value1qb: 3000, value2qb: 2800 }] };
  const ctx = buildValueContext({ fpSnapshot, dpSnapshot, settings: leagueValueSettings({ isSuperFlex: true }) });

  const up = engine.buildTradeUpPackages({
    ourPickNumber: 5,
    theirPickNumber: 1,
    ourPlayers: [{ sleeperId: 'p1', name: 'Test Back', position: 'RB', ktcValue: 4000 }], // legacy KTC value must be ignored
    theirPositionalNeed: 'RB',
    teams: 12,
    valueContext: ctx,
  });
  assert.equal(up.ourPickValue, 61);
  assert.equal(up.theirPickValue, 76);
  const playerOffer = up.packages[0].giving.find(a => a.type === 'player');
  assert.equal(playerOffer.fpValue, 30);
  assert.equal(playerOffer.valueSource, 'fantasypros');
  assert.deepEqual(playerOffer.siteValues, { fantasypros: 30, dynastyprocess: 2800 });
  assert.ok(playerOffer.comparison);
  const futureOffer = up.packages[up.packages.length - 1].giving[1];
  assert.match(futureOffer.label, /^2028 /);

  const down = engine.buildTradeDownPackages({
    ourPickNumber: 1,
    theirPickNumber: 5,
    ourPositionalNeed: 'RB',
    theirPlayers: [{ sleeperId: 'p1', name: 'Test Back', position: 'RB' }],
    teams: 12,
    valueContext: ctx,
  });
  assert.equal(down.rawSurplus, 15);
  assert.equal(down.packages[0].receiving[1].valueSource, 'fantasypros');
});

test('refreshTradeValues writes app-wide market values and clears players no longer charted', async () => {
  const { deps, writes, clears } = makeDeps();
  const result = await service.refreshTradeValues({ deps, force: true });
  assert.ok(result.market.updated > 0);
  const ops = writes[writes.length - 1];
  const allen = ops.find(o => o.updateMany.filter.sleeperId === '4984');
  assert.equal(allen.updateMany.update.$set.marketValue, 10000);
  assert.equal(allen.updateMany.update.$set.marketRank, 1);
  assert.equal(allen.updateMany.update.$set.marketValueSource, 'fantasypros');
  const clear = clears[clears.length - 1];
  assert.ok(clear.filter.sleeperId.$nin.includes('4984'));
  assert.equal(clear.update.$set.marketValue, 0);
});

test('syncMarketValues does nothing when no chart is loaded', async () => {
  service._setCacheForTests({});
  const { deps, writes } = makeDeps();
  assert.deepEqual(await service.syncMarketValues(deps), { updated: 0, cleared: 0, skipped: 'no values loaded' });
  assert.equal(writes.length, 0);
});
