// Shared live state: one EventSource on /api/events, a tiny subscribe/useStore hook, toasts, alerts and fit cache.
import { useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { api } from './api.js';

const state = {
  conn: 'connecting', // connecting | open | reconnecting
  gpu: null,          // { gpu, loaded, budget, ollamaOk, at }
  queue: null,        // { paused, current, pending, onDeck }
  live: null,         // { runId, tps, tokensOut } from the newest stats event
  toasts: [],
  alerts: [],
  fits: {},           // "model@numCtx" -> { fit } | { error }
};
const subs = new Set();
const handlers = new Map();

export const getState = () => state;

export function setState(patch) {
  Object.assign(state, typeof patch === 'function' ? patch(state) : patch);
  for (const fn of subs) fn();
}

export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }

// Re-renders only when the selected value changes (by identity).
export function useStore(select) {
  const [, force] = useState(0);
  const sel = useRef(select);
  sel.current = select;
  const value = select(state);
  const last = useRef(value);
  last.current = value;
  useEffect(() => subscribe(() => { if (sel.current(state) !== last.current) force((n) => n + 1); }), []);
  return value;
}

// Raw event channel for SSE types plus local ones ('reconnected').
export function on(type, fn) {
  if (!handlers.has(type)) handlers.set(type, new Set());
  handlers.get(type).add(fn);
  return () => handlers.get(type).delete(fn);
}
const emit = (type, data) => handlers.get(type)?.forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } });

export function useEvent(type, fn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => on(type, (d) => ref.current(d)), [type]);
}

// ---- toasts and alerts ----
let nextId = 1;
export function toast({ tone = 'info', title, body = '', ttl = tone === 'danger' ? 9000 : 5000 }) {
  const id = nextId++;
  setState((s) => ({ toasts: [...s.toasts, { id, tone, title, body }].slice(-4) }));
  if (ttl) setTimeout(() => dismissToast(id), ttl);
  return id;
}
export const dismissToast = (id) => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

export function pushAlert(alert) {
  const id = nextId++;
  setState((s) => ({ alerts: [{ id, at: Date.now(), ...alert }, ...s.alerts].slice(0, 3) }));
}
export const dismissAlert = (id) => setState((s) => ({ alerts: s.alerts.filter((a) => a.id !== id) }));

// ---- fit cache: one POST /api/models/fit per model + context, refreshed when the loaded set changes ----
const inflight = new Set();
const fitKey = (model, numCtx) => `${model}@${numCtx}`;

async function fetchFit(model, numCtx) {
  const key = fitKey(model, numCtx);
  if (inflight.has(key)) return;
  inflight.add(key);
  try {
    const fit = await api.post('/api/models/fit', { model, numCtx });
    setState((s) => ({ fits: { ...s.fits, [key]: { fit } } }));
  } catch (error) {
    setState((s) => ({ fits: { ...s.fits, [key]: { error } } }));
  } finally {
    inflight.delete(key);
  }
}

export function useFit(model, numCtx) {
  const key = fitKey(model, numCtx);
  const entry = useStore((s) => s.fits[key]);
  useEffect(() => { if (model && !getState().fits[key]) fetchFit(model, numCtx); }, [key]);
  return entry;
}

// Fresh fit for a cast (the card might be stale by a few seconds).
export async function checkFit(model, numCtx) {
  const fit = await api.post('/api/models/fit', { model, numCtx });
  setState((s) => ({ fits: { ...s.fits, [fitKey(model, numCtx)]: { fit } } }));
  return fit;
}

const refreshFits = () => Object.keys(state.fits).forEach((k) => {
  const at = k.lastIndexOf('@');
  fetchFit(k.slice(0, at), Number(k.slice(at + 1)));
});

// ---- the SSE connection ----
const SSE_TYPES = ['gpu', 'queue', 'run', 'runs', 'file', 'warning', 'arena', 'experiment', 'bench', 'setup'];
let es = null;
let retry = 0;
let loadedKey = '';

function handle(type, data) {
  if (type === 'gpu') {
    const key = (data.loaded ?? []).map((m) => `${m.name}:${m.context_length ?? ''}`).sort().join('|');
    const wasDown = state.gpu?.ollamaOk === false;
    setState({ gpu: data });
    if (key !== loadedKey || (wasDown && data.ollamaOk)) { loadedKey = key; refreshFits(); }
  } else if (type === 'queue') {
    setState({ queue: data, ...(data.current ? {} : { live: null }) });
  } else if (type === 'run' && data.type === 'stats') {
    setState({ live: { runId: data.runId, tps: data.data.tps, tokensOut: data.data.tokensOut } });
  } else if (type === 'warning') {
    toast({ tone: 'danger', title: data.code === 'SPILLED' ? 'Spilled to CPU' : 'Heads up', body: data.message });
    pushAlert({ tone: 'danger', code: data.code, title: data.code === 'SPILLED' ? `Spilled: ${data.model ?? 'model'}` : 'Warning', body: data.message });
  }
  emit(type, data);
}

export function connect() {
  es?.close();
  es = new EventSource('/api/events');
  es.onopen = () => {
    const wasDown = state.conn === 'reconnecting';
    retry = 0;
    setState({ conn: 'open' });
    if (wasDown) emit('reconnected');
  };
  es.onerror = () => {
    setState({ conn: 'reconnecting' });
    // The browser retries a CONNECTING stream itself; a CLOSED one (bad status) needs a fresh EventSource.
    if (es.readyState === EventSource.CLOSED) setTimeout(connect, Math.min(1000 * 2 ** retry++, 10_000));
  };
  for (const type of SSE_TYPES) {
    es.addEventListener(type, (e) => {
      let data;
      try { data = JSON.parse(e.data); } catch { return; }
      handle(type, data);
    });
  }
}
