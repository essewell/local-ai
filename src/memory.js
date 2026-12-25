// What a card remembers about the person. Nothing is stored unless they type it or tick it.
import { config } from './config.js';
import { Err, LabError } from './errors.js';
import { newId, now } from './db.js';

const SCHEMA = { type: 'object', properties: { facts: { type: 'array', items: { type: 'string' } } }, required: ['facts'] };
const ASK = `From the messages below, written by one person, list up to 3 lasting facts about that person that would help in a later chat: their name, what they like, what they are working on.
Each fact is one short sentence starting with "You". Only use what they said about themselves. If there is nothing, return an empty list.`;

export function createMemory({ db, ollama, queue, agents }) {
  const list = (agentId) => db.all('SELECT id, text FROM memories WHERE agent_id = ? AND deleted_at IS NULL ORDER BY created_at', agentId);

  function add(agentId, text) {
    agents.get(agentId);
    const t = String(text ?? '').trim();
    if (!t) throw Err.invalid('Type something to remember.');
    if (t.length > config.memoryLineMax) throw Err.invalid(`Keep it under ${config.memoryLineMax} characters.`);
    if (list(agentId).length >= config.memoryLines) throw Err.invalid(`This card remembers ${config.memoryLines} things already. Forget one first.`);
    const id = newId();
    db.run('INSERT INTO memories (id, agent_id, text, created_at) VALUES (?,?,?,?)', id, agentId, t, now());
    return { id, text: t };
  }

  function remove(id) {
    if (!db.run('UPDATE memories SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL', now(), id).changes) throw Err.notFound('Memory');
    return { deleted: true };
  }

  // Asks the card's own model what is worth keeping from a chat. It only proposes; add() is what saves.
  async function suggest(runId) {
    const run = db.get("SELECT * FROM runs WHERE id = ? AND kind = 'run'", runId);
    if (!run) throw Err.notFound('Chat');
    const agent = agents.get(run.agent_id);
    const thread = run.thread_id ?? run.id;
    const said = db.all('SELECT prompt FROM runs WHERE (id = ? OR thread_id = ?) AND created_at <= ? ORDER BY created_at', thread, thread, run.created_at)
      .map((r) => r.prompt).join('\n').slice(-config.memorySourceChars);
    let answer = '';
    await new Promise((resolve, reject) => {
      queue.enqueue({
        kind: 'memory', label: `${agent.name} · remembering`, model: agent.model, numCtx: agent.num_ctx,
        run: async ({ signal }) => {
          const messages = [{ role: 'system', content: ASK }, { role: 'user', content: said }];
          for await (const c of ollama.chat({ model: agent.model, numCtx: agent.num_ctx, messages, format: SCHEMA, numPredict: config.memoryPredict, temperature: 0, think: false, signal })) {
            answer += c.message?.content ?? '';
          }
          resolve();
        },
        onError: reject,
      });
    });
    let facts;
    try { facts = JSON.parse(answer).facts; } catch { throw new LabError('BAD_ANSWER', `${agent.name} didn't answer in a usable way. Add it by hand instead.`, 502); }
    const known = new Set(list(agent.id).map((m) => m.text.toLowerCase()));
    return { facts: (Array.isArray(facts) ? facts : []).map((f) => String(f).trim().slice(0, config.memoryLineMax))
      .filter((f) => f && !known.has(f.toLowerCase())).slice(0, 3) };
  }

  return { list, add, remove, suggest };
}
