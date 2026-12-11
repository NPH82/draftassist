const test = require('node:test');
const assert = require('node:assert/strict');

const { matchChatPicks } = require('../src/utils/devyChatMatcher');

const POOL = [
  { name: 'Caleb Hawkins', position: 'RB', sleeperId: 's1' },
  { name: 'Nate Sheppard', position: 'RB' },
  { name: 'Vernell Brown III', position: 'WR' },
  { name: 'Legend Glasker', position: 'WR' },
  { name: 'Jesse Legree', position: 'WR' },
  { name: 'Bear Bachmeier', position: 'QB' },
  { name: 'Marcus Brown', position: 'RB' },
  { name: 'AK (Akylin) Dear', position: 'RB' },
];

function namesFor(result, lineIndex) {
  return result.lines[lineIndex].matches.map((m) => `${m.name}:${m.confidence}`);
}

test('full name in a chat line is an exact match', () => {
  const result = matchChatPicks('With the 1.04 pick I take Caleb Hawkins RB Oklahoma State', POOL);
  assert.equal(result.lines.length, 1);
  assert.deepEqual(namesFor(result, 0), ['Caleb Hawkins:exact']);
  assert.equal(result.lines[0].matches[0].sleeperId, 's1');
  assert.equal(result.lines[0].matches[0].ambiguous, false);
  assert.equal(result.matchedCount, 1);
});

test('suffixes, nicknames, case and punctuation are ignored', () => {
  const result = matchChatPicks('vernell brown!!\nAkylin Dear, RB', POOL);
  assert.deepEqual(namesFor(result, 0), ['Vernell Brown III:exact']);
  assert.deepEqual(namesFor(result, 1), ['AK (Akylin) Dear:exact']);
});

test('a near spelling of the full name is a close match', () => {
  const result = matchChatPicks('Nate Shepard is the pick', POOL);
  assert.deepEqual(namesFor(result, 0), ['Nate Sheppard:close']);
});

test('a close match needs the surname to start with the same letter', () => {
  const result = matchChatPicks('Bear Machmeier', POOL);
  assert.equal(result.lines.length, 0);
  assert.deepEqual(result.unmatchedLines, ['Bear Machmeier']);
});

test('surname only counts when the line names the same position', () => {
  const result = matchChatPicks('Hawkins RB OkSt\nHawkins went early\nGlasker QB', POOL);
  assert.equal(result.lines.length, 1);
  assert.deepEqual(namesFor(result, 0), ['Caleb Hawkins:surname']);
  assert.deepEqual(result.unmatchedLines, ['Hawkins went early', 'Glasker QB']);
});

test('shared surnames at one position are flagged as ambiguous', () => {
  const pool = [...POOL, { name: 'Tre Brown', position: 'WR' }];
  const result = matchChatPicks('Brown WR', pool);
  const matches = result.lines[0].matches;
  assert.deepEqual(matches.map((m) => m.name), ['Tre Brown', 'Vernell Brown III']);
  assert.ok(matches.every((m) => m.confidence === 'surname' && m.ambiguous));
});

test('a full-name hit drops weaker hits on the same surname in that line', () => {
  const pool = [...POOL, { name: 'Tre Brown', position: 'WR' }];
  const result = matchChatPicks('Vernell Brown WR', pool);
  assert.deepEqual(namesFor(result, 0), ['Vernell Brown III:exact']);
});

test('one line can name two players', () => {
  const result = matchChatPicks('Legend Glasker and Jesse Legree both gone', POOL);
  assert.deepEqual(namesFor(result, 0), ['Jesse Legree:exact', 'Legend Glasker:exact']);
  assert.equal(result.matchedCount, 2);
});

test('composite positions use their first position', () => {
  const pool = [{ name: 'Sam Roush', position: 'TE/WR' }];
  const result = matchChatPicks('Roush TE', pool);
  assert.deepEqual(namesFor(result, 0), ['Sam Roush:surname']);
});

test('empty input, blank lines and bad player rows are handled', () => {
  assert.deepEqual(matchChatPicks('', POOL), { lines: [], matchedCount: 0, unmatchedLines: [] });
  assert.deepEqual(matchChatPicks(null, null), { lines: [], matchedCount: 0, unmatchedLines: [] });
  const result = matchChatPicks('\n\n  Jesse Legree  \n', [{ name: '' }, { name: '!!!' }, null, ...POOL]);
  assert.deepEqual(namesFor(result, 0), ['Jesse Legree:exact']);
});

test('players without a position never match on surname alone', () => {
  const result = matchChatPicks('Smith RB', [{ name: 'Jordan Smith' }]);
  assert.equal(result.lines.length, 0);
});

test('very long pastes are capped', () => {
  const text = Array.from({ length: 250 }, (_, i) => `line ${i}`).join('\n');
  const result = matchChatPicks(text, POOL);
  assert.equal(result.unmatchedLines.length, 200);
});

const { detectChatPicks } = require('../src/utils/devyChatMatcher');

test('detectChatPicks keeps only chat posts that name an available player', () => {
  const picks = detectChatPicks([
    { messageId: 'm1', authorId: 'u1', authorName: 'A', createdMs: 10, text: 'Caleb Hawkins RB' },
    { messageId: 'm2', authorId: 'u2', authorName: 'B', createdMs: 20, text: 'nice pick lol' },
    { messageId: 'm3', createdMs: 30, text: '   ' },
    { text: 'Taking Sheppard RB' },
    null,
  ], POOL);
  assert.equal(picks.length, 2);
  assert.equal(picks[0].messageId, 'm1');
  assert.equal(picks[0].authorName, 'A');
  assert.deepEqual(picks[0].matches.map((m) => `${m.name}:${m.confidence}`), ['Caleb Hawkins:exact']);
  assert.equal(picks[1].messageId, null);
  assert.equal(picks[1].createdMs, 0);
  assert.equal(picks[1].matches[0].confidence, 'surname');
  assert.deepEqual(detectChatPicks(null, POOL), []);
});
