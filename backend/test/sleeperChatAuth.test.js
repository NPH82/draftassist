const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const {
  createAttemptLimiter,
  parseEncryptionKey,
  encryptSecret,
  decryptSecret,
  tokenExpiry,
  isExpired,
  decodeHtmlEntities,
  normalizeChatMessages,
} = require('../src/utils/sleeperChatAuth');

const HEX_KEY = 'a'.repeat(64);

test('parseEncryptionKey accepts 64 hex chars or base64 of 32 bytes', () => {
  assert.equal(parseEncryptionKey(HEX_KEY).length, 32);
  const b64 = crypto.randomBytes(32).toString('base64');
  assert.equal(parseEncryptionKey(` ${b64} `).length, 32);
  assert.equal(parseEncryptionKey(''), null);
  assert.equal(parseEncryptionKey(undefined), null);
  assert.equal(parseEncryptionKey('abc'), null);
  assert.equal(parseEncryptionKey(crypto.randomBytes(16).toString('base64')), null);
});

test('encrypt then decrypt round-trips, and output never contains the token', () => {
  const key = parseEncryptionKey(HEX_KEY);
  const blob = encryptSecret('secret-token-123', key);
  assert.match(blob, /^v1:/);
  assert.ok(!blob.includes('secret-token-123'));
  assert.equal(decryptSecret(blob, key), 'secret-token-123');
  assert.notEqual(encryptSecret('secret-token-123', key), blob); // fresh IV each time
});

test('decryptSecret returns null for a wrong key, tampering or bad input', () => {
  const key = parseEncryptionKey(HEX_KEY);
  const blob = encryptSecret('tok', key);
  assert.equal(decryptSecret(blob, parseEncryptionKey('b'.repeat(64))), null);
  const parts = blob.split(':');
  parts[3] = Buffer.from('zzz').toString('base64');
  assert.equal(decryptSecret(parts.join(':'), key), null);
  assert.equal(decryptSecret('v2:a:b:c', key), null);
  assert.equal(decryptSecret('garbage', key), null);
  assert.equal(decryptSecret(null, key), null);
  assert.equal(decryptSecret(blob, null), null);
});

test('encryptSecret refuses a missing or short key', () => {
  assert.throws(() => encryptSecret('x', null), /32 bytes/);
  assert.throws(() => encryptSecret('x', Buffer.alloc(8)), /32 bytes/);
});

function jwt(payload) {
  const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${enc({ alg: 'HS256' })}.${enc(payload)}.sig`;
}

test('tokenExpiry reads a JWT exp, else null', () => {
  assert.equal(tokenExpiry(jwt({ exp: 2000000000 })).toISOString(), new Date(2000000000 * 1000).toISOString());
  assert.equal(tokenExpiry(jwt({ sub: 'x' })), null);
  assert.equal(tokenExpiry(jwt({ exp: -5 })), null);
  assert.equal(tokenExpiry('not-a-jwt'), null);
  assert.equal(tokenExpiry('a.%%%.c'), null);
  assert.equal(tokenExpiry(null), null);
});

test('isExpired compares to now and treats unknown as not expired', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  assert.equal(isExpired(null, now), false);
  assert.equal(isExpired('2026-12-11T11:59:59Z', now), true);
  assert.equal(isExpired(new Date('2026-12-12T00:00:00Z'), now), false);
  assert.equal(isExpired('not a date', now), false);
  assert.equal(typeof isExpired(new Date(Date.now() + 60000)), 'boolean');
});

test('decodeHtmlEntities handles named, decimal and hex entities', () => {
  assert.equal(decodeHtmlEntities('I&#39;ll take Ja&#x27;Kobi &amp; co &lt;3 &quot;RB&quot;&nbsp;'), 'I\'ll take Ja\'Kobi & co <3 "RB" ');
  assert.equal(decodeHtmlEntities('&unknown; &#0; &#xFFFFFFF;'), '&unknown; &#0; &#xFFFFFFF;');
  assert.equal(decodeHtmlEntities(null), '');
});

test('normalizeChatMessages drops bots, empty and old posts and sorts oldest first', () => {
  const rows = normalizeChatMessages([
    { message_id: 3, author_id: 'u2', author_display_name: 'B', text: 'Taking Nate Sheppard', created: 3000 },
    { message_id: 1, author_id: 'u1', author_display_name: 'A', text: 'I&#39;ll take Caleb Hawkins', created: 2000 },
    { message_id: 2, author_is_bot: true, text: 'bot post', created: 2500 },
    { message_id: 4, text: '   ', created: 2600 },
    { message_id: 5, text: null, created: 2700 },
    { message_id: 6, text: 'too old', created: 500 },
    { text: 'x'.repeat(1200) },
    null,
  ], { sinceMs: 1000 });
  assert.deepEqual(rows.map((r) => r.messageId), [null, '1', '3']);
  assert.equal(rows[1].text, "I'll take Caleb Hawkins");
  assert.equal(rows[1].authorName, 'A');
  assert.equal(rows[0].text.length, 1000);
  assert.equal(rows[0].authorId, null);
  assert.deepEqual(normalizeChatMessages('nope'), []);
  assert.equal(normalizeChatMessages([{ text: 'hi', created: 1 }]).length, 1);
});

test('attempt limiter blocks after max failures within the window and resets', () => {
  let clock = 0;
  const limiter = createAttemptLimiter({ max: 2, windowMs: 100, now: () => clock });
  assert.equal(limiter.isBlocked('nic'), false);
  limiter.recordFailure('nic');
  limiter.recordFailure('nic');
  assert.equal(limiter.isBlocked('nic'), true);
  assert.equal(limiter.isBlocked('other'), false);
  clock = 150;
  assert.equal(limiter.isBlocked('nic'), false);
  limiter.recordFailure('nic');
  limiter.recordFailure('nic');
  limiter.reset('nic');
  assert.equal(limiter.isBlocked('nic'), false);
  const defaults = createAttemptLimiter();
  defaults.recordFailure('x');
  assert.equal(defaults.isBlocked('x'), false);
});
