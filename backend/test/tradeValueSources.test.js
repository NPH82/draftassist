const test = require('node:test');
const assert = require('node:assert/strict');

const src = require('../src/utils/tradeValueSources');

// ── Synthetic fixtures (shapes match the real pages; values are made up) ─────

const INDEX_HTML = `
<ul>
  <li><a href="https://www.fantasypros.com/2026/11/fantasy-football-rankings-dynasty-trade-value-chart-november-2026-update/">November</a></li>
  <li><a href="/2026/12/fantasy-football-rankings-dynasty-trade-value-chart-december-2026-update/amp/">December</a></li>
  <li><a href="https://www.fantasypros.com/2026/12/fantasy-football-rankings-dynasty-trade-value-chart-december-2026-update/">December dup</a></li>
  <li><a href="https://evil.example.com/2027/01/fantasy-football-rankings-dynasty-trade-value-chart-january-2027-update/">Fake</a></li>
  <li><a href="http://www.fantasypros.com/2027/01/fantasy-football-rankings-dynasty-trade-value-chart-january-2027-update/">Plain http</a></li>
  <li><a href="https://www.fantasypros.com/nfl/rankings/">Rankings</a></li>
  <li><a href="http://[bad">Broken</a></li>
</ul>`;

const QB_TSV = [
  'Rank\tName\tAge\tTeam\tTrade Value\tSF Value\tValue Change',
  '1\tJosh Allen\t30\tBUF\t51\t100\t0',
  '2\tLamar Jackson\t29\tBAL\t48\t95\t-1',
  '\tAll Other QBs\t\t\t1\t2\t',
].join('\n');

const RB_CSV = [
  'Rank,Name,Age,Team,Trade Value,Value Change',
  '1,Jahmyr Gibbs,24,DET,91,+2',
  '2,"Kenneth Walker III",26,SEA,40,0',
  '3,Bad Row,25,NYJ,n/a,0',
  ',,,,,',
  ',All Other RBs,,,1,',
].join('\n');

const TE_TSV = [
  'Name\tTeam\tTrade Value\tTEP Value',
  'Brock Bowers\tLV\t75\t87',
  'Sam LaPorta\tDET\t30\t36',
].join('\n');

const WR_NO_ALL_OTHER = [
  'Name;Team;Trade Value',
  "Ja'Marr Chase;CIN;95",
].join('\n');

const ARTICLE_HTML = `
<html><body>
<h2>Quarterbacks</h2>
<iframe src="https://datawrapper.dwcdn.net/lg4N3/1/"></iframe>
<h2>Running backs</h2>
<iframe src="https://datawrapper.dwcdn.net/noNIP/1/"></iframe>
<iframe src="https://datawrapper.dwcdn.net/noNIP/1/"></iframe>
<h3>2027 Rookie Pick Values</h3>
<table>
  <tr><th>Pick</th><th>1QB</th><th>SF</th></tr>
  <tr><td>1.01</td><td>75</td><td>76</td></tr>
  <tr><td>1.02</td><td>66</td><td>71</td></tr>
  <tr><td>1.03</td><td>60</td><td>65</td></tr>
  <tr><td>1.12</td><td>30</td><td>31</td></tr>
  <tr><td>Early 2nd</td><td>20</td><td>21</td></tr>
  <tr><td>Mid 2nd</td><td>16</td><td>17</td></tr>
  <tr><td>Late 2nd</td><td>12</td><td>13</td></tr>
  <tr><td>Early 3rd</td><td>8</td><td>9</td></tr>
  <tr><td>Late 3rd</td><td>6</td><td>6</td></tr>
  <tr><td>Round 5+</td><td>1</td><td>1</td></tr>
  <tr><td>Nonsense</td><td>9</td><td>9</td></tr>
  <tr><td>1.04</td><td>-</td><td>-</td></tr>
</table>
<p>Picks for the 2028 draft are below.</p>
<div><table>
  <tr><th>Pick</th><th>1QB</th><th>SF</th></tr>
  <tr><td>1.01 – 1.03</td><td>55</td><td>58</td></tr>
  <tr><td>Early 1st</td><td>45</td><td>48</td></tr>
  <tr><td>Late 1st</td><td>30</td><td>33</td></tr>
  <tr><td>2nd</td><td>14</td><td>15</td></tr>
  <tr><td>All others</td><td>3</td><td>3</td></tr>
</table></div>
<table><tr><th>Player</th><th>Value</th></tr><tr><td>Someone</td><td>5</td></tr></table>
<table><tr><th>Only one row</th></tr></table>
</body></html>`;

const DP_CSV = [
  'player,pos,team,age,draft_year,ecr_1qb,ecr_2qb,ecr_pos,value_1qb,value_2qb,scrape_date,fp_id',
  'Josh Allen,QB,BUF,30,2018,20,1,1,5000,10000,2026-12-08,17298',
  'Jahmyr Gibbs,RB,DET,24,2023,1,3,1,9800,9000,2026-12-08,22978',
  'Brock Bowers,TE,LV,23,2024,5,9,1,8000,7600,2026-12-08,',
  'Some Kicker,K,DAL,30,2015,,,,10,10,2026-12-08,1',
  'Empty Values,WR,DAL,25,2022,,,,,,2026-12-08,2',
  '2027 Pick 1.01,PICK,,,,,,,7000,7400,2026-12-08,',
  '2027 Early 2nd,PICK,,,,,,,2000,2100,2026-12-08,',
  '2028 1st,PICK,,,,,,,4000,4200,2026-12-08,',
  '2028 Mystery,PICK,,,,,,,10,10,2026-12-08,',
  'Pick 3rd,PICK,,,,,,,500,500,2026-12-08,',
].join('\n');

const APP_PLAYERS = [
  { sleeperId: '4984', name: 'Josh Allen', position: 'QB', team: 'BUF' },
  { sleeperId: '9999', name: 'Josh Allen', position: 'LB', team: 'JAX' },
  { sleeperId: '4881', name: 'Lamar Jackson', position: 'QB', team: 'BAL' },
  { sleeperId: '9221', name: 'Jahmyr Gibbs', position: 'RB', team: 'DET' },
  { sleeperId: '8151', name: 'Kenneth Walker', position: 'RB', team: 'SEA' },
  { sleeperId: '11604', name: 'Brock Bowers', position: 'TE', team: 'LV' },
  { sleeperId: 'd1', name: 'Brock Bowers', position: 'TE', team: null, isDevy: true },
  { sleeperId: '7564', name: "Ja'Marr Chase", position: 'WR', team: 'CIN' },
  { sleeperId: 'a1', name: 'Mike Williams', position: 'WR', team: 'NYJ' },
  { sleeperId: 'a2', name: 'Mike Williams', position: 'WR', team: 'PIT' },
  { sleeperId: 'b1', name: 'Twin Name', position: 'RB', team: 'DAL' },
  { sleeperId: 'b2', name: 'Twin Name', position: 'RB', team: 'DAL' },
  { sleeperId: null, name: 'No Id', position: 'WR' },
  null,
];

// ── Basic text helpers ───────────────────────────────────────────────────────

test('cleanCell and toNumber handle blanks, symbols and text', () => {
  assert.equal(src.cleanCell(null), '');
  assert.equal(src.cleanCell('<b>**1.01 &amp; 1.02**</b> &#39;x&#39; — y'), "1.01 & 1.02 'x' - y");
  assert.equal(src.cleanCell('  Josh  Allen​ '), 'Josh Allen');
  assert.equal(src.toNumber('+12'), 12);
  assert.equal(src.toNumber('1,234.5'), 1234.5);
  assert.equal(src.toNumber('-3'), -3);
  assert.equal(src.toNumber('n/a'), null);
  assert.equal(src.toNumber(''), null);
  assert.equal(src.toNumber(7), 7);
});

test('parseDelimited detects tabs, commas and semicolons, quotes and BOM', () => {
  assert.deepEqual(src.parseDelimited('﻿a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(src.parseDelimited('a,b\r\n"x, y","say ""hi"""\r\n'), [['a', 'b'], ['x, y', 'say "hi"']]);
  assert.deepEqual(src.parseDelimited('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(src.parseDelimited(''), []);
  assert.deepEqual(src.parseDelimited('single'), [['single']]);
});

test('normalizePlayerName strips accents, punctuation and suffixes', () => {
  assert.equal(src.normalizePlayerName("Ja'Marr Chase"), 'jamarr chase');
  assert.equal(src.normalizePlayerName('Kenneth Walker III'), 'kenneth walker');
  assert.equal(src.normalizePlayerName('Marvin Harrison Jr.'), 'marvin harrison');
  assert.equal(src.normalizePlayerName('A.J. Brown'), 'aj brown');
  assert.equal(src.normalizePlayerName('Mötley Crüe'), 'motley crue');
  assert.equal(src.normalizePlayerName('Jr Smith'), 'jr smith');
  assert.equal(src.normalizePlayerName(undefined), '');
});

test('normalizeTeam maps common aliases', () => {
  assert.equal(src.normalizeTeam('jac'), 'JAX');
  assert.equal(src.normalizeTeam('WSH'), 'WAS');
  assert.equal(src.normalizeTeam('LA'), 'LAR');
  assert.equal(src.normalizeTeam('BUF'), 'BUF');
  assert.equal(src.normalizeTeam(null), '');
});

// ── Finding the latest monthly chart ─────────────────────────────────────────

test('parseChartSlug reads month and year from the article slug', () => {
  assert.deepEqual(
    src.parseChartSlug('https://www.fantasypros.com/2026/12/fantasy-football-rankings-dynasty-trade-value-chart-december-2026-update/'),
    { month: 12, year: 2026, label: 'December 2026' },
  );
  assert.equal(src.parseChartSlug('https://www.fantasypros.com/nfl/'), null);
  assert.equal(src.parseChartSlug('dynasty-trade-value-chart-smarch-2026-update'), null);
  assert.equal(src.parseChartSlug(null), null);
});

test('canonicalChartUrl keeps only https FantasyPros chart links and drops /amp/', () => {
  assert.equal(
    src.canonicalChartUrl('/2026/12/fantasy-football-rankings-dynasty-trade-value-chart-december-2026-update/amp/'),
    'https://www.fantasypros.com/2026/12/fantasy-football-rankings-dynasty-trade-value-chart-december-2026-update/',
  );
  assert.equal(
    src.canonicalChartUrl('https://www.fantasypros.com/2026/12/fantasy-football-rankings-dynasty-trade-value-chart-december-2026-update'),
    'https://www.fantasypros.com/2026/12/fantasy-football-rankings-dynasty-trade-value-chart-december-2026-update/',
  );
  assert.equal(src.canonicalChartUrl('https://evil.example.com/2026/12/dynasty-trade-value-chart-december-2026-update/'), null);
  assert.equal(src.canonicalChartUrl('http://www.fantasypros.com/2026/12/dynasty-trade-value-chart-december-2026-update/'), null);
  assert.equal(src.canonicalChartUrl('https://www.fantasypros.com/nfl/'), null);
  assert.equal(src.canonicalChartUrl('http://[bad'), null);
});

test('extractChartLinks + pickLatestChart choose the newest month on the index page', () => {
  const links = src.extractChartLinks(INDEX_HTML);
  assert.equal(links.length, 2);
  const latest = src.pickLatestChart(links);
  assert.equal(latest.label, 'December 2026');
  assert.equal(latest.url, 'https://www.fantasypros.com/2026/12/fantasy-football-rankings-dynasty-trade-value-chart-december-2026-update/');
  assert.equal(src.pickLatestChart([]), null);
  assert.equal(src.pickLatestChart(['https://www.fantasypros.com/nfl/']), null);
  assert.equal(src.pickLatestChart(), null);
  assert.deepEqual(src.extractChartLinks(''), []);
});

test('candidateChartUrls guesses this and last month with padded and unpadded folders', () => {
  const urls = src.candidateChartUrls(new Date(Date.UTC(2027, 0, 3)));
  assert.ok(urls.includes('https://www.fantasypros.com/2027/01/fantasy-football-rankings-dynasty-trade-value-chart-january-2027-update/'));
  assert.ok(urls.includes('https://www.fantasypros.com/2026/12/fantasy-football-rankings-dynasty-trade-value-chart-january-2027-update/'));
  assert.ok(urls.includes('https://www.fantasypros.com/2026/12/fantasy-football-rankings-dynasty-trade-value-chart-december-2026-update/'));
  assert.ok(urls.includes('https://www.fantasypros.com/2026/11/fantasy-football-rankings-dynasty-trade-value-chart-december-2026-update/'));
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(src.candidateChartUrls().length > 0);
});

test('chartIsStale allows a week of grace after the month turns', () => {
  const dec = { year: 2026, month: 12 };
  assert.equal(src.chartIsStale(dec, new Date(Date.UTC(2026, 11, 20))), false);
  assert.equal(src.chartIsStale(dec, new Date(Date.UTC(2027, 0, 5))), false);
  assert.equal(src.chartIsStale(dec, new Date(Date.UTC(2027, 0, 10))), true);
  assert.equal(src.chartIsStale({ year: 2026, month: 10 }, new Date(Date.UTC(2026, 11, 2))), true);
  assert.equal(src.chartIsStale(null), true);
  assert.equal(src.chartIsStale({ year: 2026 }), true);
  assert.equal(typeof src.chartIsStale(dec), 'boolean');
});

// ── Parsing the article ──────────────────────────────────────────────────────

test('extractDatawrapperCharts finds each embedded table once', () => {
  const charts = src.extractDatawrapperCharts(ARTICLE_HTML);
  assert.deepEqual(charts.map(c => c.id), ['lg4N3', 'noNIP']);
  assert.equal(charts[0].datasetUrl, 'https://datawrapper.dwcdn.net/lg4N3/1/dataset.csv');
  assert.deepEqual(src.extractDatawrapperCharts(null), []);
});

test('parseFpPositionTable reads QB tables with superflex values', () => {
  const qb = src.parseFpPositionTable(QB_TSV);
  assert.equal(qb.position, 'QB');
  assert.equal(qb.players.length, 2);
  assert.deepEqual(qb.players[0], {
    name: 'Josh Allen', team: 'BUF', age: 30, value: 51, sfValue: 100, tepValue: null, rank: 1, position: 'QB',
  });
  assert.deepEqual(qb.allOther, { value: 1, sfValue: 2, tepValue: null });
});

test('parseFpPositionTable reads RB, TE and hinted tables and skips bad rows', () => {
  const rb = src.parseFpPositionTable(RB_CSV);
  assert.equal(rb.position, 'RB');
  assert.deepEqual(rb.players.map(p => p.name), ['Jahmyr Gibbs', 'Kenneth Walker III']);
  assert.equal(rb.players[1].rank, 2);

  const te = src.parseFpPositionTable(TE_TSV);
  assert.equal(te.position, 'TE');
  assert.equal(te.players[0].tepValue, 87);
  assert.equal(te.players[1].rank, 2);
  assert.equal(te.allOther, null);

  assert.equal(src.parseFpPositionTable(WR_NO_ALL_OTHER), null);
  const wr = src.parseFpPositionTable(WR_NO_ALL_OTHER, 'WR');
  assert.equal(wr.players[0].position, 'WR');
  assert.equal(wr.players[0].age, null);

  const qbNoAllOther = src.parseFpPositionTable('Name\tTrade Value\tSF Value\nJoe Burrow\t40\t80');
  assert.equal(qbNoAllOther.position, 'QB');
  assert.equal(qbNoAllOther.players[0].team, null);

  assert.equal(src.parseFpPositionTable('Name\tTrade Value'), null);
  assert.equal(src.parseFpPositionTable('Foo\tBar\n1\t2'), null);
  assert.equal(src.parseFpPositionTable('Name\tTrade Value\n\tAll Other WRs\t1'), null);
});

test('parseFpPickTables reads both draft years from the article', () => {
  const tables = src.parseFpPickTables(ARTICLE_HTML);
  assert.equal(tables.length, 2);
  assert.equal(tables[0].year, 2027);
  assert.equal(tables[1].year, 2028);
  assert.deepEqual(tables[0].picks[0], { label: '1.01', value1qb: 75, valueSf: 76 });
  assert.ok(!tables[0].picks.some(p => p.label === 'Nonsense' || p.label === '1.04'));
  assert.equal(tables[1].picks[0].label, '1.01 - 1.03');
  assert.deepEqual(src.parseFpPickTables(''), []);
});

test('parseFpPickTables handles a single-format table and a caption year', () => {
  const html = '<table><caption>Draft picks 2029</caption><tr><th>Pick</th><th>SF</th></tr><tr><td>1.01</td><td>60</td></tr></table>'
    + '<table><tr><th>Pick</th><th>1QB</th></tr><tr><td>1.01</td><td>50</td></tr></table>';
  const tables = src.parseFpPickTables(html);
  assert.equal(tables[0].year, 2029);
  assert.deepEqual(tables[0].picks[0], { label: '1.01', value1qb: null, valueSf: 60 });
  assert.equal(tables[1].year, null);
});

// ── Pick labels and lookups ──────────────────────────────────────────────────

test('parsePickLabel understands every label style on the chart', () => {
  assert.deepEqual(src.parsePickLabel('1.01'), { type: 'slot', round: 1, slot: 1 });
  assert.deepEqual(src.parsePickLabel('2027 Pick 2.10'), { type: 'slot', round: 2, slot: 10 });
  assert.deepEqual(src.parsePickLabel('1.01 – 1.03'), { type: 'range', fromRound: 1, fromSlot: 1, toRound: 1, toSlot: 3 });
  assert.deepEqual(src.parsePickLabel('Early 2nd'), { type: 'tier', round: 2, tier: 'early' });
  assert.deepEqual(src.parsePickLabel('Middle 1st'), { type: 'tier', round: 1, tier: 'mid' });
  assert.deepEqual(src.parsePickLabel('Round 5+'), { type: 'roundPlus', round: 5 });
  assert.deepEqual(src.parsePickLabel('4th+'), { type: 'roundPlus', round: 4 });
  assert.deepEqual(src.parsePickLabel('3rd Round'), { type: 'round', round: 3 });
  assert.deepEqual(src.parsePickLabel('Round 2'), { type: 'round', round: 2 });
  assert.deepEqual(src.parsePickLabel('All Others'), { type: 'rest' });
  assert.equal(src.parsePickLabel('Josh Allen'), null);
});

test('slot helpers scale league sizes onto the 12-team chart', () => {
  assert.equal(src.scaleSlotToTwelve(1, 10), 1);
  assert.equal(src.scaleSlotToTwelve(10, 10), 12);
  assert.equal(src.scaleSlotToTwelve(7, 14), 6);
  assert.equal(src.scaleSlotToTwelve(3), 3);
  assert.equal(src.scaleSlotToTwelve(3, 0), 3);
  assert.equal(src.tierForSlot(2), 'early');
  assert.equal(src.tierForSlot(6), 'mid');
  assert.equal(src.tierForSlot(11), 'late');
  assert.equal(src.tierForSlot(4, 'x'), 'early');
  assert.deepEqual(src.overallToRoundSlot(15), { round: 2, slot: 3 });
  assert.deepEqual(src.overallToRoundSlot(11, 10), { round: 2, slot: 1 });
  assert.deepEqual(src.overallToRoundSlot(1, 0), { round: 1, slot: 1 });
});

test('lookupPickValue walks exact slot, range, tier, round, round+ and rest', () => {
  const [y2027, y2028] = src.parseFpPickTables(ARTICLE_HTML);
  const p = y2027.picks;
  assert.equal(src.lookupPickValue(p, { round: 1, slot: 1 }), 75);
  assert.equal(src.lookupPickValue(p, { round: 1, slot: 1 }, 'sf'), 76);
  assert.equal(src.lookupPickValue(p, { round: 1, slot: 10, teams: 10 }), 30); // 10-team 1.10 -> 12-team 1.12
  assert.equal(src.lookupPickValue(p, { round: 2, slot: 2 }), 20);
  assert.equal(src.lookupPickValue(p, { round: 2, slot: 6 }), 16);
  assert.equal(src.lookupPickValue(p, { round: 3, slot: 6 }), 7); // mid = average of early and late
  assert.equal(src.lookupPickValue(p, { round: 3, tier: 'early' }), 8);
  assert.equal(src.lookupPickValue(p, { round: 5, slot: 3 }), 1);
  assert.equal(src.lookupPickValue(p, { round: 1, slot: 7 }), null); // 1.07 isn't listed; no tier or round rows for round 1

  const q = y2028.picks;
  assert.equal(src.lookupPickValue(q, { round: 1, slot: 2 }), 55);
  assert.equal(src.lookupPickValue(q, { round: 1, tier: 'late' }), 30);
  assert.equal(src.lookupPickValue(q, { round: 1, tier: 'mid' }), 37.5);
  assert.equal(src.lookupPickValue(q, { round: 2 }), 14);
  assert.equal(src.lookupPickValue(q, { round: 3 }), 3);

  const onlyEarly = [{ label: 'Early 1st', value1qb: 40, valueSf: 44 }];
  assert.equal(src.lookupPickValue(onlyEarly, { round: 1, tier: 'late' }), 40);
  assert.equal(src.lookupPickValue(onlyEarly, { round: 1, tier: 'mid' }, 'sf'), 44);
  const onlyLate = [{ label: 'Late 1st', value1qb: 20, valueSf: null }];
  assert.equal(src.lookupPickValue(onlyLate, { round: 1, tier: 'early' }, 'sf'), 20);
  assert.equal(src.lookupPickValue([], { round: 1, slot: 1 }), null);
  assert.equal(src.lookupPickValue(undefined, { round: 1 }), null);
});

// ── DynastyProcess ───────────────────────────────────────────────────────────

test('parseDynastyProcessCsv reads players and pick rows', () => {
  const parsed = src.parseDynastyProcessCsv(DP_CSV);
  assert.equal(parsed.scrapeDate, '2026-12-08');
  assert.deepEqual(parsed.players.map(p => p.name), ['Josh Allen', 'Jahmyr Gibbs', 'Brock Bowers']);
  assert.deepEqual(parsed.players[0], {
    name: 'Josh Allen', position: 'QB', team: 'BUF', age: 30, value1qb: 5000, value2qb: 10000, fpId: '17298',
  });
  assert.equal(parsed.players[2].fpId, null);
  assert.deepEqual(parsed.picks, [
    { year: 2027, label: '1.01', value1qb: 7000, valueSf: 7400 },
    { year: 2027, label: 'Early 2nd', value1qb: 2000, valueSf: 2100 },
    { year: 2028, label: '1st', value1qb: 4000, valueSf: 4200 },
    { year: null, label: '3rd', value1qb: 500, valueSf: 500 },
  ]);
  const grouped = src.groupPicksByYear(parsed.picks);
  assert.deepEqual(grouped.map(g => g.year), [2027, 2028, null]);
  assert.equal(grouped[0].picks.length, 2);
  assert.deepEqual(src.groupPicksByYear(), []);
});

test('parseDynastyProcessCsv handles minimal columns and rejects bad files', () => {
  const minimal = src.parseDynastyProcessCsv('player,pos,value_1qb,value_2qb\nJosh Allen,QB,5000,10000');
  assert.deepEqual(minimal.players[0], {
    name: 'Josh Allen', position: 'QB', team: null, age: null, value1qb: 5000, value2qb: 10000, fpId: null,
  });
  assert.equal(minimal.scrapeDate, null);
  assert.throws(() => src.parseDynastyProcessCsv(''), /empty/);
  assert.throws(() => src.parseDynastyProcessCsv('player,pos\nA,QB'), /missing expected columns/);
  assert.throws(() => src.parseDynastyProcessCsv('player,pos,value_1qb,value_2qb\nA,K,1,1'), /no player rows/);
});

// ── Matching ─────────────────────────────────────────────────────────────────

test('matchRowsToPlayers matches by name and position and never guesses', () => {
  const rows = [
    { name: 'Josh Allen', position: 'QB', team: 'BUF' },
    { name: 'Kenneth Walker III', position: 'RB', team: 'SEA' },
    { name: 'Brock Bowers', position: 'TE', team: 'LV' },
    { name: "Ja'Marr Chase", position: 'WR', team: 'CIN' },
    { name: 'Mike Williams', position: 'WR', team: 'PIT' },
    { name: 'Mike Williams', position: 'WR', team: null },
    { name: 'Twin Name', position: 'RB', team: 'DAL' },
    { name: 'Unknown Rookie', position: 'WR', team: 'NYG' },
  ];
  const { matched, unmatched, ambiguous } = src.matchRowsToPlayers(rows, APP_PLAYERS);
  assert.deepEqual(matched.map(m => [m.name, m.sleeperId]), [
    ['Josh Allen', '4984'],
    ['Kenneth Walker III', '8151'],
    ['Brock Bowers', '11604'],
    ["Ja'Marr Chase", '7564'],
    ['Mike Williams', 'a2'],
  ]);
  assert.deepEqual(ambiguous.map(a => [a.name, a.candidates]), [
    ['Mike Williams', ['a1', 'a2']],
    ['Twin Name', ['b1', 'b2']],
  ]);
  assert.deepEqual(unmatched, [{ name: 'Unknown Rookie', position: 'WR', team: 'NYG' }]);
  assert.deepEqual(src.matchRowsToPlayers(), { matched: [], unmatched: [], ambiguous: [] });
});

test('matchRowsToPlayers treats several records with one Sleeper ID as one player', () => {
  const players = [
    // a seeded rookie record that later got the same Sleeper ID as the Sleeper import
    { sleeperId: '12500', name: 'Rookie Runner', position: 'RB', team: 'NYG' },
    { sleeperId: '12500', name: 'Rookie Runner', position: 'RB', team: 'NYG', isDevy: false },
    // an old devy record with the same Sleeper ID and no team
    { sleeperId: '12600', name: 'Former Devy', position: 'WR', team: null, isDevy: true },
    { sleeperId: '12600', name: 'Former Devy', position: 'WR', team: 'CHI' },
    // two different Sleeper IDs, one with a stale duplicate record
    { sleeperId: 'c1', name: 'Same Name', position: 'TE', team: 'KC' },
    { sleeperId: 'c1', name: 'Same Name', position: 'TE', team: null },
    { sleeperId: 'c2', name: 'Same Name', position: 'TE', team: 'MIA' },
    // two different Sleeper IDs on the same team stay ambiguous
    { sleeperId: 'e1', name: 'Real Twin', position: 'QB', team: 'DAL' },
    { sleeperId: 'e2', name: 'Real Twin', position: 'QB', team: 'DAL' },
    { sleeperId: 'e2', name: 'Real Twin', position: 'QB', team: 'DAL' },
  ];
  const rows = [
    { name: 'Rookie Runner', position: 'RB', team: 'NYG' },
    { name: 'Former Devy', position: 'WR', team: 'CHI' },
    { name: 'Former Devy', position: 'WR', team: null },
    { name: 'Same Name', position: 'TE', team: 'KC' },
    { name: 'Same Name', position: 'TE', team: 'NYJ' },
    { name: 'Real Twin', position: 'QB', team: 'DAL' },
  ];
  const { matched, unmatched, ambiguous } = src.matchRowsToPlayers(rows, players);
  assert.deepEqual(matched.map(m => [m.name, m.team, m.sleeperId]), [
    ['Rookie Runner', 'NYG', '12500'],
    ['Former Devy', 'CHI', '12600'],
    ['Former Devy', null, '12600'],
    ['Same Name', 'KC', 'c1'],
  ]);
  assert.deepEqual(ambiguous.map(a => [a.name, a.team, a.candidates]), [
    ['Same Name', 'NYJ', ['c1', 'c2']],
    ['Real Twin', 'DAL', ['e1', 'e2']],
  ]);
  assert.deepEqual(unmatched, []);
});

test('parseDynastyProcessIds and buildKnownSleeperIds read real Sleeper IDs', () => {
  const csv = [
    'mfl_id,sleeper_id,name,merge_name,position,team',
    '1,12526,Tetairoa McMillan,tetairoa mcmillan,WR,CAR',
    '2,NA,No Sleeper,no sleeper,WR,CAR',
    '3,9999,Some Kicker,some kicker,PK,CAR',
    '4,,Blank Id,blank id,RB,CAR',
    '5,4984,Josh Allen,josh allen,QB,BUF',
  ].join('\n');
  const rows = src.parseDynastyProcessIds(csv);
  assert.deepEqual(rows, [
    { name: 'Tetairoa McMillan', position: 'WR', sleeperId: '12526' },
    { name: 'Josh Allen', position: 'QB', sleeperId: '4984' },
  ]);
  const known = src.buildKnownSleeperIds(rows);
  assert.deepEqual([...known.get('tetairoa mcmillan|WR')], ['12526']);
  assert.equal(src.buildKnownSleeperIds().size, 0);
  assert.throws(() => src.parseDynastyProcessIds('name,position'), /empty/);
  assert.throws(() => src.parseDynastyProcessIds('name,position\nA,WR'), /missing expected columns/);
});

test('matchRowsToPlayers uses known Sleeper IDs to rule out a record with a wrong ID', () => {
  const players = [
    { sleeperId: '11641', name: 'Tetairoa McMillan', position: 'WR', team: 'CAR' }, // seed record, wrong ID
    { sleeperId: '12526', name: 'Tetairoa McMillan', position: 'WR', team: 'CAR' },
    { sleeperId: 'e1', name: 'Real Twin', position: 'QB', team: 'DAL' },
    { sleeperId: 'e2', name: 'Real Twin', position: 'QB', team: 'DAL' },
    { sleeperId: 'g1', name: 'Gone Twin', position: 'RB', team: 'DAL' },
    { sleeperId: 'g2', name: 'Gone Twin', position: 'RB', team: 'DAL' },
  ];
  const knownIds = src.buildKnownSleeperIds([
    { name: 'Tetairoa McMillan', position: 'WR', sleeperId: '12526' },
    { name: 'Real Twin', position: 'QB', sleeperId: 'e1' },
    { name: 'Real Twin', position: 'QB', sleeperId: 'e2' },
    { name: 'Gone Twin', position: 'RB', sleeperId: 'zz' },
  ]);
  const rows = [
    { name: 'Tetairoa McMillan', position: 'WR', team: 'CAR' },
    { name: 'Real Twin', position: 'QB', team: 'DAL' },
    { name: 'Gone Twin', position: 'RB', team: 'DAL' },
  ];
  const withIds = src.matchRowsToPlayers(rows, players, { knownIds });
  assert.deepEqual(withIds.matched.map(m => [m.name, m.sleeperId]), [['Tetairoa McMillan', '12526']]);
  assert.deepEqual(withIds.ambiguous.map(a => a.name), ['Real Twin', 'Gone Twin']);
  const withoutIds = src.matchRowsToPlayers(rows, players);
  assert.deepEqual(withoutIds.ambiguous.map(a => a.name), ['Tetairoa McMillan', 'Real Twin', 'Gone Twin']);
});

test('sourceMeta lists a sample of ambiguous rows', () => {
  const meta = src.sourceMeta({ players: [{}], ambiguous: [{ name: 'Real Twin', position: 'QB' }] }, { kind: 'dynastyprocess' });
  assert.deepEqual(meta.ambiguousSample, ['Real Twin (QB)']);
  assert.equal(meta.ambiguousCount, 1);
});

// ── League settings and valuation ────────────────────────────────────────────

test('leagueValueSettings reads superflex, TE premium and team count', () => {
  assert.deepEqual(src.leagueValueSettings({}), { superflex: false, tePremium: 0, teams: 12, format: '1qb', label: '12-team, 1QB' });
  assert.deepEqual(src.leagueValueSettings(), { superflex: false, tePremium: 0, teams: 12, format: '1qb', label: '12-team, 1QB' });
  const sf = src.leagueValueSettings({
    rosterPositions: ['QB', 'RB', 'SUPER_FLEX'], scoringSettings: { bonus_rec_te: 0.5 }, totalRosters: 10,
  });
  assert.deepEqual(sf, { superflex: true, tePremium: 0.5, teams: 10, format: 'sf', label: '10-team, Superflex, TE premium +0.5' });
  assert.equal(src.leagueValueSettings({ rosterPositions: ['QB', 'QB'] }).superflex, true);
  assert.equal(src.leagueValueSettings({ isSuperFlex: true }).superflex, true);
});

test('fpEntryValue and dpEntryValue pick the right column for the format', () => {
  const sf = { superflex: true, tePremium: 0 };
  const tep = { superflex: false, tePremium: 1 };
  assert.equal(src.fpEntryValue({ position: 'QB', value: 51, sfValue: 100 }, sf), 100);
  assert.equal(src.fpEntryValue({ position: 'QB', value: 51, sfValue: null }, sf), 51);
  assert.equal(src.fpEntryValue({ position: 'QB', value: 51, sfValue: 100 }, tep), 51);
  assert.equal(src.fpEntryValue({ position: 'TE', value: 75, tepValue: 87 }, tep), 87);
  assert.equal(src.fpEntryValue({ position: 'TE', value: 75 }, tep), 75);
  assert.equal(src.fpEntryValue({ position: 'RB', value: 91 }), 91);
  assert.equal(src.fpEntryValue(null, sf), null);
  assert.equal(src.dpEntryValue({ value1qb: 5000, value2qb: 10000 }, sf), 10000);
  assert.equal(src.dpEntryValue({ value1qb: 5000, value2qb: 10000 }, tep), 5000);
  assert.equal(src.dpEntryValue({ value1qb: null, value2qb: 10000 }), 10000);
  assert.equal(src.dpEntryValue({ value1qb: 5000, value2qb: null }, sf), 5000);
  assert.equal(src.dpEntryValue(null), null);
});

function sampleContext(settings) {
  const fpSnapshot = {
    label: 'December 2026',
    players: [
      { sleeperId: '4984', name: 'Josh Allen', position: 'QB', value: 51, sfValue: 100 },
      { sleeperId: '9221', name: 'Jahmyr Gibbs', position: 'RB', value: 91, sfValue: null },
      { sleeperId: '11604', name: 'Brock Bowers', position: 'TE', value: 75, tepValue: 87 },
      { name: 'Unmatched Guy', position: 'WR', value: 10 },
    ],
    picks: src.parseFpPickTables(ARTICLE_HTML),
  };
  const dpSnapshot = {
    label: 'Week of 2026-12-08',
    players: [
      { sleeperId: '4984', name: 'Josh Allen', position: 'QB', value1qb: 5000, value2qb: 10000 },
      { sleeperId: '9221', name: 'Jahmyr Gibbs', position: 'RB', value1qb: 9800, value2qb: 9000 },
      { sleeperId: '7564', name: "Ja'Marr Chase", position: 'WR', value1qb: 9000, value2qb: 8500 },
      { name: 'No Id', position: 'WR', value1qb: 10, value2qb: 10 },
    ],
    picks: [],
  };
  return src.buildValueContext({ fpSnapshot, dpSnapshot, settings });
}

test('buildValueContext indexes matched players and works with nothing loaded', () => {
  const ctx = sampleContext(src.leagueValueSettings({ isSuperFlex: true }));
  assert.equal(ctx.fpMap.size, 3);
  assert.equal(ctx.dpMap.size, 3);
  assert.deepEqual(ctx.tops, { fantasypros: 100, dynastyprocess: 10000 });
  assert.deepEqual(ctx.labels, { fantasypros: 'December 2026', dynastyprocess: 'Week of 2026-12-08' });

  const empty = src.buildValueContext();
  assert.equal(empty.fpMap.size, 0);
  assert.deepEqual(empty.tops, { fantasypros: 0, dynastyprocess: 0 });
  assert.equal(empty.settings.format, '1qb');
});

test('compareSources flags sites that disagree by 15+ points of their top player', () => {
  const tops = { fantasypros: 100, dynastyprocess: 10000 };
  const close = src.compareSources({ fantasypros: 90, dynastyprocess: 9000 }, tops);
  assert.equal(close.flagged, false);
  assert.equal(close.note, null);
  const wide = src.compareSources({ fantasypros: 91, dynastyprocess: 6000, ktc: 8000 }, { ...tops, ktc: 10000 });
  assert.equal(wide.flagged, true);
  assert.equal(wide.high, 'fantasypros');
  assert.equal(wide.low, 'dynastyprocess');
  assert.equal(wide.spread, 31);
  assert.equal(wide.note, "FantasyPros values this player 31 pts higher than DynastyProcess (as % of each site's top player)");
  const single = src.compareSources({ fantasypros: 50 }, tops);
  assert.equal(single.flagged, false);
  assert.deepEqual(src.compareSources(), { pct: {}, spread: 0, flagged: false, high: null, low: null, note: null });
  assert.deepEqual(src.compareSources({ fantasypros: 50 }, { fantasypros: 0 }).pct, {});
});

test('resolvePlayerValues uses the league format, then DynastyProcess, and reports differences', () => {
  const sfCtx = sampleContext(src.leagueValueSettings({ isSuperFlex: true }));
  const allenSf = src.resolvePlayerValues({ sleeperId: '4984', ktcValue: 9900 }, sfCtx);
  assert.equal(allenSf.primary, 100);
  assert.equal(allenSf.primarySource, 'fantasypros');
  // A stored legacy KTC value is never read.
  assert.deepEqual(allenSf.raw, { fantasypros: 100, dynastyprocess: 10000 });
  assert.equal(allenSf.comparison.flagged, false);

  const oneQbCtx = sampleContext(src.leagueValueSettings({}));
  const allen1qb = src.resolvePlayerValues({ sleeperId: '4984' }, oneQbCtx);
  assert.equal(allen1qb.primary, 51);

  const tepCtx = sampleContext(src.leagueValueSettings({ scoringSettings: { bonus_rec_te: 0.5 } }));
  assert.equal(src.resolvePlayerValues({ sleeperId: '11604' }, tepCtx).primary, 87);

  // Chase isn't on the FantasyPros sample, so DynastyProcess is converted onto the FP scale.
  const chase = src.resolvePlayerValues({ sleeperId: '7564' }, oneQbCtx);
  assert.equal(chase.primarySource, 'dynastyprocess');
  assert.equal(chase.primary, Math.round((9000 / 9800) * 91));

  const unknown = src.resolvePlayerValues({ sleeperId: 'nobody', ktcValue: 0 }, oneQbCtx);
  assert.equal(unknown.primary, null);
  assert.equal(src.resolvePlayerValues(null, oneQbCtx).primary, null);
  assert.equal(src.resolvePlayerValues({ sleeperId: '4984' }, null).primary, null);

  const dpOnly = src.buildValueContext({
    dpSnapshot: { players: [{ sleeperId: '1', value1qb: 100, value2qb: 100 }] },
  });
  assert.equal(src.resolvePlayerValues({ sleeperId: '1' }, dpOnly).primary, null);
  assert.equal(src.resolvePlayerValues({}, dpOnly).primary, null);
});

test('resolvePickValue and futurePickOptions read the chart pick tables', () => {
  const ctx = sampleContext(src.leagueValueSettings({ isSuperFlex: true }));
  assert.equal(src.resolvePickValue(ctx, 1, 12), 76);
  assert.equal(src.resolvePickValue(ctx, 14), 21);
  assert.equal(src.resolvePickValue(ctx, 0, 12), null);
  assert.equal(src.resolvePickValue(null, 1, 12), null);
  assert.equal(src.resolvePickValue(src.buildValueContext(), 1, 12), null);

  const options = src.futurePickOptions(ctx);
  assert.ok(options.length > 0);
  assert.ok(options.every(o => o.label.startsWith('2028 ')));
  for (let i = 1; i < options.length; i += 1) assert.ok(options[i].fpValue >= options[i - 1].fpValue);
  assert.ok(options.some(o => o.label === '2028 1st (Early)' && o.fpValue === 58));
  assert.deepEqual(src.futurePickOptions(null), []);
  assert.deepEqual(src.futurePickOptions(src.buildValueContext()), []);

  const noYear = src.buildValueContext({
    fpSnapshot: { players: [], picks: [{ year: 2027, picks: [] }, { year: null, picks: [{ label: '1st', value1qb: 20 }] }] },
  });
  assert.equal(src.futurePickOptions(noYear)[0].label, 'Future 1st (Early)');
  const deepRounds = src.buildValueContext({
    fpSnapshot: { players: [], picks: [{ year: 2027, picks: [] }, { year: 2028, picks: [{ label: 'All others', value1qb: 2 }] }] },
  });
  assert.ok(src.futurePickOptions(deepRounds).some(o => o.label === '2028 4th (Late)'));
});

test('sourceMeta summarises a stored snapshot for the UI', () => {
  const now = new Date(Date.UTC(2026, 11, 12));
  assert.deepEqual(src.sourceMeta(null), { available: false });
  const meta = src.sourceMeta({
    label: 'December 2026', year: 2026, month: 12, sourceUrl: 'https://www.fantasypros.com/x/',
    fetchedAt: now, checkedAt: now, lastError: null,
    players: [{}], matchedCount: 1,
    unmatched: [{ name: 'Unknown Rookie', position: 'WR' }], ambiguous: [{}, {}],
  }, { now, kind: 'fantasypros' });
  assert.equal(meta.available, true);
  assert.equal(meta.stale, false);
  assert.equal(meta.unmatchedCount, 1);
  assert.equal(meta.ambiguousCount, 2);
  assert.deepEqual(meta.unmatchedSample, ['Unknown Rookie (WR)']);
  const bare = src.sourceMeta({ players: [] }, { kind: 'dynastyprocess' });
  assert.equal(bare.available, false);
  assert.equal(bare.stale, false);
  assert.equal(bare.matchedCount, 0);
  assert.equal(bare.label, null);
  assert.equal(src.sourceMeta({}).available, false);
});

test('marketValues puts every charted player on one 0-10,000 scale, FantasyPros first', () => {
  const fpSnapshot = { players: [
    { sleeperId: 'a', name: 'A', position: 'QB', value: 100, valueSf: 100 },
    { sleeperId: 'b', name: 'B', position: 'RB', value: 50, valueSf: 50 },
    { name: 'No Id', position: 'WR', value: 90, valueSf: 90 },
  ] };
  const dpSnapshot = { players: [
    { sleeperId: 'a', value1qb: 1000, value2qb: 10000 },
    { sleeperId: 'c', value1qb: 2000, value2qb: 2500 },
    { sleeperId: 'd', value1qb: 0, value2qb: 0 },
  ] };
  const rows = src.marketValues(fpSnapshot, dpSnapshot);
  assert.equal(src.MARKET_SCALE, 10000);
  assert.deepEqual(rows.map(r => [r.sleeperId, r.value, r.source, r.rank]), [
    ['a', 10000, 'fantasypros', 1],
    ['b', 5000, 'fantasypros', 2],
    ['c', 2500, 'dynastyprocess', 3],
  ]);
  assert.deepEqual(src.marketValues(), []);
});
