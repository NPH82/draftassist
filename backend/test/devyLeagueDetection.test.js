const test = require('node:test');
const assert = require('node:assert/strict');

const { inferDevyEnabled, looksLikeDevyLeague } = require('../src/utils/devyLeagueDetection');
const LEAGUE_SHEETS = require('../data/devyLeagueRosters.json').leagues;

// Nic's four devy leagues, by their Sleeper names.
const NIC_DEVY_LEAGUES = ['Xtreme. Devy 1.13', 'The Last Devy', 'STRANGER THINGS DEVY', 'Mötley Crüe 1.13'];

test('all four devy leagues get the Devy Pool, even when saved with the default false', () => {
  for (const name of NIC_DEVY_LEAGUES) {
    assert.equal(inferDevyEnabled({ name }, null, LEAGUE_SHEETS), true, `${name} (new)`);
    assert.equal(inferDevyEnabled({ name }, { devyEnabled: false }, LEAGUE_SHEETS), true, `${name} (stored false)`);
    assert.equal(inferDevyEnabled({ name }, { devyEnabled: false, devyEnabledByUser: false }, LEAGUE_SHEETS), true);
  }
});

test('a league with no devy in its name is devy when it has a commissioner sheet', () => {
  assert.equal(looksLikeDevyLeague({ name: 'Mötley Crüe 1.13' }, LEAGUE_SHEETS), true);
  assert.equal(looksLikeDevyLeague({ name: 'Motley Crue (1.13)' }, LEAGUE_SHEETS), true);
  assert.equal(looksLikeDevyLeague({ name: 'Mötley Crüe 1.13' }, []), false);
  assert.equal(looksLikeDevyLeague({ name: 'Mötley Crüe 1.13' }), false);
});

test('roster slot names and campus / c2c wording also count', () => {
  assert.equal(looksLikeDevyLeague({ name: 'Dynasty', roster_positions: ['QB', 'DEVY'] }, []), true);
  assert.equal(looksLikeDevyLeague({ name: 'Dynasty', rosterPositions: ['QB', 'RB'] }, []), false);
  assert.equal(looksLikeDevyLeague({ name: 'Campus to Canton C2C' }, []), true);
  assert.equal(looksLikeDevyLeague(null, []), false);
});

test("the user's own Devy toggle wins over detection", () => {
  assert.equal(inferDevyEnabled({ name: 'STRANGER THINGS DEVY' }, { devyEnabled: false, devyEnabledByUser: true }, LEAGUE_SHEETS), false);
  assert.equal(inferDevyEnabled({ name: 'Redraft' }, { devyEnabled: true, devyEnabledByUser: true }, LEAGUE_SHEETS), true);
});

test('a league already saved as devy stays devy, and a plain league stays off', () => {
  assert.equal(inferDevyEnabled({ name: 'Redraft' }, { devyEnabled: true }, LEAGUE_SHEETS), true);
  assert.equal(inferDevyEnabled({ name: 'Redraft' }, { devyEnabled: false }, LEAGUE_SHEETS), false);
  assert.equal(inferDevyEnabled({ name: 'Redraft' }), false);
});
