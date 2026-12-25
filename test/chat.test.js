import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createAgents } from '../src/agents.js';
import { createRuns } from '../src/runs.js';
import { createMemory } from '../src/memory.js';

// The queue is stubbed to hold jobs, so what would be sent to the model can be read without a model.
function setup(answer = '') {
  const db = openDb(':memory:');
  const jobs = [];
  const sent = [];
  const queue = { paused: false, enqueue: (j) => { jobs.push(j); return j; } };
  const ollama = { async *chat(o) { sent.push(o); yield { message: { content: answer }, done: true, eval_count: 1 }; } };
  const bus = { emit() {} };
  const agents = createAgents({ db });
  const memory = createMemory({ db, ollama, queue, agents });
  const runs = createRuns({ db, bus, queue, ollama, agents, memory });
  const agent = agents.create({ name: 'Bard', personality: 'rhymes', model: 'm:1', num_ctx: 4096 });
  const turn = async (prompt, replyTo) => {
    const { runId } = runs.start({ agentId: agent.id, prompt, replyTo });
    await jobs.at(-1).run({ signal: new AbortController().signal, load: {} });
    return runId;
  };
  return { db, jobs, sent, agents, memory, runs, agent, turn };
}

test('a reply sends the earlier turns, a new chat does not, and memories go in the system prompt', async () => {
  const { sent, memory, runs, agent, turn } = setup('hello');
  memory.add(agent.id, 'You like potatoes.');
  const first = await turn('hi');
  const second = await turn('again', first);
  assert.deepEqual(sent.at(-1).messages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
  assert.match(sent.at(-1).messages[0].content, /You like potatoes\./);
  assert.equal(runs.get(second).history[0].prompt, 'hi');
  await turn('third', second);
  assert.equal(sent.at(-1).messages.length, 6);
  await turn('fresh');
  assert.equal(sent.at(-1).messages.length, 2);
});

test('history that no longer fits the context is dropped oldest first', async () => {
  const { sent, turn } = setup('x'.repeat(7000));
  const first = await turn('one');
  const second = await turn('two', first);
  await turn('three', second);
  assert.deepEqual(sent.at(-1).messages.filter((m) => m.role === 'user').map((m) => m.content), ['two', 'three']);
});

test('suggested memories are only proposals, and repeats are left out', async () => {
  const { db, jobs, memory, agent, turn } = setup('{"facts":["You grow potatoes.","You like tea."]}');
  memory.add(agent.id, 'You like tea.');
  const id = await turn('I grow potatoes');
  const pending = memory.suggest(id);
  await jobs.at(-1).run({ signal: new AbortController().signal });
  assert.deepEqual((await pending).facts, ['You grow potatoes.']);
  assert.equal(memory.list(agent.id).length, 1);
  db.close();
});
