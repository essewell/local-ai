// A fake Ollama /api for tests. Behaviour is chosen by model name, so each failure mode is one string away.
import http from 'node:http';

const GiB = 1024 ** 3;
export const FAKE_MODELS = {
  'fake:chat': { size: 4 * GiB },
  'fake:tools': { size: 4 * GiB },
  'fake:badtool': { size: 4 * GiB },
  'fake:oom': { size: 4 * GiB },
  'fake:cut': { size: 4 * GiB },
  'fake:huge': { size: 20 * GiB }, // never fits on 12 GB
  'fake:slow': { size: 4 * GiB },
  'fake:ttt': { size: 4 * GiB },
  'fake:stubborn': { size: 4 * GiB, behavior: 'stubborn' },
  'fake:overthink': { size: 4 * GiB }, // thinks until the output cap, never answers
  'fake:notools': { size: 4 * GiB, behavior: 'chat', noTools: true }, // like gemma3: Ollama 400s if sent tools // tic-tac-toe player: always names the lowest free square
};

const modelInfo = { 'general.architecture': 'fake', 'fake.block_count': 32, 'fake.attention.head_count': 32, 'fake.attention.head_count_kv': 8,
  'fake.attention.key_length': 128, 'fake.attention.value_length': 128, 'fake.context_length': 32768 };

// Demo catalog for `npm run dev:fake`: real-looking names mapped onto fake behaviours.
export const DEMO_MODELS = {
  'qwen3:8b': { size: 4.9 * GiB, behavior: 'story', thinks: true },
  'gemma4:12b-it-qat': { size: 6.7 * GiB, behavior: 'story' },
  'gemma3:4b': { size: 3.1 * GiB, behavior: 'tools' },
  'qwen3.5:9b': { size: 6.1 * GiB, behavior: 'story' },
  'qwen3.5:4b': { size: 3.1 * GiB, behavior: 'ttt' },
  'qwen3:30b-a3b': { size: 17.3 * GiB, behavior: 'story' },
  'nomic-embed-text:latest': { size: 0.26 * GiB, behavior: 'chat', embedOnly: true },
};

const STORY = `Line one is doing honest work. "Ice wears a new skin" is tidy, maybe too tidy, but the image lands and the count is right.

Line two is where it slides. "Hums its hymn" is alliteration wearing a choir robe. A Zamboni does not hum. It grinds, it wheezes, it leaves a wet sheen and a faint smell of propane.

Line three saves the poem. "We fall anyway" is the only line that knows what a rink is for. Verdict: 6 out of 10. Cut the hymn, keep the fall.`;

export async function startFakeOllama({ models = FAKE_MODELS, tokenMs = 0 } = {}) {
  const FAKE = models;
  const behaviorOf = (name) => FAKE[name]?.behavior ?? name.replace(/^fake:/, '');
  const loaded = new Map(); // name -> numCtx
  const calls = [];
  let down = false;
  const knobs = { loadDelayMs: 0, noTrailingNewline: false }; // loads land late; the final NDJSON line has no newline

  const server = http.createServer(async (req, res) => {
    if (down) { req.socket.destroy(); return; }
    let body = '';
    for await (const c of req) body += c;
    const json = body ? JSON.parse(body) : {};
    calls.push({ path: req.url, body: json });
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const model = json.model;
    const known = model && FAKE[model];

    switch (req.url) {
      case '/api/version': return send(200, { version: '0.0.0-fake' });
      case '/api/tags': return send(200, { models: Object.entries(FAKE).map(([name, m]) => ({ name, model: name, size: m.size, modified_at: '2026-12-01T00:00:00Z', details: { family: 'fake', parameter_size: '8B', quantization_level: 'Q4_K_M' } })) });
      case '/api/show': return known ? send(200, { capabilities: known.embedOnly ? ['embedding'] : known.noTools ? ['completion', 'vision'] : ['completion', 'tools', 'thinking'], model_info: modelInfo, details: { family: 'fake' } }) : send(404, { error: `model '${model}' not found` });
      case '/api/ps': return send(200, { models: [...loaded].map(([name, ctx]) => {
        const size = FAKE[name].size + 1 * GiB;
        const vram = Math.min(size, 10 * GiB); // anything past 10 GB "spills"
        return { name, model: name, size, size_vram: vram, context_length: ctx, expires_at: '2026-12-31T00:00:00Z' };
      }) });
      case '/api/generate':
        if (!known) return send(404, { error: `model '${model}' not found, try pulling it first` });
        if (json.keep_alive === 0) { loaded.delete(model); return send(200, { model, done: true, done_reason: 'unload' }); }
        if (knobs.loadDelayMs) { setTimeout(() => { loaded.set(model, json.options?.num_ctx ?? 2048); send(200, { model, done: true, done_reason: 'load' }); }, knobs.loadDelayMs); return; }
        loaded.set(model, json.options?.num_ctx ?? 2048);
        return send(200, { model, done: true, done_reason: 'load' });
      case '/api/pull': {
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        const say = (o) => res.write(JSON.stringify(o) + '\n');
        say({ status: 'pulling manifest' });
        if (knobs.pullError) { say({ error: knobs.pullError }); return res.end(); }
        const total = 4 * GiB;
        let i = 0;
        const step = () => {
          if (res.destroyed) return;
          if (i < 4) { say({ status: 'pulling abc123def456', digest: 'sha256:abc', total, completed: (total / 4) * ++i }); return setTimeout(step, knobs.pullStepMs ?? 0); }
          FAKE[model] = { size: total, behavior: 'chat' };
          say({ status: 'verifying sha256 digest' });
          say({ status: 'success' });
          res.end();
        };
        return step();
      }
      case '/api/chat': return chat(req, res, json, known, loaded);
      default: return send(404, { error: 'no route' });
    }
  });

  function chat(req, res, json, known, loaded) {
    const model = json.model;
    if (!known) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: `model '${model}' not found` })); }
    if (known.noTools && json.tools?.length) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: `registry.ollama.ai/library/${model} does not support tools` })); }
    loaded.set(model, json.options?.num_ctx ?? 2048);
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    const line = (o, last = false) => res.write(JSON.stringify({ model, created_at: new Date().toISOString(), ...o }) + (last ? '' : '\n'));
    const done = (n = 5) => { line({ message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 40, prompt_eval_duration: 1e8, eval_count: n, eval_duration: n * (tokenMs || 20) * 1e6 }, knobs.noTrailingNewline); res.end(); };
    const words = (s) => s.split(/(?= )/).forEach((w) => line({ message: { role: 'assistant', content: w }, done: false }));
    const toolMsgs = json.messages.filter((m) => m.role === 'tool');

    if (behaviorOf(model) === 'overthink') {
      for (let i = 0; i < 5; i++) line({ message: { role: 'assistant', content: '', thinking: 'hmm ' }, done: false });
      line({ message: { role: 'assistant', content: '' }, done: true, done_reason: 'length', prompt_eval_count: 40, prompt_eval_duration: 1e8, eval_count: 5, eval_duration: 1e8 });
      return res.end();
    }
    if (json.messages[0]?.content.includes('web pages')) {
      words('```html\n<!doctype html>\n<html><body style="font:2rem sans-serif;text-align:center">\n<h1>Potato party</h1>\n<button onclick="this.textContent=\'🥔 🎉\'">Press me</button>\n</body></html>\n```');
      return done(40);
    }
    if (behaviorOf(model) === 'oom') { line({ error: 'CUDA error: out of memory' }); return res.end(); }
    if (behaviorOf(model) === 'cut') { words('This answer will be cut'); return setTimeout(() => res.destroy(), 20); }
    if (behaviorOf(model) === 'slow') {
      let i = 0;
      const t = setInterval(() => { if (res.destroyed) return clearInterval(t); line({ message: { role: 'assistant', content: ` tick${i++}` }, done: false }); }, 30);
      req.on('close', () => clearInterval(t));
      return;
    }
    if (behaviorOf(model) === 'tools' && !toolMsgs.length) {
      line({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'write_file', arguments: { path: 'poems/zamboni.md', content: 'Ice so smooth\nthe zamboni hums\n' } } }] }, done: false });
      return done(12);
    }
    if (behaviorOf(model) === 'badtool') {
      line({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'write_file', arguments: '{"path": broken json' } }] }, done: false });
      return done(8);
    }
    // Always names the middle square; only the constrained retry gets a free one out of it.
    if (behaviorOf(model) === 'stubborn') {
      words(json.format ? JSON.stringify({ move: json.format.properties.move.enum[0] }) : 'The middle is mine. MOVE: 5');
      return done(6);
    }
    if (behaviorOf(model) === 'ttt') {
      const board = json.messages.at(-1).content.match(/(\d|X|O) \| (\d|X|O) \| (\d|X|O)/g)?.join(' ') ?? '';
      const free = board.match(/[1-9]/);
      words(`Watch this. MOVE: ${free ? free[0] : 5}`);
      return done(6);
    }
    const reply = toolMsgs.length ? `Saved it. Tool said: ${toolMsgs.at(-1).content}` : 'Hello from the fake ice. The Zamboni approves.';
    if (behaviorOf(model) === 'story' || tokenMs) {
      // Paced streaming so the UI can be watched and screenshotted mid-run.
      const text = behaviorOf(model) === 'story' ? STORY : reply;
      const parts = [...(FAKE[model]?.thinks ? ['Hmm', ' the', ' user', ' wants', ' honesty.', ' Fine.'].map((t) => ({ thinking: t })) : []),
        ...text.split(/(?= )/).map((t) => ({ content: t }))];
      let i = 0;
      const t = setInterval(() => {
        if (res.destroyed) return clearInterval(t);
        if (i >= parts.length) { clearInterval(t); return done(parts.length); }
        line({ message: { role: 'assistant', content: '', ...parts[i++] }, done: false });
      }, tokenMs || 25);
      req.on('close', () => clearInterval(t));
      return;
    }
    words(reply);
    return done(reply.split(' ').length);
  }

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    loaded,
    setDown(v) { down = v; },
    knobs,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}
