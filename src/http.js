// Tiny router: JSON in/out, SSE, static files, and the guards a 127.0.0.1 app still needs (DNS rebinding, CSRF).
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { Err, LabError } from './errors.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon', '.webp': 'image/webp' };

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; object-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
};

export function createRouter() {
  const routes = new Map();
  const add = (method) => (p, fn) => routes.set(`${method} ${p}`, fn);
  return { get: add('GET'), post: add('POST'), routes };
}

function allowedHost(req, port) {
  const host = (req.headers.host ?? '').toLowerCase();
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

async function readJson(req) {
  let size = 0;
  const parts = [];
  for await (const c of req) {
    size += c.length;
    if (size > config.maxBodyBytes) throw Err.invalid('Request body too large.');
    parts.push(c);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw Err.invalid('Body must be JSON.'); }
}

export function createHandler({ router, publicDir = config.publicDir, getPort, secret = null }) {
  const handle = async (req, res) => {
    const port = getPort();
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);

    // A web page elsewhere could aim a hostname at 127.0.0.1; refuse anything not addressed to us by name.
    if (!allowedHost(req, port)) { res.writeHead(421).end('Misdirected request'); return; }

    if (url.pathname.startsWith('/api/')) {
      const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
      try {
        // The desktop app hands its window a per-launch cookie; other programs on this PC don't have it.
        if (secret && !(req.headers.cookie ?? '').split(/;\s*/).includes(`spuddeck=${secret}`)) throw new LabError('BAD_ORIGIN', 'Only the SpudDeck window can use this.', 403);
        // Browsers label cross-site requests; refusing them stops drive-by GET floods and old no-Origin POSTs alike.
        const site = req.headers['sec-fetch-site'];
        if (site && site !== 'same-origin' && site !== 'none') throw new LabError('BAD_ORIGIN', 'Cross-origin request refused.', 403);
        if (req.method === 'POST') {
          const origin = req.headers.origin;
          if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) throw new LabError('BAD_ORIGIN', 'Cross-origin request refused.', 403);
          if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new LabError('BAD_CONTENT_TYPE', 'Send application/json.', 415);
        }
        const fn = router.routes.get(`${req.method} ${url.pathname}`);
        if (!fn) throw Err.notFound(`Route ${req.method} ${url.pathname}`);
        const body = req.method === 'POST' ? await readJson(req) : undefined;
        const out = await fn({ query: Object.fromEntries(url.searchParams), body, req, res });
        if (out !== undefined && !res.headersSent) send(200, out);
      } catch (e) {
        const err = e instanceof LabError ? e : new LabError('INTERNAL', 'Something broke inside SpudDeck. Check the server console.', 500);
        if (!(e instanceof LabError)) console.error(e);
        if (!res.headersSent) send(err.status, { error: err.toJSON() });
        else res.end();
      }
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.resolve(publicDir, '.' + rel);
    if (!file.startsWith(publicDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      // SPA fallback for client routes like /arena; real missing assets (with an extension) stay 404.
      if (path.extname(rel)) { res.writeHead(404).end('Not found'); return; }
      return serveFile(res, path.join(publicDir, 'index.html'));
    }
    serveFile(res, file);
  };
  // Nothing a request carries (a bad percent-escape, a malformed URL) may take the whole lab down.
  return async (req, res) => {
    try { await handle(req, res); } catch (e) {
      if (!(e instanceof URIError || e instanceof TypeError)) console.error(e);
      if (!res.headersSent) res.writeHead(400).end('Bad request'); else res.destroy();
    }
  };
}

function serveFile(res, file) {
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

// Server-sent events: one stream per tab carrying gpu, queue, run, file and warning events.
export function sseRoute(bus, initial) {
  return ({ req, res }) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    for (const [type, data] of Object.entries(initial())) send(type, data);
    const off = bus.onAny(send);
    const hb = setInterval(() => res.write(': hb\n\n'), config.sseHeartbeatMs);
    req.on('close', () => { off(); clearInterval(hb); });
  };
}
