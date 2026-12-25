// Wires the services together and registers every API route. server.js just calls createApp().listen().
import http from 'node:http';
import { config } from './config.js';
import { Err } from './errors.js';
import { openDb } from './db.js';
import { createBus } from './bus.js';
import { createOllama } from './ollama.js';
import { createGpuMonitor } from './gpu.js';
import { createModels, clampCtx } from './models.js';
import { createGpuQueue } from './queue.js';
import { createSandbox } from './sandbox.js';
import { createAgents } from './agents.js';
import { createRuns } from './runs.js';
import { createArena } from './arena.js';
import { createExperiments } from './experiments.js';
import { createBench } from './bench.js';
import { createSetup } from './setup.js';
import { createMemory } from './memory.js';
import { createPages, PAGE_CSP } from './pages.js';
import { createRouter, createHandler, sseRoute } from './http.js';
import { TOOL_NAMES } from './tools.js';

export function createApp(overrides = {}) {
  const db = overrides.db ?? openDb(config.dataDir);
  const bus = createBus();
  const ollama = overrides.ollama ?? createOllama();
  const gpu = createGpuMonitor({ ollama, bus, query: overrides.gpuQuery });
  const models = createModels({ ollama, db, gpu });
  const queue = createGpuQueue({ ollama, gpu, models, bus });
  const sandbox = createSandbox({ db, bus, root: overrides.workspaceDir ?? config.workspaceDir });
  const agents = createAgents({ db });
  const memory = createMemory({ db, ollama, queue, agents });
  const runs = createRuns({ db, bus, queue, ollama, sandbox, agents, models, memory });
  const pages = createPages({ db, bus, queue, runs, agents });
  const arena = createArena({ db, bus, runs, agents, queue });
  const experiments = createExperiments({ db, bus, runs, agents, queue, sandbox });
  const bench = createBench({ db, bus, queue, ollama, models, gpu });
  const setup = createSetup({ db, bus, ollama, gpu, agents, queue, ...overrides.setup });

  const r = createRouter();
  const need = (v, name) => { if (v === undefined || v === null || v === '') throw Err.invalid(`${name} is required.`); return v; };

  r.get('/api/status', async () => {
    let version = null;
    try { version = (await ollama.version()).version; } catch { /* reported as ollama.ok=false */ }
    return { ollama: { ok: version != null, version, url: ollama.baseUrl }, gpu: gpu.state, queue: queue.snapshot(),
      desktop: !!overrides.desktop, config: { ctxChoices: config.ctxChoices, tools: TOOL_NAMES, cellMiB: config.vramCellMiB, safetyMarginMiB: config.safetyMarginMiB,
        benchMaxCells: config.benchMaxCells, benchCtxSizes: config.benchCtxSizes, maxFileBytes: config.maxFileBytes,
        maxListEntries: config.maxListEntries, historyLimit: config.historyLimit,
        charsPerTokenEstimate: config.charsPerTokenEstimate, defaultNumPredict: config.defaultNumPredict, tokenEstimateDebounceMs: config.tokenEstimateDebounceMs } };
  });
  r.get('/api/events', sseRoute(bus, () => ({ gpu: gpu.state, queue: queue.snapshot() })));

  r.get('/api/setup', () => setup.status());
  r.post('/api/setup/ollama', () => setup.getOllama());
  r.post('/api/setup/pull', ({ body }) => setup.pull(need(body.model, 'model')));
  r.post('/api/setup/cancel', () => setup.cancel());
  r.post('/api/setup/speed', ({ body }) => setup.speed(need(body.model, 'model')));
  r.post('/api/setup/finish', ({ body }) => setup.finish(body.model || undefined));

  r.get('/api/models', () => models.list());
  r.post('/api/models/fit', ({ body }) => models.fit(need(body.model, 'model'), clampCtx(body.numCtx)));

  r.get('/api/agents', () => agents.list());
  r.post('/api/agents', ({ body }) => agents.create(body));
  r.post('/api/agents/update', ({ query, body }) => agents.update(need(query.id, 'id'), body));
  r.post('/api/agents/delete', ({ query }) => agents.remove(need(query.id, 'id')));

  r.get('/api/runs', ({ query }) => runs.list(query));
  r.get('/api/run', ({ query }) => runs.get(need(query.id, 'id')));
  r.post('/api/runs', ({ body }) => runs.start(body));
  r.post('/api/runs/stop', ({ query }) => runs.stop(need(query.id, 'id')));
  r.get('/api/pages', () => pages.list());
  r.post('/api/pages', ({ body }) => pages.make(body));
  // The one route that serves model-written HTML: its own policy, stricter than the app's, and framed only by the app.
  r.get('/api/page', ({ query, res }) => {
    const html = pages.html(need(query.id, 'id'));
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_CSP, 'x-frame-options': 'SAMEORIGIN', 'cache-control': 'no-store' });
    res.end(html);
  });
  r.get('/api/memories', ({ query }) => memory.list(need(query.agent, 'agent')));
  r.post('/api/memories', ({ body }) => memory.add(need(body.agentId, 'agentId'), body.text));
  r.post('/api/memories/delete', ({ query }) => memory.remove(need(query.id, 'id')));
  r.post('/api/memories/suggest', ({ body }) => memory.suggest(need(body.runId, 'runId')));

  r.post('/api/gpu/free', () => queue.freeGpu());
  r.post('/api/gpu/resume', () => queue.resume());

  r.get('/api/arena', () => arena.list());
  r.get('/api/arena/match', ({ query }) => arena.get(need(query.id, 'id')));
  r.post('/api/arena', ({ body }) => arena.start(body));
  r.post('/api/arena/vote', ({ query, body }) => arena.vote(need(query.id, 'id'), body.winner));

  r.get('/api/experiments', () => experiments.list());
  r.get('/api/experiment', ({ query }) => experiments.get(need(query.id, 'id')));
  r.post('/api/experiments', ({ body }) => experiments.start(body));
  r.post('/api/experiments/stop', ({ query }) => experiments.stop(need(query.id, 'id')));

  r.get('/api/bench', ({ query }) => bench.list(query));
  r.post('/api/bench', ({ body }) => bench.start(body));
  r.post('/api/bench/stop', ({ query }) => bench.stop(need(query.id, 'id')));

  r.get('/api/files', ({ query }) => sandbox.list(query.path ?? '.'));
  r.get('/api/file', ({ query }) => ({ path: query.path, content: sandbox.read(need(query.path, 'path')) }));
  r.get('/api/file/history', ({ query }) => sandbox.history(query.path));
  r.get('/api/file/version', ({ query }) => sandbox.version(need(query.id, 'id')));
  // A person putting their own text file in the folder, so a card can read it. Versioned like any other write.
  r.post('/api/file/add', ({ body }) => {
    const { path: file, op } = sandbox.write(need(body.name, 'name'), body.content);
    return { path: file, op };
  });
  r.post('/api/file/undo', ({ query }) => sandbox.undo(need(query.id, 'id')));

  let server;
  const services = { db, bus, ollama, gpu, models, queue, sandbox, agents, runs, arena, experiments, bench, setup };
  return {
    ...services,
    async listen(port = config.port) {
      server = http.createServer(createHandler({ router: r, getPort: () => server.address().port, secret: overrides.secret }));
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, config.host, resolve); });
      gpu.start();
      return server.address().port;
    },
    async close() {
      gpu.stop();
      // SSE streams never end on their own; drop them now or close() waits forever and Ctrl+C hangs.
      const closed = new Promise((resolve) => (server ? server.close(resolve) : resolve()));
      server?.closeAllConnections?.();
      await closed;
      if (!overrides.db) db.close();
    },
  };
}
