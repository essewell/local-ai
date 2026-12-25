import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, until } from './helpers.js';
import { calculate } from '../src/tools.js';

test('calculate does sums and refuses anything that is not one', () => {
  assert.equal(calculate('2 + 3 * 4'), 14);
  assert.equal(calculate('(12.5*4)/3'), 16.6666666667);
  assert.equal(calculate('-2^2'), -4);
  for (const bad of ['process.exit()', '1/0', '2 +', '(1', '']) assert.throws(() => calculate(bad), /work out/);
});

test('a taken square is asked about again instead of forfeiting', async (t) => {
  const app = await boot();
  t.after(() => app.close());
  const make = async (name) => (await app.post('/api/agents', { name, personality: 'p', model: 'fake:stubborn', num_ctx: 4096 })).json.id;
  const { json } = await app.post('/api/experiments', { kind: 'tictactoe', agentIds: [await make('A'), await make('B')] });
  const done = await until(async () => { const e = (await app.get(`/api/experiment?id=${json.id}`)).json; return e.status === 'done' && e; }, { timeoutMs: 15000 });
  assert.equal(done.result.transcript.filter((m) => m.foul).length, 0);
  assert.equal(done.result.transcript[1].retried, true);
});

test('a person can add a text file, and only inside the folder', async (t) => {
  const app = await boot();
  t.after(() => app.close());
  assert.equal((await app.post('/api/file/add', { name: 'list.txt', content: 'potatoes' })).json.path, 'list.txt');
  assert.equal((await app.get('/api/file?path=list.txt')).json.content, 'potatoes');
  assert.equal((await app.post('/api/file/add', { name: '../escape.txt', content: 'x' })).json.error.code, 'PATH_REJECTED');
});
