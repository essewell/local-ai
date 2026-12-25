import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, until } from './helpers.js';
import { extractHtml } from '../src/pages.js';

test('the page is found inside whatever the model wrapped it in', () => {
  assert.equal(extractHtml('Sure!\n```html\n<!doctype html><html><body>a</body></html>\n```\nEnjoy'), '<!doctype html><html><body>a</body></html>');
  assert.equal(extractHtml('Here: <html><body>b</body></html> done'), '<html><body>b</body></html>');
  assert.equal(extractHtml('```html\n<!doctype html><html><body>cut off'), '<!doctype html><html><body>cut off');
  assert.equal(extractHtml('I cannot do that.'), null);
});

test('a made page is served locked: no network, no app, sandboxed', async (t) => {
  const app = await boot();
  t.after(() => app.close());
  const { json } = await app.post('/api/pages', { prompt: 'potato party', model: 'fake:chat' });
  await until(async () => (await app.get(`/api/run?id=${json.runId}`)).json.run.status === 'done');
  const res = await fetch(`${app.base}/api/page?id=${json.runId}`);
  assert.match(await res.text(), /Potato party/);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /sandbox allow-scripts(;|$)/);
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /allow-same-origin|connect-src|https?:/);
  assert.equal((await app.get('/api/pages')).json[0].title, 'potato party');
  // A page only lists once after being changed.
  const next = (await app.post('/api/pages', { prompt: 'bigger', model: 'fake:chat', from: json.runId })).json.runId;
  await until(async () => (await app.get(`/api/run?id=${next}`)).json.run.status === 'done');
  assert.deepEqual((await app.get('/api/pages')).json.map((p) => p.id), [next]);
});

test('WebRTC is taken away before the page runs, without breaking the doctype', async () => {
  const { lockPage } = await import('../src/pages.js');
  assert.match(lockPage('<!doctype html><html></html>'), /^<!doctype html><script>.*RTCPeerConnection.*<\/script><html>/);
  assert.match(lockPage('<div>x</div>'), /^<script>.*<\/script><div>/);
});
