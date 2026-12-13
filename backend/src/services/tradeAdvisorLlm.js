/**
 * Optional AI write-up for a team report (Claude, via the Anthropic SDK).
 *
 * Off unless ANTHROPIC_API_KEY is set on the server. The rule-based report works
 * without it. TRADE_ADVISOR_MODEL overrides the model (default claude-opus-5-5).
 * Results are cached in memory for 6 hours per report, and each user is limited to
 * a few write-ups per hour to keep the bill predictable.
 */

const crypto = require('node:crypto');
const { ADVISOR_SCHEMA, buildAdvisorMessages, parseAdvisorResponse } = require('../utils/tradeAdvisorPrompt');

const DEFAULT_MODEL = 'claude-opus-5-5';
const CACHE_MS = 6 * 60 * 60 * 1000;
const USER_LIMIT_PER_HOUR = 12;

const cache = new Map(); // hash -> { value, at }
const usage = new Map(); // userId -> [timestamps]

function isConfigured(env = process.env) {
  return Boolean(env.ANTHROPIC_API_KEY);
}

function defaultClient() {
  const Anthropic = require('@anthropic-ai/sdk');
  return new Anthropic();
}

function underLimit(userId, now) {
  const recent = (usage.get(userId) || []).filter(t => now - t < 60 * 60 * 1000);
  usage.set(userId, recent);
  return recent.length < USER_LIMIT_PER_HOUR;
}

/**
 * Returns { status: 'ok', teamSummary, ideas, model } or { status, message } where
 * status is not_configured | no_ideas | rate_limited | refused | error.
 */
async function writeUpReport(report, { userId = 'anon', env = process.env, client = null, now = Date.now() } = {}) {
  if (!isConfigured(env)) {
    return { status: 'not_configured', message: 'AI write-ups are off. They turn on when ANTHROPIC_API_KEY is set on the server.' };
  }
  if (!report || (report.weakSpots || []).length === 0) {
    return { status: 'no_ideas', message: 'No weak spots to write up for this team.' };
  }

  const { system, messages } = buildAdvisorMessages(report);
  const model = env.TRADE_ADVISOR_MODEL || DEFAULT_MODEL;
  const hash = crypto.createHash('sha256').update(JSON.stringify({ model, system, messages })).digest('hex');
  const hit = cache.get(hash);
  if (hit && now - hit.at < CACHE_MS) return { ...hit.value, cached: true };

  if (!underLimit(userId, now)) {
    return { status: 'rate_limited', message: `AI write-ups are limited to ${USER_LIMIT_PER_HOUR} an hour. Try again later.` };
  }
  usage.get(userId).push(now);

  try {
    const api = client || defaultClient();
    const response = await api.beta.messages.create({
      model,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: ADVISOR_SCHEMA } },
      system,
      messages,
    });
    if (response.stop_reason === 'refusal') {
      return { status: 'refused', message: 'The AI model declined to write this one up.' };
    }
    const text = (response.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    const parsed = parseAdvisorResponse(text, (report.ideas || []).map(i => i.id));
    if (!parsed) return { status: 'error', message: 'The AI write-up came back in an unexpected shape.' };
    const value = { status: 'ok', model: response.model || model, ...parsed };
    cache.set(hash, { value, at: now });
    return value;
  } catch (err) {
    console.warn(`[TradeAdvisor] Write-up failed: ${err.status || ''} ${err.message}`);
    return { status: 'error', message: 'The AI write-up failed. The suggestions above still stand.' };
  }
}

function _resetForTests() {
  cache.clear();
  usage.clear();
}

module.exports = { writeUpReport, isConfigured, DEFAULT_MODEL, USER_LIMIT_PER_HOUR, _resetForTests };
