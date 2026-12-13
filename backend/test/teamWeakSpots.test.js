const test = require('node:test');
const assert = require('node:assert/strict');

const tw = require('../src/utils/teamWeakSpots');

// pts = projected points per week, val = trade value
const P = (id, position, pts, val, age = 27) => ({ sleeperId: String(id), name: `${position}${id}`, position, pts, val, age });
const scoreOf = p => p.pts;
const valueOf = p => p.val;
const SLOTS = ['QB', 'RB', 'WR', 'TE', 'FLEX', 'SUPER_FLEX'];

function league() {
  // "me" has a weak TE; "rebuild" has a great TE and a weak RB room.
  return [
    {
      ownerId: 'me', rosterId: 1, username: 'Nic', winWindow: 'Contending',
      players: [P(1, 'QB', 22, 60), P(2, 'QB', 15, 30), P(3, 'RB', 16, 40), P(4, 'RB', 9, 22, 23), P(5, 'WR', 17, 45), P(6, 'WR', 12, 25), P(7, 'TE', 4, 5), P(8, 'RB', 6, 20, 22)],
      inactiveIds: [],
    },
    {
      ownerId: 'rebuild', rosterId: 2, username: 'AresSaints', winWindow: 'Rebuilding',
      players: [P(11, 'QB', 20, 55), P(12, 'QB', 16, 35), P(13, 'RB', 7, 15), P(14, 'WR', 15, 40), P(15, 'WR', 11, 20), P(16, 'TE', 14, 22, 35), P(17, 'TE', 8, 12)],
      inactiveIds: [],
    },
    {
      ownerId: 'c', rosterId: 3, username: 'Contender', winWindow: 'Built To Win',
      players: [P(21, 'QB', 23, 70), P(22, 'QB', 18, 40), P(23, 'RB', 18, 50), P(24, 'WR', 18, 50), P(25, 'WR', 14, 30), P(26, 'TE', 11, 25), P(27, 'RB', 12, 30)],
      inactiveIds: [],
    },
    {
      ownerId: 'd', rosterId: 4, username: 'Fourth', winWindow: null,
      players: [P(31, 'QB', 19, 50), P(32, 'QB', 17, 38), P(33, 'RB', 14, 35), P(34, 'WR', 16, 42), P(35, 'WR', 13, 28), P(36, 'TE', 10, 20), P(37, 'TE', 9, 18, null)],
      inactiveIds: ['37'],
    },
  ];
}

test('starterSlots keeps skill slots and lists the ones it skips', () => {
  assert.deepEqual(tw.starterSlots(['QB', 'rb', 'BN', 'TAXI', 'IR', 'K', 'DEF', 'SUPER_FLEX', 'DL', '']), {
    slots: ['QB', 'RB', 'SUPER_FLEX'],
    skipped: ['K', 'DEF', 'DL'],
  });
  assert.deepEqual(tw.starterSlots(null), { slots: [], skipped: [] });
});

test('projectedPoints applies league scoring and falls back to PPR', () => {
  const stats = { pass_yd: 250, pass_td: 2, rec: 5, bonus_rec_te: 5, pts_ppr: 20.44 };
  assert.equal(tw.projectedPoints(stats, { pass_yd: 0.04, pass_td: 4, rec: 1, bonus_rec_te: 0.5, junk: 'x' }), 25.5);
  assert.equal(tw.projectedPoints(stats, {}), 20.4);
  assert.equal(tw.projectedPoints(null, { rec: 1 }), 0);
});

test('averageProjection counts a missing week as zero', () => {
  const weeks = [{ 9: { rec: 6 } }, {}, { 9: { rec: 3 } }];
  assert.equal(tw.averageProjection(weeks, 9, { rec: 1 }), 3);
  assert.equal(tw.averageProjection([], 9, { rec: 1 }), 0);
});

test('bestLineup fills fixed slots first, then flex, and labels repeats', () => {
  const players = [P(1, 'QB', 20, 1), P(2, 'QB', 18, 1), P(3, 'RB', 15, 1), P(4, 'RB', 12, 1), P(5, 'WR', 10, 1), P(6, 'K', 99, 1), null];
  const lineup = tw.bestLineup(players, ['FLEX', 'RB', 'RB', 'QB', 'SUPER_FLEX', 'TE', 'WR'], scoreOf);
  const byKey = Object.fromEntries(lineup.assignments.map(a => [a.key, a.player && a.player.sleeperId]));
  assert.deepEqual(byKey, { FLEX: null, RB1: '3', RB2: '4', QB: '1', SUPER_FLEX: '2', TE: null, WR: '5' });
  assert.equal(lineup.total, 75);
  assert.equal(lineup.bench.length, 0);
  assert.equal(tw.bestLineup().total, 0);
});

test('lineupTotalAfter adds incoming players and removes outgoing ones', () => {
  const team = { activePlayers: [P(1, 'QB', 20, 1), P(2, 'TE', 4, 1)] };
  assert.equal(tw.lineupTotalAfter(team, { give: [P(2, 'TE', 4, 1)], get: [P(9, 'TE', 12, 1)] }, ['QB', 'TE'], scoreOf), 32);
  assert.equal(tw.lineupTotalAfter(team, undefined, ['QB', 'TE'], scoreOf), 24);
});

test('analyzeLeague leaves taxi and reserve players out unless asked', () => {
  const now = tw.analyzeLeague({ teams: league(), slots: SLOTS, scoreOf });
  const fourth = now.teams.find(t => t.ownerId === 'd');
  assert.equal(fourth.activePlayers.length, 6);
  assert.equal(now.slotStats.TE.scores.length, 4);
  assert.equal(now.slotStats.TE.median, 10.5);
  assert.equal(now.slotStats.TE.best, 14);
  const dyn = tw.analyzeLeague({ teams: league(), slots: SLOTS, scoreOf, includeInactive: true });
  assert.equal(dyn.teams.find(t => t.ownerId === 'd').activePlayers.length, 7);
  assert.deepEqual(tw.analyzeLeague({}).teams, []);
});

test('findWeakSpots flags bottom-half slots well below the median', () => {
  const analysis = tw.analyzeLeague({ teams: league(), slots: SLOTS, scoreOf });
  const spots = tw.findWeakSpots(analysis, 'me');
  assert.equal(spots[0].key, 'TE');
  assert.equal(spots[0].rank, 4);
  assert.equal(spots[0].teams, 4);
  assert.equal(spots[0].gap, 6.5);
  assert.deepEqual(spots[0].positions, ['TE']);
  assert.deepEqual(tw.findWeakSpots(analysis, 'nobody'), []);
  assert.equal(tw.findWeakSpots(analysis, 'me', { maxSpots: 0 }).length, 0);
  // A flat league has no weak spots.
  const flat = tw.analyzeLeague({ teams: [{ ownerId: 'a', players: [P(1, 'QB', 0, 1)] }, { ownerId: 'b', players: [P(2, 'QB', 0, 1)] }], slots: ['QB'], scoreOf });
  assert.deepEqual(tw.findWeakSpots(flat, 'a'), []);
});

test('findStrengths lists top-quarter slots', () => {
  const analysis = tw.analyzeLeague({ teams: league(), slots: SLOTS, scoreOf });
  const strengths = tw.findStrengths(analysis, 'c');
  assert.ok(strengths.some(s => s.key === 'QB' && s.rank === 1));
  assert.deepEqual(tw.findStrengths(analysis, 'nobody'), []);
});

test('findTradeIdeas pairs a weak spot with a fair package and explains it', () => {
  const analysis = tw.analyzeLeague({ teams: league(), slots: SLOTS, scoreOf });
  const weakSpots = tw.findWeakSpots(analysis, 'me');
  const ideas = tw.findTradeIdeas(analysis, {
    ownerId: 'me', weakSpots, scoreOf, valueOf, minGain: 1.5,
    pickForGap: gap => ({ label: 'pick', fpValue: Math.round(gap) }),
  });
  assert.ok(ideas.length > 0);
  const kelce = ideas.find(i => i.get[0].sleeperId === '16');
  assert.ok(kelce, 'suggests the rebuilding team\'s TE');
  assert.equal(kelce.weakSpot, 'TE');
  assert.equal(kelce.partner.username, 'AresSaints');
  assert.equal(kelce.partner.winWindow, 'Rebuilding');
  assert.ok(kelce.myLineupChange >= 1.5);
  assert.ok(kelce.fairness.isFair);
  assert.ok(kelce.give.every(g => g.sleeperId !== '7'), 'never gives away the weak starter itself');
  assert.match(kelce.reasons[0], /Your TE ranks 4 of 4/);
  assert.ok(kelce.reasons.some(r => /AresSaints' (lineup|starting lineup)/.test(r)));
  assert.ok(kelce.reasons.some(r => /young, so this trades future value/.test(r)));
  assert.ok(kelce.reasons.some(r => /fills? a weak spot on AresSaints' team/.test(r)));
  assert.ok(kelce.reasons.some(r => /Rebuilding, so younger players and picks suit them/.test(r)));
  // One idea per target, two per manager at most.
  const targets = ideas.map(i => i.get[0].sleeperId);
  assert.equal(new Set(targets).size, targets.length);
  const perManager = {};
  for (const i of ideas) perManager[i.partner.ownerId] = (perManager[i.partner.ownerId] || 0) + 1;
  assert.ok(Object.values(perManager).every(n => n <= 2));
  assert.equal(tw.findTradeIdeas(analysis, { ownerId: 'me', weakSpots, scoreOf, valueOf, maxIdeas: 1 }).length, 1);
});

test('findTradeIdeas tops up a light package with a pick and notes roster spots', () => {
  const teams = [
    { ownerId: 'me', rosterId: 1, username: 'Nic', players: [P(1, 'TE', 2, 5), P(2, 'WR', 1, 30), P(3, 'WR', 1, 25)] },
    { ownerId: 'o', rosterId: 2, username: 'Other', winWindow: 'Rebuilding', players: [P(11, 'TE', 15, 100), P(12, 'WR', 20, 40)] },
    { ownerId: 'x', rosterId: 3, username: 'Third', players: [P(21, 'TE', 12, 50), P(22, 'WR', 14, 40)] },
  ];
  const analysis = tw.analyzeLeague({ teams, slots: ['TE', 'WR'], scoreOf });
  const weakSpots = tw.findWeakSpots(analysis, 'me');
  const ideas = tw.findTradeIdeas(analysis, {
    ownerId: 'me', weakSpots, scoreOf, valueOf, minGain: 1,
    pickForGap: gap => ({ label: '2027 1st', fpValue: gap }),
  });
  const big = ideas.find(i => i.get[0].sleeperId === '11');
  assert.ok(big.pick, 'adds a pick when the players fall short');
  assert.equal(big.pick.label, '2027 1st');
  assert.equal(big.give.length, 2);
  assert.match(big.rosterNote, /Other gets 1 more player than they send/);
  assert.ok(big.reasons.some(r => /Everyone you give is on your bench/.test(r)));
  // Without a pick helper the package stays as it is.
  const noPick = tw.findTradeIdeas(analysis, { ownerId: 'me', weakSpots, scoreOf, valueOf, minGain: 1 });
  assert.ok(noPick.every(i => i.pick === null));
  // Nothing to fix means no ideas.
  assert.deepEqual(tw.findTradeIdeas(analysis, { ownerId: 'me', weakSpots: [], scoreOf, valueOf }), []);
  assert.deepEqual(tw.findTradeIdeas(analysis, { ownerId: 'ghost', weakSpots, scoreOf, valueOf }), []);
});

test('findTradeIdeas words partner lineup changes plainly', () => {
  const teams = [
    { ownerId: 'me', rosterId: 1, username: 'Nic', players: [P(1, 'TE', 2, 10), P(2, 'QB', 30, 20), P(3, 'QB', 25, 18), P(4, 'WR', 18, 20)] },
    { ownerId: 'a', rosterId: 2, username: 'Needs QB', winWindow: 'Contending', players: [P(11, 'TE', 14, 20), P(12, 'TE', 13, 18), P(13, 'QB', 5, 5), P(14, 'WR', 5, 5)] },
    { ownerId: 'b', rosterId: 3, username: null, players: [P(21, 'TE', 12, 20), P(22, 'QB', 20, 20), P(23, 'WR', 4, 5)] },
  ];
  const analysis = tw.analyzeLeague({ teams, slots: ['QB', 'TE', 'WR'], scoreOf });
  const weakSpots = tw.findWeakSpots(analysis, 'me');
  const ideas = tw.findTradeIdeas(analysis, { ownerId: 'me', weakSpots, scoreOf, valueOf, minGain: 1, perGivePlayer: 10 });
  const text = ideas.flatMap(i => i.reasons).join('\n');
  // With a cap of one, no player of yours is offered twice.
  const capped = tw.findTradeIdeas(analysis, { ownerId: 'me', weakSpots, scoreOf, valueOf, minGain: 1, perGivePlayer: 1 });
  const sent = capped.flatMap(i => i.give.map(g => g.sleeperId));
  assert.equal(new Set(sent).size, sent.length);
  assert.ok(capped.length < ideas.length);
  assert.match(text, /lineup also improves \(\+/);
  assert.match(text, /This manager's lineup drops \d/);
  assert.doesNotMatch(text, /drops -/);
});

test('findTradeIdeas offers multi-piece packages and skips ones that cost the lineup too much', () => {
  const teams = [
    { ownerId: 'me', rosterId: 1, username: 'Nic', players: [P(1, 'TE', 3, 4), P(2, 'WR', 20, 50, 23), P(3, 'RB', 4, 20, 24), P(4, 'RB', 3, 18, 22), P(5, 'RB', 2, 9)] },
    { ownerId: 'a', rosterId: 2, username: 'Bucs', winWindow: 'Re-Tooling', players: [P(11, 'TE', 12, 40, 30), P(12, 'WR', 6, 10), P(13, 'RB', 2, 3)] },
    { ownerId: 'b', rosterId: 3, username: 'Cats', players: [P(21, 'TE', 11, 30), P(22, 'WR', 9, 10), P(23, 'RB', 9, 10)] },
  ];
  const analysis = tw.analyzeLeague({ teams, slots: ['TE', 'WR', 'FLEX'], scoreOf });
  const weakSpots = tw.findWeakSpots(analysis, 'me');
  const ideas = tw.findTradeIdeas(analysis, { ownerId: 'me', weakSpots, scoreOf, valueOf, minGain: 1, pickForGap: () => null });
  const bucs = ideas.find(i => i.partner.ownerId === 'a');
  assert.ok(bucs.give.every(g => g.sleeperId !== '2'), 'keeps the WR who starts');
  assert.match(bucs.reasons.join(' '), /drops \d+ pts\/wk, which matters less while they rebuild/);
  assert.match(bucs.reasons.join(' '), /RB3 is young, so this trades future value/);
  assert.match(bucs.reasons.join(' '), /Re-Tooling, so younger players/);
});

test('helpers: labelSlots, starterSlots edge cases', () => {
  const a = tw.labelSlots([{ slot: 'WR', score: 3 }, { slot: 'WR', score: 9 }, { slot: 'QB', score: 1 }]);
  assert.deepEqual(a.map(x => x.key), ['WR2', 'WR1', 'QB']);
  assert.deepEqual(tw.SKILL_POSITIONS, ['QB', 'RB', 'WR', 'TE']);
  assert.deepEqual(tw.SLOT_ELIGIBLE.REC_FLEX, ['WR', 'TE']);
});

test('internals: names, packages and fairness', () => {
  const { joinNames, possessive, givePackages, fairness } = tw._internals;
  assert.equal(joinNames([{ name: 'A' }, { name: 'B' }, { name: 'C' }]), 'A, B and C');
  assert.equal(possessive('Chris'), "Chris'");
  assert.equal(possessive('Nic'), "Nic's");
  assert.deepEqual(givePackages([P(1, 'WR', 0, 3)], 100, valueOf), []);
  assert.deepEqual(givePackages([], 10, valueOf), []);
  assert.deepEqual(fairness(80, 100), { isFair: false, deltaPercent: 20, givingValue: 80, receivingValue: 100 });
});
