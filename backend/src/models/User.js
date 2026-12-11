const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  sleeperUsername: { type: String, required: true, unique: true, lowercase: true, trim: true },
  sleeperId: { type: String, unique: true, sparse: true },
  displayName: String,
  avatar: String,

  // Leagues this user is in (Sleeper league IDs)
  leagueIds: [String],

  // Session token (simple random string -- not a JWT, since no password auth)
  sessionToken: String,
  sessionExpires: Date,

  lastLogin: { type: Date, default: Date.now },

  // Optional "Connect Sleeper chat": the user's Sleeper session token, encrypted
  // with SLEEPER_TOKEN_KEY (AES-256-GCM). Never selected by default, never logged,
  // never sent to the browser. Used read-only to read league/draft chat.
  sleeperChat: {
    tokenEnc: { type: String, select: false },
    expiresAt: Date,
    connectedAt: Date,
    status: { type: String, enum: ['connected', 'expired'] },
  },
  // Set once Sleeper chat is connected: app login then needs the Sleeper password,
  // so nobody can open this account (and its saved Sleeper login) with just the username.
  passwordRequired: { type: Boolean, default: false },
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
