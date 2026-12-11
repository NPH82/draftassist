/**
 * Auth routes
 * Login via Sleeper username only (no password -- public Sleeper API).
 */

const express = require('express');
const crypto = require('crypto');
const router = express.Router();

const sleeperService = require('../services/sleeperService');
const sleeperPrivateApi = require('../services/sleeperPrivateApi');
const User = require('../models/User');
const { requireAuth } = require('../middleware/auth');
const {
  parseEncryptionKey,
  encryptSecret,
  tokenExpiry,
  createAttemptLimiter,
} = require('../utils/sleeperChatAuth');

const passwordAttempts = createAttemptLimiter({ max: 5, windowMs: 15 * 60 * 1000 });
const TOO_MANY_ATTEMPTS = 'Too many wrong passwords. Try again in 15 minutes.';

const SLEEPER_LOGIN_FAILURE_STATUS = { bad_login: 401, unauthorized: 401, captcha: 503, unreachable: 503 };

function sleeperChatSummary(user) {
  const chat = user?.sleeperChat || {};
  return {
    connected: chat.status === 'connected',
    status: chat.status || 'not_connected',
    expiresAt: chat.expiresAt || null,
  };
}

/**
 * Signs in to Sleeper with the user's password and returns the fields to save,
 * or throws a SleeperPrivateApiError. The password is used for this one call and
 * never stored or logged. The token must belong to the same Sleeper account.
 */
async function signInToSleeper(sleeperUser, password, key) {
  const result = await sleeperPrivateApi.login(sleeperUser.username || sleeperUser.user_id, password);
  if (result.userId && result.userId !== String(sleeperUser.user_id)) {
    throw new sleeperPrivateApi.SleeperPrivateApiError('That password signed in to a different Sleeper account', 'bad_login');
  }
  if (!key) return null;
  return {
    'sleeperChat.tokenEnc': encryptSecret(result.token, key),
    'sleeperChat.expiresAt': tokenExpiry(result.token),
    'sleeperChat.connectedAt': new Date(),
    'sleeperChat.status': 'connected',
  };
}

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || typeof username !== 'string' || username.trim().length === 0) {
    return res.status(400).json({ error: 'Username is required' });
  }

  const cleanUsername = username.trim().toLowerCase();

  // Validate against Sleeper API
  let sleeperUser;
  try {
    sleeperUser = await sleeperService.getUser(cleanUsername);
  } catch (err) {
    if (err.response?.status === 404) {
      return res.status(404).json({ error: 'Sleeper username not found' });
    }
    return res.status(502).json({ error: 'Failed to reach Sleeper API' });
  }

  if (!sleeperUser || !sleeperUser.user_id) {
    return res.status(404).json({ error: 'Sleeper username not found' });
  }

  // Once Sleeper chat is connected, the Sleeper password is required to open
  // the app (it is checked against Sleeper and also refreshes the saved login).
  const existing = await User.findOne({ sleeperId: sleeperUser.user_id }).select('passwordRequired').lean();
  let chatFields = null;
  if (existing?.passwordRequired) {
    if (!password || typeof password !== 'string') {
      return res.status(401).json({ error: 'Enter your Sleeper password', passwordRequired: true });
    }
    if (passwordAttempts.isBlocked(sleeperUser.user_id)) {
      return res.status(429).json({ error: TOO_MANY_ATTEMPTS, passwordRequired: true });
    }
    try {
      chatFields = await signInToSleeper(sleeperUser, password, parseEncryptionKey(process.env.SLEEPER_TOKEN_KEY));
      passwordAttempts.reset(sleeperUser.user_id);
    } catch (err) {
      if (err.code === 'bad_login' || err.code === 'unauthorized') {
        passwordAttempts.recordFailure(sleeperUser.user_id);
        return res.status(401).json({ error: 'Sleeper did not accept that password', passwordRequired: true });
      }
      // Sleeper couldn't check the password (down, captcha, changed API). Don't lock
      // the user out of the app: let them in, but drop the saved chat login so it
      // can't be used until they reconnect chat.
      console.warn('[Auth] Sleeper password check unavailable:', err.code || 'error');
      chatFields = { 'sleeperChat.tokenEnc': null, 'sleeperChat.status': 'expired' };
    }
  }

  // Upsert user in DB
  const sessionToken = crypto.randomBytes(32).toString('hex');
  const sessionExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  const user = await User.findOneAndUpdate(
    { sleeperId: sleeperUser.user_id },
    {
      sleeperUsername: cleanUsername,
      sleeperId: sleeperUser.user_id,
      displayName: sleeperUser.display_name,
      avatar: sleeperUser.avatar,
      sessionToken,
      sessionExpires,
      lastLogin: new Date(),
      ...(chatFields || {}),
    },
    { upsert: true, returnDocument: 'after' }
  );

  res.json({
    token: sessionToken,
    user: {
      sleeperId: user.sleeperId,
      username: user.sleeperUsername,
      displayName: user.displayName,
      avatar: user.avatar,
      sleeperChat: sleeperChatSummary(user),
    },
  });
});

// POST /api/auth/sleeper-connect  { password }
// Optional: sign in to Sleeper once so the app can read league and draft chat
// during live drafts. Stores only the encrypted session token, never the password.
router.post('/sleeper-connect', requireAuth, async (req, res) => {
  const { password } = req.body || {};
  if (!password || typeof password !== 'string') {
    return res.status(400).json({ error: 'Enter your Sleeper password' });
  }
  const key = parseEncryptionKey(process.env.SLEEPER_TOKEN_KEY);
  if (!key) {
    return res.status(503).json({ error: 'Chat connection is not set up on the server yet (SLEEPER_TOKEN_KEY is missing)' });
  }
  if (passwordAttempts.isBlocked(req.user.sleeperId)) {
    return res.status(429).json({ error: TOO_MANY_ATTEMPTS });
  }
  try {
    const fields = await signInToSleeper(
      { user_id: req.user.sleeperId, username: req.user.sleeperUsername },
      password,
      key
    );
    const user = await User.findOneAndUpdate(
      { _id: req.user._id },
      { ...fields, passwordRequired: true },
      { returnDocument: 'after' }
    ).lean();
    passwordAttempts.reset(req.user.sleeperId);
    res.json({ sleeperChat: sleeperChatSummary(user) });
  } catch (err) {
    if (err.code === 'bad_login' || err.code === 'unauthorized') passwordAttempts.recordFailure(req.user.sleeperId);
    const status = SLEEPER_LOGIN_FAILURE_STATUS[err.code] || 502;
    const message = err.code === 'bad_login' || err.code === 'unauthorized'
      ? (err.message.includes('different') ? err.message : 'Sleeper did not accept that password')
      : err.message;
    res.status(status).json({ error: message });
  }
});

// POST /api/auth/sleeper-disconnect  -- deletes the saved Sleeper login
router.post('/sleeper-disconnect', requireAuth, async (req, res) => {
  await User.updateOne(
    { _id: req.user._id },
    { $unset: { sleeperChat: 1 }, $set: { passwordRequired: false } }
  );
  res.json({ sleeperChat: sleeperChatSummary(null) });
});

// POST /api/auth/logout
router.post('/logout', async (req, res) => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (token) {
    await User.findOneAndUpdate({ sessionToken: token }, { sessionToken: null }).catch(() => {});
  }
  res.json({ ok: true });
});

// GET /api/auth/me
router.get('/me', async (req, res) => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Not authenticated' });

  const user = await User.findOne({ sessionToken: token, sessionExpires: { $gt: new Date() } }).lean();
  if (!user) return res.status(401).json({ error: 'Session expired' });

  res.json({
    sleeperId: user.sleeperId,
    username: user.sleeperUsername,
    displayName: user.displayName,
    avatar: user.avatar,
    sleeperChat: sleeperChatSummary(user),
  });
});

module.exports = router;
