/**
 * Helpers for the optional Sleeper chat connection.
 *
 * Pure functions (no DB / network):
 *  - encrypt / decrypt the user's Sleeper session token at rest (AES-256-GCM)
 *  - read a token's expiry when it is a JWT
 *  - turn raw Sleeper chat messages into plain { messageId, authorId, authorName, text, createdMs }
 *
 * The Sleeper token is a full login to the user's Sleeper account. It is only
 * ever stored encrypted, never logged, and never sent to the browser.
 */

const crypto = require('crypto');

const CIPHER = 'aes-256-gcm';
const VERSION = 'v1';

/**
 * Parses SLEEPER_TOKEN_KEY: 64 hex characters or base64 for exactly 32 bytes.
 * Returns a Buffer, or null when the key is missing or the wrong size.
 */
function parseEncryptionKey(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  const key = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64');
  return key.length === 32 ? key : null;
}

function encryptSecret(plainText, key) {
  if (!key || key.length !== 32) throw new Error('Encryption key must be 32 bytes');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(CIPHER, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':');
}

/** Returns the plain text, or null if the blob is malformed, tampered with or the key is wrong. */
function decryptSecret(blob, key) {
  if (!key || key.length !== 32) return null;
  const parts = String(blob || '').split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  try {
    const [, ivB64, tagB64, dataB64] = parts;
    const decipher = crypto.createDecipheriv(CIPHER, key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** Expiry of a JWT-shaped token as a Date, or null when it is not a JWT or has no exp. */
function tokenExpiry(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const exp = Number(payload?.exp);
    if (!Number.isFinite(exp) || exp <= 0) return null;
    return new Date(exp * 1000);
  } catch {
    return null;
  }
}

function isExpired(expiresAt, now = new Date()) {
  if (!expiresAt) return false;
  const time = new Date(expiresAt).getTime();
  return Number.isFinite(time) && time <= now.getTime();
}

const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Sleeper chat text is HTML-escaped ("&#39;"); turn it back into plain text. */
function decodeHtmlEntities(text) {
  return String(text || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
    }
    const named = HTML_ENTITIES[entity.toLowerCase()];
    return named === undefined ? match : named;
  });
}

/**
 * Raw Sleeper messages -> plain chat lines, oldest first. Drops bot posts,
 * attachment-only posts (trades, polls) and anything older than sinceMs.
 */
function normalizeChatMessages(rawMessages, { sinceMs = 0 } = {}) {
  const rows = [];
  for (const raw of (Array.isArray(rawMessages) ? rawMessages : [])) {
    if (!raw || raw.author_is_bot) continue;
    const text = decodeHtmlEntities(typeof raw.text === 'string' ? raw.text : '').trim();
    if (!text) continue;
    const createdMs = Number(raw.created) || 0;
    if (sinceMs && createdMs && createdMs < sinceMs) continue;
    rows.push({
      messageId: raw.message_id ? String(raw.message_id) : null,
      authorId: raw.author_id ? String(raw.author_id) : null,
      authorName: raw.author_display_name ? String(raw.author_display_name) : null,
      text: text.slice(0, 1000),
      createdMs,
    });
  }
  return rows.sort((a, b) => a.createdMs - b.createdMs);
}

/**
 * In-memory limit on failed password attempts per key (e.g. username), so the
 * app's login can't be used to guess someone's Sleeper password.
 */
function createAttemptLimiter({ max = 5, windowMs = 15 * 60 * 1000, now = () => Date.now() } = {}) {
  const failures = new Map(); // key -> [timestamps]
  const recent = (key) => {
    const cutoff = now() - windowMs;
    const list = (failures.get(key) || []).filter((t) => t > cutoff);
    if (list.length) failures.set(key, list);
    else failures.delete(key);
    return list;
  };
  return {
    isBlocked: (key) => recent(key).length >= max,
    recordFailure: (key) => {
      const list = recent(key);
      list.push(now());
      failures.set(key, list);
    },
    reset: (key) => { failures.delete(key); },
  };
}

module.exports = {
  createAttemptLimiter,
  parseEncryptionKey,
  encryptSecret,
  decryptSecret,
  tokenExpiry,
  isExpired,
  decodeHtmlEntities,
  normalizeChatMessages,
};
