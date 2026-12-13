const test = require('node:test');
const assert = require('node:assert/strict');

const llm = require('../src/services/tradeAdvisorLlm');

const env = { ANTHROPIC_API_KEY: 'test-key' };
const report = { leagueName: 'L', weakSpots: [{ key: 'TE', rank: 12, teams: 12 }], ideas: [{ id: 'a' }] };

function fakeClient(response, calls = []) {
  return {
    beta: {
      messages: {
        create: async (req) => {
          calls.push(req);
          if (response instanceof Error) throw response;
          return response;
        },
      },
    },
  };
}

const okText = JSON.stringify({ teamSummary: 'TE is weak.', ideas: [{ id: 'a', writeup: 'Do it.', pitch: 'Deal?' }] });

test('off without a key', async () => {
  llm._resetForTests();
  assert.equal(llm.isConfigured({}), false);
  assert.equal(llm.isConfigured(env), true);
  assert.equal((await llm.writeUpReport(report, { env: {} })).status, 'not_configured');
  assert.equal((await llm.writeUpReport({ weakSpots: [] }, { env })).status, 'no_ideas');
  assert.equal((await llm.writeUpReport(null, { env })).status, 'no_ideas');
});

test('writes up, caches, and sends a structured request', async () => {
  llm._resetForTests();
  const calls = [];
  const client = fakeClient({ stop_reason: 'end_turn', model: 'claude-opus-5-5', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: okText }] }, calls);
  const first = await llm.writeUpReport(report, { env, client, userId: 'u' });
  assert.equal(first.status, 'ok');
  assert.equal(first.teamSummary, 'TE is weak.');
  assert.deepEqual(first.ideas, { a: { writeup: 'Do it.', pitch: 'Deal?' } });
  assert.equal(calls[0].model, llm.DEFAULT_MODEL);
  assert.equal(calls[0].output_config.format.type, 'json_schema');
  assert.equal(calls[0].fallbacks, 'default');
  const second = await llm.writeUpReport(report, { env, client, userId: 'u' });
  assert.equal(second.cached, true);
  assert.equal(calls.length, 1);
  await llm.writeUpReport(report, { env: { ...env, TRADE_ADVISOR_MODEL: 'claude-sonnet-5-5' }, client, userId: 'u' });
  assert.equal(calls[1].model, 'claude-sonnet-5-5');
});

test('handles refusals, bad shapes, errors and the hourly limit', async () => {
  llm._resetForTests();
  const quiet = console.warn;
  console.warn = () => {};
  try {
    const r = (n) => ({ ...report, leagueName: `L${n}` });
    assert.equal((await llm.writeUpReport(r(1), { env, client: fakeClient({ stop_reason: 'refusal', content: [] }) })).status, 'refused');
    assert.equal((await llm.writeUpReport(r(2), { env, client: fakeClient({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'oops' }] }) })).status, 'error');
    assert.equal((await llm.writeUpReport(r(3), { env, client: fakeClient({ stop_reason: 'end_turn' }) })).status, 'error');
    assert.equal((await llm.writeUpReport(r(4), { env, client: fakeClient(Object.assign(new Error('boom'), { status: 500 })) })).status, 'error');
    assert.equal((await llm.writeUpReport(r(5), { env, client: fakeClient(new Error('no status')) })).status, 'error');
    const ok = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'text', text: okText }] });
    for (let i = 6; i <= llm.USER_LIMIT_PER_HOUR; i += 1) await llm.writeUpReport(r(i), { env, client: ok });
    assert.equal((await llm.writeUpReport(r(99), { env, client: ok })).status, 'rate_limited');
    assert.equal((await llm.writeUpReport(r(99), { env, client: ok, now: Date.now() + 2 * 60 * 60 * 1000 })).status, 'ok');
  } finally {
    console.warn = quiet;
  }
});
