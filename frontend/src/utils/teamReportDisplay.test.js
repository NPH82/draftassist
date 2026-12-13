import { describe, it, expect } from 'vitest';
import {
  changeText, ordinal, weakSpotLine, strengthLine, ideaHeadline, balanceBadge,
  lineupChangeLine, aiStatusMessage, scoringNote,
} from './teamReportDisplay';

describe('changeText and ordinal', () => {
  it('signs changes and calls tiny ones no change', () => {
    expect(changeText(12.14, 'pts/wk')).toBe('+12.1 pts/wk');
    expect(changeText(-8.7, 'pts/wk')).toBe('-8.7 pts/wk');
    expect(changeText(3, 'value')).toBe('+3 value');
    expect(changeText(0.01, 'pts/wk')).toBe('no change');
    expect(changeText(undefined)).toBe('no change');
    expect(changeText(2)).toBe('+2');
  });
  it('writes ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101].map(ordinal)).toEqual(
      ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st'],
    );
    expect(ordinal(undefined)).toBe('0th');
  });
});

describe('weak spots and strengths', () => {
  it('describes a weak spot against the league', () => {
    const spot = { key: 'TE', player: { name: 'Sam Roush' }, rank: 12, teams: 12, score: 6.5, leagueMedian: 16.5 };
    expect(weakSpotLine(spot, 'pts/wk')).toBe('TE: Sam Roush, 12th of 12 (6.5 vs median 16.5 pts/wk)');
    expect(weakSpotLine({ ...spot, player: null }, '')).toBe('TE: empty, 12th of 12 (6.5 vs median 16.5)');
    expect(weakSpotLine(null)).toBe('');
  });
  it('describes a strength', () => {
    expect(strengthLine({ key: 'RB', player: { name: 'Kenneth Walker III' }, rank: 3 })).toBe('RB Kenneth Walker III (3rd)');
    expect(strengthLine({ key: 'QB', rank: 1 })).toBe('QB (1st)');
    expect(strengthLine(null)).toBe('');
  });
});

describe('ideas', () => {
  const idea = {
    getAssets: [{ label: 'Travis Kelce (TE)' }],
    partner: { username: 'AresSaints' },
    myLineupChange: 12.1,
    partnerLineupChange: -8.7,
    unit: 'pts/wk',
  };
  it('headlines the player you get', () => {
    expect(ideaHeadline(idea)).toBe('Get Travis Kelce from AresSaints');
    expect(ideaHeadline({})).toBe('Get a player from another manager');
  });
  it('shows lineup changes for both sides', () => {
    expect(lineupChangeLine(idea)).toBe('Your lineup +12.1 pts/wk · Their lineup -8.7 pts/wk');
    expect(lineupChangeLine(null)).toBe('');
  });
  it('labels the value balance', () => {
    expect(balanceBadge(null)).toBeNull();
    expect(balanceBadge({ isFair: true })).toEqual({ text: 'Fair value', tone: 'fair' });
    expect(balanceBadge({ isFair: false, deltaPercent: 30, givingValue: 40, receivingValue: 28 })).toEqual({ text: 'You pay ~30% more', tone: 'over' });
    expect(balanceBadge({ isFair: false, deltaPercent: 25, givingValue: 30, receivingValue: 40 })).toEqual({ text: '~25% in your favor', tone: 'under' });
  });
});

describe('AI and scoring notes', () => {
  it('explains why there is no AI write-up', () => {
    expect(aiStatusMessage(null, true)).toBe('');
    expect(aiStatusMessage(null, false)).toMatch(/API key/);
    expect(aiStatusMessage({ status: 'ok' })).toBe('');
    expect(aiStatusMessage({ status: 'rate_limited', message: 'Limited' })).toBe('Limited');
    expect(aiStatusMessage({ status: 'error' })).toMatch(/not available/);
  });
  it('says how lineups were scored', () => {
    expect(scoringNote({
      scoreLabel: 'Projected points per week, weeks 14-16', valueSettings: 'Superflex', rosterSource: 'saved', ignoredSlots: ['K', 'DEF'],
    })).toBe('Projected points per week, weeks 14-16 · values for Superflex · rosters from your last sync · K, DEF not checked');
    expect(scoringNote({ scoreLabel: 'Dynasty value', rosterSource: 'live', ignoredSlots: [] })).toBe('Dynasty value');
    expect(scoringNote(null)).toBe('');
  });
});
