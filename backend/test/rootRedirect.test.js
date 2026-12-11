const test = require('node:test');
const assert = require('node:assert');

async function getRoot(frontendUrl) {
  if (frontendUrl === undefined) delete process.env.FRONTEND_URL;
  else process.env.FRONTEND_URL = frontendUrl;
  const app = require('../src/app');
  const server = app.listen(0);
  try {
    const { port } = server.address();
    return await fetch(`http://127.0.0.1:${port}/`, { redirect: 'manual' });
  } finally {
    server.close();
  }
}

test('GET / redirects to FRONTEND_URL when it is set', async () => {
  const res = await getRoot('https://example-app.vercel.app');
  assert.strictEqual(res.status, 302);
  assert.strictEqual(res.headers.get('location'), 'https://example-app.vercel.app');
});

test('GET / returns a JSON pointer when FRONTEND_URL is not set', async () => {
  const res = await getRoot(undefined);
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.ok, true);
});

test('unknown paths still return 404 JSON', async () => {
  const app = require('../src/app');
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/nope`);
    assert.strictEqual(res.status, 404);
    assert.deepStrictEqual(await res.json(), { error: 'Not found' });
  } finally {
    server.close();
  }
});
