const test = require('node:test');
const assert = require('node:assert/strict');

const { buildTeamReport, loadRosters, loadProjections, pickRecord, weekLabel } = require('../src/services/teamReportService');

const players = [
  { sleeperId: '1', name: 'My QB', position: 'QB', val: 50 },
  { sleeperId: '2', name: 'My TE', position: 'TE', val: 5 },
  { sleeperId: '3', name: 'My WR', position: 'WR', val: 30 },
  { sleeperId: '4', name: 'Bench WR', position: 'WR', val: 20 },
  { sleeperId: '11', name: 'Their QB', position: 'QB', val: 45 },
  { sleeperId: '12', name: 'Their TE', position: 'TE', val: 22 },
  { sleeperId: '13', name: 'Their WR', position: 'WR', val: 10 },
  { sleeperId: '21', name: 'Third QB', position: 'QB', val: 40 },
  { sleeperId: '22', name: 'Third TE', position: 'TE', val: 18 },
  { sleeperId: '23', name: 'Third WR', position: 'WR', val: 25 },
  { sleeperId: '23', name: 'Third WR (devy copy)', position: 'WR', isDevy: true, val: 1 },
  { sleeperId: '24', name: 'Taxi TE', position: 'TE', val: 30 },
];
const Player = { find: q => ({ select: () => ({ lean: async () => players.filter(p => q.sleeperId.$in.includes(p.sleeperId)) }) }) };
const pts = { 1: 20, 2: 3, 3: 14, 4: 9, 11: 18, 12: 13, 13: 6, 21: 19, 22: 11, 23: 12, 24: 8 };
const week = Object.fromEntries(Object.entries(pts).map(([id, p]) => [id, { pts_ppr: p, rec: p }]));

function sleeperStub({ live = true, state = { season: '2026', week: 14, season_type: 'regular' } } = {}) {
  return {
    getRosters: async () => {
      if (live === 'throw') throw new Error('down');
      if (!live) return [];
      return [
        { roster_id: 1, owner_id: 'me', players: ['1', '2', '3', '4'], taxi: null, reserve: null },
        { roster_id: 2, owner_id: 'p', players: ['11', '12', '13'], taxi: [], reserve: [] },
        { roster_id: 3, owner_id: 'q', players: ['21', '22', '23', '24', '999'], taxi: ['24'] },
      ];
    },
    getNflState: async () => {
      if (state === 'throw') throw new Error('state down');
      return state;
    },
    getWeekProjections: async () => week,
  };
}

const league = {
  sleeperId: 'L1',
  name: 'Test League',
  rosterPositions: ['QB', 'WR', 'TE', 'K', 'BN'],
  scoringSettings: { rec: 1 },
  rosters: [
    { rosterId: 1, ownerId: 'me', ownerUsername: 'Nic', winWindowLabel: 'Contending', playerIds: ['1', '2', '3', '4'] },
    { rosterId: 2, ownerId: 'p', ownerTeamName: 'Partner FC', winWindowLabel: 'Rebuilding', playerIds: ['11', '12', '13'] },
    { rosterId: 3, ownerId: 'q', playerIds: ['21', '22', '23'], allPlayerIds: ['21', '22', '23', '24'], taxiPlayerIds: ['24'] },
  ],
};

const opts = (extra = {}) => ({
  league,
  sleeperId: 'me',
  valueOf: p => p.val,
  assetOf: p => ({ type: 'player', label: `${p.name} (${p.position})`, fpValue: p.val, comparison: p.sleeperId === '12' ? { flagged: true } : null }),
  valueNotesFor: assets => assets.filter(a => a.comparison && a.comparison.flagged).map(a => `${a.label}: sites disagree`),
  pickForGap: gap => ({ label: 'pick', fpValue: gap }),
  valueSettings: '1QB',
  ...extra,
});

test('now mode scores by projections and finds the weak TE', async () => {
  const report = await buildTeamReport(opts(), { sleeper: sleeperStub(), Player });
  assert.equal(report.mode, 'now');
  assert.equal(report.unit, 'pts/wk');
  assert.equal(report.rosterSource, 'live');
  assert.deepEqual(report.ignoredSlots, ['K']);
  assert.match(report.scoreLabel, /weeks 14-16/);
  assert.equal(report.weakSpots[0].key, 'TE');
  assert.equal(report.weakSpots[0].severity, undefined);
  assert.equal(report.lineup.find(l => l.key === 'TE').player.name, 'My TE');
  const idea = report.ideas.find(i => i.getAssets[0].label.startsWith('Their TE'));
  assert.ok(idea);
  assert.equal(idea.partner.username, 'Partner FC');
  assert.equal(idea.partner.winWindow, 'Rebuilding');
  assert.deepEqual(idea.valueNotes, ['Their TE (TE): sites disagree']);
  assert.ok(report.strengths.some(s => s.key === 'QB'));
});

test('dynasty mode counts taxi players and uses value', async () => {
  const report = await buildTeamReport(opts({ mode: 'dynasty' }), { sleeper: sleeperStub(), Player });
  assert.equal(report.mode, 'dynasty');
  assert.equal(report.unit, 'value');
  assert.equal(report.note, null);
  assert.match(report.scoreLabel, /Dynasty trade value/);
});

test('now mode falls back to dynasty when projections are missing', async () => {
  const off = await buildTeamReport(opts(), { sleeper: sleeperStub({ state: { season_type: 'off' } }), Player });
  assert.equal(off.requestedMode, 'now');
  assert.equal(off.mode, 'dynasty');
  assert.match(off.note, /projections aren't available/);
  const given = await buildTeamReport(opts({ projections: null }), { sleeper: sleeperStub(), Player });
  assert.equal(given.mode, 'dynasty');
});

test('falls back to saved rosters and reports missing teams', async () => {
  const saved = await buildTeamReport(opts(), { sleeper: sleeperStub({ live: 'throw' }), Player });
  assert.equal(saved.rosterSource, 'saved');
  const missing = await buildTeamReport(opts({ sleeperId: 'ghost' }), { sleeper: sleeperStub(), Player });
  assert.match(missing.error, /roster was not found/);
  const noSlots = await buildTeamReport(opts({ league: { ...league, rosterPositions: ['K', 'DEF'] } }), { sleeper: sleeperStub(), Player });
  assert.match(noSlots.error, /no QB, RB, WR or TE/);
});

test('loadRosters uses saved copies when live rosters are empty', async () => {
  const { source, rosters } = await loadRosters({ sleeperId: 'L1', rosters: league.rosters }, sleeperStub({ live: false }));
  assert.equal(source, 'saved');
  assert.deepEqual(rosters[2].playerIds, ['21', '22', '23', '24']);
  assert.deepEqual(rosters[2].inactiveIds, ['24']);
  assert.equal(rosters[2].username, 'Team 3');
  const live = await loadRosters({ sleeperId: 'L1' }, sleeperStub());
  assert.equal(live.rosters[0].username, 'Team 1');
  assert.deepEqual(live.rosters[2].inactiveIds, ['24']);
  const none = await loadRosters({ sleeperId: 'L1' }, sleeperStub({ live: false }));
  assert.deepEqual(none.rosters, []);
});

test('loadProjections reads up to three regular-season weeks', async () => {
  const p = await loadProjections(sleeperStub({ state: { season: '2026', week: 17, season_type: 'regular' } }));
  assert.deepEqual(p.weeks, [17, 18]);
  assert.equal(await loadProjections(sleeperStub({ state: 'throw' })), null);
  assert.equal(await loadProjections(sleeperStub({ state: null })), null);
  const empty = { ...sleeperStub(), getWeekProjections: async () => ({}) };
  assert.equal(await loadProjections(empty), null);
  const noWeek = await loadProjections(sleeperStub({ state: { season: '2026', season_type: 'regular' } }));
  assert.deepEqual(noWeek.weeks, [1, 2, 3]);
});

test('helpers', () => {
  assert.equal(pickRecord([{ position: 'WR', isDevy: true, n: 1 }, { position: 'WR', n: 2 }]).n, 2);
  assert.equal(pickRecord([{ position: 'WR', isDevy: true, n: 1 }]).n, 1);
  assert.equal(pickRecord([{ position: 'K' }]), null);
  assert.equal(pickRecord(), null);
  assert.equal(weekLabel([5]), 'week 5');
  assert.equal(weekLabel([5, 6]), 'weeks 5-6');
});
