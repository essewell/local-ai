// Ollama native /api client. Never /v1: tool calling breaks there. num_ctx is always explicit.
import { config } from './config.js';
import { Err, LabError } from './errors.js';

const OOM_RE = /out of memory|cudaMalloc|CUDA error|insufficient memory|failed to allocate/i;
const MISSING_RE = /not found|try pulling|no such model/i;

export function createOllama(baseUrl = config.ollamaUrl) {
  async function request(path, { method = 'GET', body, signal, timeoutMs } = {}) {
    const ctrl = timeoutMs ? AbortSignal.timeout(timeoutMs) : null;
    const sig = signal && ctrl ? AbortSignal.any([signal, ctrl]) : signal ?? ctrl ?? undefined;
    let res;
    try {
      res = await fetch(baseUrl + path, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: sig,
      });
    } catch (e) {
      if (signal?.aborted) throw Err.stopped();
      if (e?.name === 'TimeoutError') throw Err.streamCut('timed out');
      throw Err.ollamaDown(baseUrl);
    }
    if (!res.ok) throw await toError(res, body?.model);
    return res;
  }

  async function toError(res, model) {
    let msg = `HTTP ${res.status}`;
    try { msg = (await res.json()).error ?? msg; } catch { /* body wasn't JSON */ }
    if (res.status === 404 || MISSING_RE.test(msg)) return Err.modelMissing(model ?? '?');
    if (OOM_RE.test(msg)) return Err.outOfMemory(msg);
    return new LabError('OLLAMA_ERROR', `Ollama said: ${msg}`, 502);
  }

  const json = async (path, opts) => (await request(path, { timeoutMs: config.ollamaJsonTimeoutMs, ...opts })).json();

  return {
    baseUrl,
    version: () => json('/api/version'),
    tags: async () => (await json('/api/tags')).models ?? [],
    ps: async () => (await json('/api/ps')).models ?? [],
    show: (model) => json('/api/show', { method: 'POST', body: { model } }),

    // Empty-prompt generate loads the model with this context size and returns once it's resident.
    async load(model, numCtx, signal) {
      const res = await request('/api/generate', {
        method: 'POST', signal, timeoutMs: config.loadTimeoutMs,
        body: { model, prompt: '', stream: false, keep_alive: config.keepAlive, options: { num_ctx: numCtx } },
      });
      return res.json();
    },

    // Yields Ollama's download progress lines. Cancelled pulls resume where they left off next time.
    async *pull(model, signal) {
      const res = await request('/api/pull', { method: 'POST', body: { model, stream: true }, signal });
      const decoder = new TextDecoder();
      let buf = '', ok = false;
      for await (const part of res.body) {
        buf += decoder.decode(part, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const chunk = parseLine(line);
          if (chunk.error) throw new LabError('OLLAMA_ERROR', /newer version/i.test(chunk.error) ? 'Your Ollama is too old for this model. Update Ollama, then try again.' : `The download failed: ${chunk.error}`, 502);
          if (chunk.status === 'success') ok = true;
          yield chunk;
        }
      }
      if (!ok) throw Err.streamCut('the download stopped before it finished');
    },

    async unload(model) {
      const res = await request('/api/generate', { method: 'POST', timeoutMs: config.ollamaUnloadTimeoutMs, body: { model, keep_alive: 0 } });
      return res.json();
    },

    // Yields parsed NDJSON chunks. Throws LabError on OOM, missing model, idle stall or a stream that ends without done.
    async *chat({ model, messages, tools, numCtx, numPredict = config.defaultNumPredict, temperature, think, format, signal }) {
      const options = { num_ctx: numCtx, num_predict: numPredict };
      if (temperature != null) options.temperature = temperature;
      const body = { model, messages, stream: true, keep_alive: config.keepAlive, options };
      if (tools?.length) body.tools = tools;
      if (think != null) body.think = think;
      if (format) body.format = format;

      const idle = new AbortController();
      let idleTimer;
      const bump = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => idle.abort(), config.streamIdleTimeoutMs); };
      bump();
      const sig = signal ? AbortSignal.any([signal, idle.signal]) : idle.signal;

      let res;
      try {
        res = await request('/api/chat', { method: 'POST', body, signal: sig });
      } catch (e) {
        clearTimeout(idleTimer);
        if (idle.signal.aborted && !signal?.aborted) throw Err.streamCut('no response before the idle timeout');
        throw e;
      }

      const decoder = new TextDecoder();
      let buf = '';
      let sawDone = false;
      try {
        for await (const part of res.body) {
          bump();
          buf += decoder.decode(part, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const chunk = parseLine(line);
            if (chunk.error) throw OOM_RE.test(chunk.error) ? Err.outOfMemory(chunk.error) : new LabError('OLLAMA_ERROR', `Ollama said: ${chunk.error}`, 502);
            if (chunk.done) sawDone = true;
            yield chunk;
          }
        }
      } catch (e) {
        if (e instanceof LabError) throw e;
        if (signal?.aborted) throw Err.stopped();
        if (idle.signal.aborted) throw Err.streamCut(`no tokens for ${config.streamIdleTimeoutMs / 1000}s`);
        throw Err.streamCut(e?.message ?? 'connection dropped');
      } finally {
        clearTimeout(idleTimer);
      }
      if (buf.trim()) {
        const chunk = parseLine(buf.trim());
        if (chunk.error) throw OOM_RE.test(chunk.error) ? Err.outOfMemory(chunk.error) : new LabError('OLLAMA_ERROR', `Ollama said: ${chunk.error}`, 502);
        if (chunk.done) sawDone = true;
        yield chunk;
      }
      if (!sawDone) throw Err.streamCut('connection closed mid-answer');
    },
  };
}

function parseLine(line) {
  try { return JSON.parse(line); } catch { throw Err.streamCut('Ollama sent a line that was not JSON'); }
}
