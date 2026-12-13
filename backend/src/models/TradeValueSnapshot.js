const mongoose = require('mongoose');

// Latest trade value data per source (one document per source, replaced on refresh).
// Kept in the database only: third-party values are never committed to the repo.
const tradeValueSnapshotSchema = new mongoose.Schema({
  source: { type: String, required: true, unique: true, enum: ['fantasypros', 'dynastyprocess'] },
  label: String,            // e.g. "December 2026" (FP) or "Week of 2026-12-08" (DP)
  month: Number,            // FP chart month (1-12)
  year: Number,             // FP chart year
  sourceUrl: String,
  scrapeDate: String,       // DP scrape_date
  fetchedAt: Date,          // when this data was downloaded
  checkedAt: Date,          // last time we looked for a newer edition
  lastError: String,        // last refresh error (data above is kept as the fallback)
  players: [mongoose.Schema.Types.Mixed],   // { name, position, team, ..., sleeperId? }
  picks: [mongoose.Schema.Types.Mixed],     // [{ year, picks: [{ label, value1qb, valueSf }] }]
  allOther: mongoose.Schema.Types.Mixed,    // FP "All Other QBs" etc. by position
  matchedCount: Number,
  unmatched: [mongoose.Schema.Types.Mixed],
  ambiguous: [mongoose.Schema.Types.Mixed],
  matchVersion: Number, // matching rules version used for players[]
}, { timestamps: true });

module.exports = mongoose.model('TradeValueSnapshot', tradeValueSnapshotSchema);
