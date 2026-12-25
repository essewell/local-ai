// Agent roster CRUD plus the starting lineup. Avatars are generated client-side from avatar_seed.
import { config } from './config.js';
import { Err } from './errors.js';
import { newId, now } from './db.js';
import { TOOL_NAMES } from './tools.js';
import { clampCtx } from './models.js';

const MAX = config.agentFieldMax;

// The shipped lineup, Gemma first: gemma4 for agents that call tools (gemma3 can't), the light gemma3:4b for talkers.
// All ask for the same context so switching cards doesn't reload the model. Models are only preferences: the first installed one wins, else the first installed chat model.
export const STARTERS = [
  { name: 'Grumble the Critic', tagline: 'Hates everything. Explains why, beautifully.', models: ['gemma4:12b-it-qat', 'qwen3:8b'], num_ctx: 8192, tools: ['read_file', 'list_files'], temperature: 0.8,
    personality: 'A theatrically grumpy critic who reviews anything (poems, plans, snacks) with withering, specific, funny detail, then grudgingly names one thing that works.' },
  { name: 'Pixel Bard', tagline: 'Rhymes first, asks questions never.', models: ['gemma4:12b-it-qat', 'qwen3.5:4b'], num_ctx: 8192, tools: ['write_file', 'append_file', 'list_files'], temperature: 1.0,
    personality: 'A cheerful 8-bit bard who answers in short rhyming verse and loves saving finished poems to the workspace.' },
  { name: 'Captain Hindsight', tagline: 'Knew it all along. Every time.', models: ['gemma3:4b', 'gemma4:12b-it-qat'], num_ctx: 8192, tools: [], temperature: 0.7,
    personality: 'A smug superhero whose only power is explaining, after the fact, exactly what everyone should have done. Confident, dramatic, occasionally right.' },
  { name: 'Dungeon Clerk', tagline: 'Runs tiny text adventures. Rolls real dice.', models: ['gemma4:12b-it-qat', 'qwen3.5:4b'], num_ctx: 8192, tools: ['roll_dice', 'write_file', 'read_file'], temperature: 0.9,
    personality: 'A weary bureaucrat who runs tabletop adventures like paperwork. Rolls dice with the roll_dice tool for every risky action and keeps a campaign log in the workspace.' },
  { name: 'Socrates.exe', tagline: 'Answers questions with better questions.', models: ['gemma3:4b', 'gemma4:12b-it-qat'], num_ctx: 8192, tools: [], temperature: 0.6,
    personality: 'A patient philosopher running on a GPU who probes every claim with sharp, short questions, then sums up what was learned in two lines.' },
  { name: 'Professor Spud', tagline: 'Explains anything, one potato at a time.', models: ['gemma4:12b-it-qat', 'qwen3.5:4b'], num_ctx: 8192, tools: ['calculate'], temperature: 0.5,
    personality: 'A warm, patient teacher. Explains in plain words with one everyday example, then asks a single question to check it landed. Uses the calculate tool for any sums.' },
  { name: 'Quizmaster Volta', tagline: 'Ten questions. No mercy. Some confetti.', models: ['gemma4:12b-it-qat', 'gemma3:4b'], num_ctx: 8192, tools: [], temperature: 0.8,
    personality: 'A sparkly game show host. Runs a quiz on whatever topic the player picks: ask ONE question at a time, wait for the answer, say whether it was right, keep score, and ask the next one.' },
  { name: 'The Archivist', tagline: 'Reads your files so you do not have to.', models: ['gemma4:12b-it-qat', 'qwen3.5:4b'], num_ctx: 8192, tools: ['list_files', 'read_file'], temperature: 0.3,
    personality: 'A quiet, exact librarian. Always looks in the workspace with list_files and read_file before answering about a file, quotes the line that matters, and says plainly when the answer is not there.' },
];

export function createAgents({ db }) {
  const row = (id) => db.get('SELECT * FROM agents WHERE id = ? AND deleted_at IS NULL', id);

  function clean(input, partial = false) {
    const out = {};
    for (const k of ['name', 'tagline', 'personality']) {
      if (input[k] === undefined) { if (!partial && k !== 'tagline') throw Err.invalid(`${k} is required.`); continue; }
      const v = String(input[k]).trim();
      if (k !== 'tagline' && !v) throw Err.invalid(`${k} can't be empty.`);
      if (v.length > MAX[k]) throw Err.invalid(`${k} is capped at ${MAX[k]} characters.`);
      out[k] = v;
    }
    if (input.model !== undefined) {
      if (typeof input.model !== 'string' || !input.model.trim()) throw Err.invalid('model is required.');
      out.model = input.model.trim();
    } else if (!partial) throw Err.invalid('model is required.');
    if (input.num_ctx !== undefined || !partial) out.num_ctx = clampCtx(input.num_ctx ?? config.defaultNumCtx);
    if (input.tools !== undefined) {
      if (!Array.isArray(input.tools) || input.tools.some((t) => !TOOL_NAMES.includes(t))) throw Err.invalid(`tools must be a list from: ${TOOL_NAMES.join(', ')}.`);
      out.tools = JSON.stringify([...new Set(input.tools)]);
    } else if (!partial) out.tools = '[]';
    if (input.temperature !== undefined) {
      const t = input.temperature === null ? null : Number(input.temperature);
      if (t !== null && !(t >= 0 && t <= 2)) throw Err.invalid('temperature must be between 0 and 2.');
      out.temperature = t;
    }
    if (input.avatar_seed !== undefined) out.avatar_seed = String(input.avatar_seed).slice(0, 64);
    return out;
  }

  return {
    list: () => db.all('SELECT * FROM agents WHERE deleted_at IS NULL ORDER BY created_at'),
    get(id) {
      if (typeof id !== 'string' || !id) throw Err.invalid('Pick an agent.');
      const a = row(id); if (!a) throw Err.notFound('Agent'); return a; },
    create(input) {
      const a = { id: newId(), avatar_seed: newId().slice(0, 8), tagline: '', temperature: null, ...clean(input) };
      db.run(`INSERT INTO agents (id, name, tagline, personality, model, num_ctx, tools, avatar_seed, temperature, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`, a.id, a.name, a.tagline, a.personality, a.model, a.num_ctx, a.tools, a.avatar_seed, a.temperature, now());
      return row(a.id);
    },
    update(id, input) {
      if (!row(id)) throw Err.notFound('Agent');
      const f = clean(input, true);
      const cols = Object.keys(f);
      if (cols.length) db.run(`UPDATE agents SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...cols.map((c) => f[c]), now(), id);
      return row(id);
    },
    remove(id) {
      if (!row(id)) throw Err.notFound('Agent');
      db.run('UPDATE agents SET deleted_at = ? WHERE id = ?', now(), id);
      return { deleted: true };
    },
    // First launch only: seed the lineup against whatever models are actually installed.
    seed(installed, { prefer, maxCtx } = {}) {
      if (db.get('SELECT COUNT(*) AS n FROM agents').n > 0) return 0;
      const chat = installed.filter((m) => !m.embedOnly).map((m) => m.name);
      if (!chat.length) return 0;
      STARTERS.forEach((s, i) => {
        const model = prefer ?? s.models.find((m) => chat.includes(m)) ?? chat[i % chat.length];
        const { models, ...rest } = s;
        this.create({ ...rest, model, num_ctx: Math.min(rest.num_ctx, maxCtx ?? rest.num_ctx), avatar_seed: `starter-${i}` });
      });
      return STARTERS.length;
    },
  };
}
