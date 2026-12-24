import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';

test('with a launch secret, the API answers only the window that holds it', async () => {
  const db = openDb(':memory:');
  const app = createApp({ db, secret: 's3cret', gpuQuery: async () => ({ ok: false }), ollama: { version: async () => ({ version: 'x' }), ps: async () => [], tags: async () => [], baseUrl: 'x' } });
  const port = await app.listen(0);
  const get = (cookie) => fetch(`http://127.0.0.1:${port}/api/agents`, { headers: cookie ? { cookie } : {} });
  assert.equal((await get()).status, 403);
  assert.equal((await get('spuddeck=wrong')).status, 403);
  assert.equal((await get('other=1; spuddeck=s3cret')).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
  await app.close();
  db.close();
});
