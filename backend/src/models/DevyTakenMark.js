const mongoose = require('mongoose');

// A devy prospect a league member marked as taken during a live draft (one tap,
// or confirmed from pasted league chat). Active marks (undoneAt null) exclude the
// player from that league's available pool until the commissioner sheet catches up.
const devyTakenMarkSchema = new mongoose.Schema({
  leagueId: { type: String, required: true, index: true },
  playerName: { type: String, required: true },
  position: String,
  playerSleeperId: String,
  markedBySleeperId: { type: String, required: true },
  source: { type: String, enum: ['tap', 'chat'], default: 'tap' },
  undoneAt: { type: Date, default: null },
}, { timestamps: true });

devyTakenMarkSchema.index({ leagueId: 1, undoneAt: 1, createdAt: -1 });

module.exports = mongoose.model('DevyTakenMark', devyTakenMarkSchema);
