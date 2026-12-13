const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ADVISOR_SYSTEM, ADVISOR_SCHEMA, reportForPrompt, buildAdvisorMessages, parseAdvisorResponse,
} = require('../src/utils/tradeAdvisorPrompt');

const report = {
  leagueName: 'Hillbilly Hoe Down',
  valueSettings: 'Superflex, 12 teams',
  mode: 'now',
  scoreLabel: 'Projected points per week',
  weakSpots: [{ key: 'TE', player: { name: 'Sam Roush', position: 'TE', team: 'CHI', age: 23 }, score: 6.5, leagueMedian: 16.5, rank: 12, teams: 12 }],
  strengths: [1, 2, 3, 4, 5].map(n => ({ key: `RB${n}`, player: { name: `Back ${n}`, position: 'RB' }, rank: n })),
  ideas: [{
    id: '4:1234:55',
    weakSpot: 'TE',
    partner: { username: 'AresSaints', winWindow: 'Rebuilding' },
    partnerWeakSpots: ['RB1'],
    getAssets: [{ label: 'Travis Kelce (TE)', fpValue: 8, siteValues: { fantasypros: 8, dynastyprocess: 1500 }, comparison: { flagged: true, note: 'DynastyProcess is higher' } }],
    giveAssets: [{ label: 'Tyler Allgeier (RB)', fpValue: 6 }, null],
    myLineupChange: 12.1,
    partnerLineupChange: -8.7,
    unit: 'pts/wk',
    fairness: { isFair: true, deltaPercent: 10 },
    valueNotes: ['Travis Kelce: DynastyProcess is higher'],
  }, { id: 'x', partner: null }],
};

test('reportForPrompt keeps what the model needs', () => {
  const data = reportForPrompt(report);
  assert.equal(data.league, 'Hillbilly Hoe Down');
  assert.deepEqual(data.weakSpots[0], { slot: 'TE', starter: 'Sam Roush, TE, CHI, age 23', score: 6.5, leagueMedian: 16.5, rank: '12 of 12' });
  assert.equal(data.strengths.length, 4);
  assert.equal(data.strengths[0].starter, 'Back 1, RB');
  const idea = data.ideas[0];
  assert.equal(idea.withManager, 'AresSaints');
  assert.equal(idea.youGet[0].siteNote, 'DynastyProcess is higher');
  assert.equal(idea.youGive[0].siteNote, null);
  assert.deepEqual(idea.youGive[0].siteValues, {});
  assert.equal(idea.youGive[1], null);
  assert.equal(idea.yourLineupChange, '12.1 pts/wk');
  assert.equal(idea.rosterNote, null);
  assert.deepEqual(data.ideas[1].youGet, []);
  assert.equal(data.ideas[1].theirWinWindow, null);
  assert.deepEqual(reportForPrompt().ideas, []);
  assert.equal(reportForPrompt({ weakSpots: [{ key: 'QB', player: null }] }).weakSpots[0].starter, null);
});

test('buildAdvisorMessages sends the report as one user turn', () => {
  const { system, messages } = buildAdvisorMessages(report);
  assert.equal(system, ADVISOR_SYSTEM);
  assert.equal(messages.length, 1);
  assert.match(messages[0].content, /Hillbilly Hoe Down/);
  assert.match(messages[0].content, /"id":"4:1234:55"/);
  assert.match(buildAdvisorMessages({}).messages[0].content, /this league/);
  assert.equal(ADVISOR_SCHEMA.additionalProperties, false);
});

test('parseAdvisorResponse keeps only known ideas', () => {
  const text = JSON.stringify({
    teamSummary: ' TE is the hole. ',
    ideas: [
      { id: '4:1234:55', writeup: ' Kelce helps now. ', pitch: ' Want Allgeier? ' },
      { id: '4:1234:55', writeup: 'duplicate', pitch: '' },
      { id: 'made-up', writeup: 'nope', pitch: '' },
      { id: 'x', writeup: '   ', pitch: '' },
      { id: 'x', writeup: 'ok', pitch: 5 },
      null,
    ],
  });
  const parsed = parseAdvisorResponse(text, ['4:1234:55', 'x']);
  assert.equal(parsed.teamSummary, 'TE is the hole.');
  assert.deepEqual(parsed.ideas, {
    '4:1234:55': { writeup: 'Kelce helps now.', pitch: 'Want Allgeier?' },
    x: { writeup: 'ok', pitch: '' },
  });
  assert.equal(parseAdvisorResponse('not json', []), null);
  assert.equal(parseAdvisorResponse(JSON.stringify({ ideas: [] }), []), null);
  assert.equal(parseAdvisorResponse('null', []), null);
  assert.deepEqual(parseAdvisorResponse(JSON.stringify({ teamSummary: 'ok' })), { teamSummary: 'ok', ideas: {} });
  assert.equal(parseAdvisorResponse(undefined), null);
});
