/**
 * Display helpers for trade values from FantasyPros and DynastyProcess.
 * KeepTradeCut values are not pulled (its terms forbid automated collection);
 * the app only links to the KTC calculator.
 * Pure functions so the wording is tested; components only render the strings.
 */

const SITE_NAMES = { fantasypros: 'FantasyPros', dynastyprocess: 'DynastyProcess' };

export function siteName(key) {
  return SITE_NAMES[key] || key;
}

function formatNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(1);
}

/** "FantasyPros 51 · DynastyProcess 10,000" (sites in a fixed order). */
export function siteValuesLine(siteValues) {
  if (!siteValues) return '';
  return Object.keys(SITE_NAMES)
    .filter(k => Number(siteValues[k]) > 0)
    .map(k => `${SITE_NAMES[k]} ${formatNumber(siteValues[k])}`)
    .join(' · ');
}

/** Short headline for which chart values the trade finder is using. */
export function valueSourceHeadline(meta) {
  if (!meta) return 'Using built-in trade values';
  const fp = meta.fantasypros || {};
  const dp = meta.dynastyprocess || {};
  if (meta.primary === 'fantasypros' && fp.label) return `Values: FantasyPros ${fp.label} chart`;
  if (meta.primary === 'dynastyprocess' && dp.label) return `Values: DynastyProcess (${dp.label})`;
  return 'Using built-in trade values (April 2026 chart)';
}

/** Warnings the user should see about the value sources. */
export function valueSourceWarnings(meta) {
  if (!meta) return [];
  const warnings = [];
  const fp = meta.fantasypros || {};
  if (fp.available && fp.stale) {
    warnings.push(`The ${fp.label} FantasyPros chart may be out of date; a newer month wasn't found yet.`);
  }
  if (fp.lastError) {
    warnings.push(fp.available
      ? `The last FantasyPros check failed, so the ${fp.label} chart is still in use.`
      : 'The FantasyPros chart could not be loaded, so built-in values are in use.');
  }
  const unmatched = (fp.unmatchedCount || 0) + (fp.ambiguousCount || 0);
  if (fp.available && unmatched > 0) {
    warnings.push(`${unmatched} FantasyPros ${unmatched === 1 ? 'player' : 'players'} couldn't be matched to the app and use other values.`);
  }
  return warnings;
}

/** "FantasyPros 51 · DynastyProcess 10,000" style per-asset line, plus the flagged difference note. */
export function assetValueDetail(asset) {
  if (!asset) return { line: '', note: null };
  const line = siteValuesLine(asset.siteValues);
  const note = asset.comparison && asset.comparison.flagged ? asset.comparison.note : null;
  return { line, note };
}

/** Collect the flagged differences for a whole trade (deduplicated). */
export function tradeDifferenceNotes(trade) {
  if (!trade) return [];
  const notes = Array.isArray(trade.valueNotes) ? [...trade.valueNotes] : [];
  for (const a of [...(trade.targetAssets || []), ...(trade.yourAssets || [])]) {
    if (a?.comparison?.flagged && a.comparison.note) {
      const name = String(a.label || '').replace(/ \([A-Z]+\)$/, '');
      notes.push(`${name}: ${a.comparison.note}`);
    }
  }
  return [...new Set(notes)];
}
