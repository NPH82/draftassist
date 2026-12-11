/**
 * Decides whether a league gets the Devy Pool.
 *
 * A league is devy when any of these is true:
 *  - its name or roster slots mention devy / campus / c2c
 *  - it has a commissioner devy sheet in backend/data/devyLeagueRosters.json
 *    (e.g. "Mötley Crüe (1.13)", whose Sleeper name has no "devy" in it)
 *  - it was already saved as devy
 *
 * A stored `false` only sticks when the user turned Devy off themselves
 * (`devyEnabledByUser`); the schema default of `false` never hides the pool.
 */

const { findLeagueSheet } = require('./devyTargeting');

const DEVY_TEXT = /devy|campus|c2c/;

function looksLikeDevyLeague(league, sheets = []) {
  const name = league?.name || '';
  const text = [name, ...(league?.roster_positions || league?.rosterPositions || [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (DEVY_TEXT.test(text)) return true;
  return !!findLeagueSheet(name, sheets);
}

function inferDevyEnabled(league, existingLeague = null, sheets = []) {
  if (existingLeague?.devyEnabledByUser === true && typeof existingLeague.devyEnabled === 'boolean') {
    return existingLeague.devyEnabled;
  }
  if (existingLeague?.devyEnabled === true) return true;
  return looksLikeDevyLeague(league, sheets);
}

module.exports = { inferDevyEnabled, looksLikeDevyLeague };
