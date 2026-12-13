import { describe, it, expect } from 'vitest';
import {
  siteName,
  siteValuesLine,
  valueSourceHeadline,
  valueSourceWarnings,
  assetValueDetail,
  tradeDifferenceNotes,
} from './tradeValueDisplay';

const flagged = {
  flagged: true,
  note: "FantasyPros values this player 31 pts higher than DynastyProcess (as % of each site's top player)",
};

describe('siteName and siteValuesLine', () => {
  it('names sites and lists values in a fixed order', () => {
    expect(siteName('fantasypros')).toBe('FantasyPros');
    expect(siteName('other')).toBe('other');
    // KeepTradeCut values are no longer pulled, so a stray ktc value is not shown.
    expect(siteValuesLine({ ktc: 9800, fantasypros: 51, dynastyprocess: 10000 }))
      .toBe('FantasyPros 51 · DynastyProcess 10,000');
    expect(siteValuesLine({ fantasypros: 37.5, ktc: 0, dynastyprocess: 'x' })).toBe('FantasyPros 37.5');
    expect(siteValuesLine(null)).toBe('');
  });
});

describe('valueSourceHeadline', () => {
  it('names the chart month in use', () => {
    expect(valueSourceHeadline({ primary: 'fantasypros', fantasypros: { label: 'December 2026' } }))
      .toBe('Values: FantasyPros December 2026 chart');
    expect(valueSourceHeadline({ primary: 'dynastyprocess', dynastyprocess: { label: 'Week of 2026-12-08' } }))
      .toBe('Values: DynastyProcess (Week of 2026-12-08)');
    expect(valueSourceHeadline({ primary: 'built-in' })).toBe('Using built-in trade values (April 2026 chart)');
    expect(valueSourceHeadline({ primary: 'fantasypros' })).toBe('Using built-in trade values (April 2026 chart)');
    expect(valueSourceHeadline(null)).toBe('Using built-in trade values');
  });
});

describe('valueSourceWarnings', () => {
  it('warns about stale charts, failed checks and unmatched players', () => {
    expect(valueSourceWarnings(null)).toEqual([]);
    expect(valueSourceWarnings({})).toEqual([]);
    expect(valueSourceWarnings({
      fantasypros: { available: true, stale: true, label: 'November 2026', lastError: 'timeout', unmatchedCount: 2, ambiguousCount: 1 },
    })).toEqual([
      'The November 2026 FantasyPros chart may be out of date; a newer month wasn\'t found yet.',
      'The last FantasyPros check failed, so the November 2026 chart is still in use.',
      '3 FantasyPros players couldn\'t be matched to the app and use other values.',
    ]);
    expect(valueSourceWarnings({ fantasypros: { available: false, lastError: 'blocked' } }))
      .toEqual(['The FantasyPros chart could not be loaded, so built-in values are in use.']);
    expect(valueSourceWarnings({ fantasypros: { available: true, label: 'December 2026', unmatchedCount: 1 } }))
      .toEqual(['1 FantasyPros player couldn\'t be matched to the app and use other values.']);
  });
});

describe('assetValueDetail and tradeDifferenceNotes', () => {
  it('shows per-site values and flags big differences once', () => {
    expect(assetValueDetail(null)).toEqual({ line: '', note: null });
    expect(assetValueDetail({ siteValues: { fantasypros: 30 }, comparison: { flagged: false } }))
      .toEqual({ line: 'FantasyPros 30', note: null });
    expect(assetValueDetail({ siteValues: {}, comparison: flagged }).note).toBe(flagged.note);

    const trade = {
      valueNotes: [`Jahmyr Gibbs: ${flagged.note}`],
      targetAssets: [{ label: 'Jahmyr Gibbs (RB)', comparison: flagged }],
      yourAssets: [{ label: '2028 1st (Early)' }, null],
    };
    expect(tradeDifferenceNotes(trade)).toEqual([`Jahmyr Gibbs: ${flagged.note}`]);
    expect(tradeDifferenceNotes({ yourAssets: [{ label: 'X (WR)', comparison: flagged }] })).toEqual([`X: ${flagged.note}`]);
    expect(tradeDifferenceNotes(null)).toEqual([]);
  });
});
