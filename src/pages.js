// Page Maker: a model writes one self-contained web page, and it is only ever shown locked in a sandboxed frame.
import { config } from './config.js';
import { Err, LabError } from './errors.js';

const SYSTEM = `You make small, delightful web pages. Answer with ONE complete HTML document and nothing else.
All CSS goes in a <style> tag and any JavaScript in a <script> tag. The page runs with no internet: never link to fonts, images, scripts or styles elsewhere. Draw with CSS, emoji or inline SVG.
Make it look good on a small screen, use real words instead of placeholder text, and keep it under 200 lines.`;

// What the preview frame may do: run its own inline code, and nothing that leaves it.
export const PAGE_CSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

// The policy above doesn't cover WebRTC, so it is removed before the page's own code runs.
// shortcut: a page determined to could get it back from a child frame; Electron can refuse WebRTC outright if that matters.
const NO_WEBRTC = '<script>for (const k of ["RTCPeerConnection","webkitRTCPeerConnection"]) delete window[k];</script>';
export const lockPage = (html) => html.replace(/^(\s*<!doctype[^>]*>)?/i, (doctype) => doctype + NO_WEBRTC);

export function extractHtml(text) {
  const fenced = /```(?:html)?[ \t]*\n([\s\S]*?)(?:\n```|$)/i.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.search(/<!doctype html|<html[\s>]/i);
  if (start < 0) return /<(style|body|div|main|h1)[\s>]/i.test(body) ? body.trim() : null;
  const end = body.toLowerCase().lastIndexOf('</html>');
  return body.slice(start, end < 0 ? undefined : end + 7).trim();
}

export function createPages({ db, bus, queue, runs, agents }) {
  const one = (id) => {
    const run = db.get("SELECT * FROM runs WHERE id = ? AND kind = 'page'", String(id));
    if (!run) throw Err.notFound('Page');
    return run;
  };

  function make({ prompt, from, model }) {
    const ask = typeof prompt === 'string' ? prompt.trim() : '';
    if (!ask) throw Err.invalid('Say what the page should be.');
    if (queue.paused) throw Err.gpuPaused();
    const name = model ?? agents.list()[0]?.model;
    if (!name) throw new LabError('MODEL_MISSING', 'There is no model to write with yet.', 404);
    const messages = [{ role: 'system', content: SYSTEM }];
    let title = ask.slice(0, 60);
    if (from) {
      const before = one(from);
      const html = extractHtml(before.output);
      if (!html) throw Err.invalid("That page didn't come out, so there is nothing to change. Make a new one.");
      if (html.length > config.pageEditMaxChars) throw Err.invalid('That page has grown too big to change. Make a new one.');
      title = before.label ?? title;
      messages.push({ role: 'user', content: `Here is my page:\n${html}\n\nChange it like this, and send the whole page again: ${ask}` });
    } else messages.push({ role: 'user', content: ask });
    const runId = runs.createRow({ kind: 'page', label: title, model: name, numCtx: config.pageNumCtx, prompt: ask, parentId: from ?? null });
    const writer = { name: 'Page Maker', model: name, num_ctx: config.pageNumCtx, tools: '[]', temperature: 0.7 };
    runs.queueTurn({ runId, agent: writer, messages, numPredict: config.pagePredict, label: 'Page Maker', kind: 'page', think: false });
    bus.emit('runs', { runId, status: 'queued' });
    return { runId };
  }

  return {
    make,
    // Newest first; a changed page replaces the one it came from in the list.
    list: () => db.all(`SELECT id, label AS title, status, created_at FROM runs r WHERE kind = 'page'
      AND NOT EXISTS (SELECT 1 FROM runs c WHERE c.kind = 'page' AND c.parent_id = r.id AND c.status = 'done')
      ORDER BY created_at DESC LIMIT 30`),
    html(id) {
      const html = extractHtml(one(id).output);
      if (!html) throw Err.notFound('A finished page');
      return lockPage(html);
    },
  };
}
