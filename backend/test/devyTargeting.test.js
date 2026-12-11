const test = require('node:test');
const assert = require('node:assert/strict');

const {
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
} = require('../src/utils/devyTargeting');

const board = [
  { name: 'Dakorien Moore', position: 'WR', devyClass: 2028, masterRank: 3 },
  { name: 'Ezavier (EJ) Crowell', position: 'RB', devyClass: 2028, masterRank: 40 },
  { name: 'AK (Akylin) Dear', position: 'RB', devyClass: 2028, masterRank: 60 },
  { name: 'Jaime Ffrench Jr.', position: 'WR', devyClass: 2028, masterRank: 90 },
  { name: 'Keisean Henderson', position: 'QB', devyClass: 2029, masterRank: 10 },
  { name: 'Kemon Spell', position: 'RB', devyClass: 2030, masterRank: 20 },
];
const index = buildBoardIndex(board);

test('canonicalDevyName strips nicknames, suffixes, accents and punctuation', () => {
  assert.equal(canonicalDevyName('Jayden "Duke" Scott'), 'jayden scott');
  assert.equal(canonicalDevyName('Antwane “Juice” Wells Jr.'), 'antwane wells');
  assert.equal(canonicalDevyName('Ezavier (EJ) Crowell'), 'ezavier crowell');
  assert.equal(canonicalDevyName("A'mir Sears"), 'amir sears');
  assert.equal(canonicalDevyName('Shekai Mills-Knight'), 'shekai mills knight');
  assert.equal(canonicalDevyName('Isaiah Sategna III'), 'isaiah sategna');
  assert.equal(canonicalDevyName(null), '');
});

test('boardNameKeys adds the parenthetical first name variant', () => {
  assert.deepEqual(boardNameKeys('AK (Akylin) Dear'), ['ak dear', 'akylin dear']);
  assert.deepEqual(boardNameKeys('Kemon Spell'), ['kemon spell']);
});

test('findLeagueSheet matches exact and partial league names', () => {
  const sheets = [{ leagueName: 'Xtreme. Devy (1.13)' }, { leagueName: 'Mötley Crüe (1.13)' }];
  assert.equal(leagueNameKey('Mötley Crüe'), 'motleycrue');
  assert.equal(findLeagueSheet('Xtreme Devy 1.13', sheets), sheets[0]);
  assert.equal(findLeagueSheet('Motley Crue', sheets), sheets[1]);
  assert.equal(findLeagueSheet('Some Other League', sheets), null);
  assert.equal(findLeagueSheet('', sheets), null);
  assert.equal(findLeagueSheet('Xtreme', null), null);
});

test('similarity handles empty strings', () => {
  assert.equal(similarity('', ''), 0);
  assert.equal(similarity('abc', ''), 0);
  assert.equal(similarity('', 'abc'), 0);
  assert.equal(similarity('abc', 'abc'), 1);
});

test('resolveBoardPlayer resolves exact, nickname and typo variants', () => {
  assert.equal(resolveBoardPlayer('Ezavier Crowell', 'RB', index).player.name, 'Ezavier (EJ) Crowell');
  assert.equal(resolveBoardPlayer('Akylin Dear', 'RB', index).player.name, 'AK (Akylin) Dear');
  const typo = resolveBoardPlayer('Jamie Ffrench', 'WR', index);
  assert.equal(typo.player.name, 'Jaime Ffrench Jr.');
  assert.equal(typo.match, 'fuzzy');
  // Exact name with a different listed position still resolves to the player.
  assert.equal(resolveBoardPlayer('Kemon Spell', 'WR', index).player.name, 'Kemon Spell');
  assert.equal(resolveBoardPlayer('Kemon Spell', null, index).player.name, 'Kemon Spell');
});

test('resolveBoardPlayer never fuzzes across positions or for IDP', () => {
  assert.equal(resolveBoardPlayer('Dante Moore', 'QB', index), null);
  assert.equal(resolveBoardPlayer('Dakorien Mooore', 'IDP', index), null);
  assert.equal(resolveBoardPlayer('Dakorien Mooore', null, index), null);
  assert.equal(resolveBoardPlayer('Totally Different', 'TE', index), null);
  assert.equal(resolveBoardPlayer('', 'WR', index), null);
  assert.equal(resolveBoardPlayer('Kemon Spell', 'RB', null), null);
});

test('summarizeLeagueSheet returns exclusions, my holdings and unmatched names', () => {
  const sheet = {
    leagueName: 'Test',
    players: [
      { name: 'Dakorien Moore', position: 'WR', mine: false },
      { name: 'Jamie Ffrench', position: 'WR', mine: true },
      { name: 'Keisean Henderson', position: 'QB', mine: true },
      { name: 'Old Graduate', position: 'RB', mine: true, draftYear: 2025 },
      { name: 'Unknown Guy', position: 'QB', mine: true },
      { name: 'Somebody Else', position: 'TE', mine: false },
    ],
  };
  const out = summarizeLeagueSheet(sheet, index, { graduationYear: 2026 });
  assert.ok(out.excludedNames.has('dakorien moore'));
  assert.ok(out.excludedNames.has('jaime ffrench'));
  assert.ok(out.excludedNames.has('jamie ffrench'));
  assert.deepEqual(out.mine.map((r) => r.name), ['Jaime Ffrench Jr.', 'Keisean Henderson', 'Unknown Guy']);
  assert.equal(out.mine[2].onBoard, false);
  assert.deepEqual(out.unmatched, ['Unknown Guy', 'Somebody Else']);
  assert.equal(out.resolved.length, 3);
});

test('summarizeLeagueSheet tolerates a missing sheet', () => {
  const out = summarizeLeagueSheet(null, index, {});
  assert.equal(out.excludedNames.size, 0);
  assert.deepEqual(out.mine, []);
});

test('computeDevyNeeds counts unique non-graduated holdings against targets', () => {
  const { held, needs, targets } = computeDevyNeeds([
    { name: 'Keisean Henderson', position: 'QB', devyClass: 2029 },
    { name: 'Keisean Henderson Jr.', position: 'QB', devyClass: 2029 },
    { name: 'Graduated Guy', position: 'RB', devyClass: 2027 },
    { name: 'Unknown Class', position: 'WR' },
    { name: 'Edge Rusher', position: 'IDP' },
    { name: '', position: 'TE' },
  ], { graduationYear: 2027 });
  assert.deepEqual(held, { QB: 1, WR: 1 });
  assert.deepEqual(needs, { QB: 2, RB: 3, WR: 3, TE: 1 });
  assert.deepEqual(targets, { ...DEFAULT_DEVY_TARGETS });
  assert.deepEqual(computeDevyNeeds(null).needs, { ...DEFAULT_DEVY_TARGETS });
});

test('devyBaseValue prefers master board, then KTC devy, then sheet rank', () => {
  assert.equal(devyBaseValue({ masterBoardValue: 80, devyKtcValue: 9000 }), 80);
  assert.equal(devyBaseValue({ devyKtcValue: 5000 }), 50);
  assert.equal(devyBaseValue({ devyKtcValue: 20000 }), 100);
  assert.equal(devyBaseValue({ sheetRank: 1 }), 90);
  assert.equal(devyBaseValue({}), 0);
  assert.equal(devyBaseValue(null), 0);
});

test('rankDevyTargets weights value by positional need and explains why', () => {
  const available = [
    { name: 'High WR', position: 'WR', masterBoardValue: 80, masterBoardRank: 5, devyClass: 2028 },
    { name: 'Need RB', position: 'RB', masterBoardValue: 75, masterBoardRank: 7, devyClass: 2029, masterBoardFlags: ['injury'] },
    { name: 'No Value', position: 'QB' },
  ];
  const out = rankDevyTargets(available, { WR: 0, RB: 2 }, { limit: 5 });
  assert.deepEqual(out.map((r) => r.name), ['Need RB', 'High WR']);
  assert.equal(out[0].needAtPosition, 2);
  assert.equal(out[0].targetScore, 93);
  assert.ok(out[0].targetReasons.includes('fills RB need (2 open)'));
  assert.ok(out[0].targetReasons.includes('watch: injury'));
  assert.ok(out[1].targetReasons.includes('Master board #5'));
  assert.deepEqual(rankDevyTargets(null, null), []);
  // Ties fall back to base value.
  const tie = rankDevyTargets([
    { name: 'A', position: 'TE', masterBoardValue: 50 },
    { name: 'B', position: 'TE', masterBoardValue: 50 },
  ], {});
  assert.equal(tie.length, 2);
});

test('owned guard: players listed as drafted in the league are never recommended', () => {
  // The Last Devy (1.13): these three were drafted by other managers but were
  // missing from an older copy of the sheet and still showed as targets.
  const owned = buildOwnedDevyIndex([
    { name: 'Caleb Hawkins', position: 'RB' },
    { name: 'Nate Sheppard', position: 'RB' },
    { name: 'Vernell Brown III', position: 'WR' },
  ]);
  const available = [
    { name: 'Caleb Hawkins', position: 'RB', masterBoardValue: 86, masterBoardRank: 11 },
    { name: 'Nate Sheppard', position: 'RB', masterBoardValue: 84, masterBoardRank: 13 },
    { name: 'Vernell Brown', position: 'WR', masterBoardValue: 81, masterBoardRank: 15 },
    { name: 'Bear Bachmeier', position: 'QB', masterBoardValue: 79, masterBoardRank: 17 },
  ];
  const pool = available.filter((row) => !isOwnedDevyPlayer(row, owned));
  const targets = rankDevyTargets(pool, { QB: 2, RB: 3, WR: 3, TE: 1 }, { limit: 5 });
  assert.deepEqual(targets.map((t) => t.name), ['Bear Bachmeier']);
});

test('owned guard: matches typos, suffixes and nicknames at the same position', () => {
  const owned = buildOwnedDevyIndex([
    { name: 'Nate Shepard', position: 'RB' },
    { name: 'Jamie Ffrench', position: 'WR' },
    'Ezavier (EJ) Crowell',
  ]);
  assert.equal(isOwnedDevyPlayer({ name: 'Nate Sheppard', position: 'RB' }, owned), true);
  assert.equal(isOwnedDevyPlayer({ name: 'Jaime Ffrench Jr.', position: 'WR' }, owned), true);
  assert.equal(isOwnedDevyPlayer({ name: 'Ezavier Crowell', position: 'RB' }, owned), true);
  // A near-identical name at another position is a different player.
  assert.equal(isOwnedDevyPlayer({ name: 'Nate Shepard', position: 'TE' }, owned), true); // exact name still owned
  assert.equal(isOwnedDevyPlayer({ name: 'Nate Sheppard', position: 'TE' }, owned), false);
  assert.equal(isOwnedDevyPlayer({ name: 'Bear Bachmeier', position: 'QB' }, owned), false);
});

test('owned guard: surname-only notes exclude that surname at that position only', () => {
  const owned = buildOwnedDevyIndex([{ name: 'Hawkins', position: 'RB' }, { name: 'Smith', position: 'WR/IDP' }]);
  assert.equal(isOwnedDevyPlayer({ name: 'Caleb Hawkins', position: 'RB' }, owned), true);
  assert.equal(isOwnedDevyPlayer({ name: 'Caleb Hawkins', position: 'WR' }, owned), false);
  assert.equal(isOwnedDevyPlayer({ name: 'Jeremiah Smith', position: 'WR' }, owned), true);
  assert.equal(isOwnedDevyPlayer(null, owned), false);
  assert.equal(isOwnedDevyPlayer({ name: '' }, owned), false);
  assert.equal(isOwnedDevyPlayer({ name: 'Caleb Hawkins', position: 'RB' }, null), false);
  assert.equal(buildOwnedDevyIndex(null).exact.size, 0);
  assert.equal(buildOwnedDevyIndex([{ name: '' }, null]).exact.size, 0);
});
