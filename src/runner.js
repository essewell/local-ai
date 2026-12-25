// The core loop: stream a chat, execute tool calls through the sandbox, record every event for replay.
import { config } from './config.js';
import { Err, LabError } from './errors.js';
import { now } from './db.js';
import { toolSchemas, validateCall } from './tools.js';

// Persists run events (seq + time offset) and mirrors them onto the bus. Tokens are batched per flush window.
export function createRecorder({ db, bus, runId }) {
  const t0 = Date.now();
  let seq = 0;
  let pending = { token: '', thinking: '' };
  let timer = null;

  const write = (type, data) => {
    const t = Date.now() - t0;
    const n = seq++;
    db.run('INSERT INTO run_events (run_id, seq, t_ms, type, data) VALUES (?,?,?,?,?)', runId, n, t, type, JSON.stringify(data));
    // seq lets a client merge fetched history with live events without duplicates.
    bus.emit('run', { runId, seq: n, type, t, data });
  };
  const flush = () => {
    clearTimeout(timer); timer = null;
    for (const k of ['thinking', 'token']) if (pending[k]) { write(k, { text: pending[k] }); pending[k] = ''; }
  };
  return {
    text(kind, s) {
      pending[kind] += s;
      // A DB error inside a timer would be an uncaughtException; log it, the run's own error path reports the failure.
      timer ??= setTimeout(() => { try { flush(); } catch (e) { console.error('recorder flush failed:', e); } }, config.tokenFlushMs);
    },
    event(type, data) { flush(); write(type, data); },
    flush,
  };
}

const ctxUsed = (c) => (c?.prompt_eval_count ?? 0) + (c?.eval_count ?? 0);

/**
 * Runs one agent turn (possibly several model rounds when it calls tools). Returns the final text and stats.
 * Throws LabError; partial output is still reported through rec events before the throw.
 */
export async function runChat({ ollama, model, numCtx, messages, toolNames = [], toolRunner, numPredict, temperature, think, format, signal, rec }) {
  const tools = toolSchemas(toolNames);
  const convo = [...messages];
  let finalText = '';
  let badStreak = 0;
  // numPredict is the budget for the whole turn: tool rounds share it instead of each getting a fresh cap.
  const budget = numPredict ?? config.defaultNumPredict;
  const totals = { tokensIn: 0, tokensOut: 0, evalNs: 0, ctxUsed: 0, rounds: 0, toolCalls: 0 };

  for (let round = 0; round <= config.maxToolRounds; round++) {
    totals.rounds++;
    let content = '', thinking = '', calls = [], last = null;
    let firstAt = 0, chunks = 0, lastStatAt = 0;
    try {
      for await (const c of ollama.chat({ model, numCtx, messages: convo, tools, numPredict: Math.max(1, budget - totals.tokensOut), temperature, think, format, signal })) {
        const m = c.message ?? {};
        if (m.thinking) { thinking += m.thinking; rec.text('thinking', m.thinking); }
        if (m.content) { content += m.content; rec.text('token', m.content); }
        if (m.tool_calls?.length) calls.push(...m.tool_calls);
        if (m.content || m.thinking) {
          chunks++;
          firstAt ||= Date.now();
          // Live tok/s estimate (one chunk is about one token); replaced by Ollama's exact numbers at the end.
          if (Date.now() - lastStatAt > config.liveStatsMs && chunks > config.liveStatsMinChunks) {
            lastStatAt = Date.now();
            rec.event('stats', { live: true, tps: chunks / ((Date.now() - firstAt) / 1000), tokensOut: totals.tokensOut + chunks, numCtx });
          }
        }
        if (c.done) last = c;
      }
    } catch (e) {
      if (e instanceof LabError && e.code === 'OLLAMA_ERROR' && /does not support tools/i.test(e.message)) throw Err.noTools(model);
      // Some models emit tool-call JSON Ollama can't parse; treat that like any other malformed call.
      if (e instanceof LabError && e.code === 'OLLAMA_ERROR' && /pars\w* tool|tool call/i.test(e.message)) {
        badStreak++;
        rec.event('tool_error', { error: e.message, badStreak });
        if (badStreak > config.maxBadToolCalls) throw Err.badToolCalls(badStreak);
        if (round === config.maxToolRounds) { rec.event('note', { text: `Tool round limit (${config.maxToolRounds}) reached.` }); break; }
        convo.push({ role: 'user', content: 'Your last tool call was not valid JSON. Call the tool again with a JSON object for arguments, or answer without tools.' });
        continue;
      }
      throw e;
    }

    totals.tokensIn = last?.prompt_eval_count ?? totals.tokensIn;
    totals.tokensOut += last?.eval_count ?? chunks;
    totals.evalNs += last?.eval_duration ?? 0;
    totals.ctxUsed = ctxUsed(last);
    totals.doneReason = last?.done_reason;
    rec.event('stats', {
      live: false, tps: totals.evalNs ? totals.tokensOut / (totals.evalNs / 1e9) : null,
      tokensIn: totals.tokensIn, tokensOut: totals.tokensOut, ctxUsed: totals.ctxUsed, numCtx,
      promptTps: last?.prompt_eval_duration ? last.prompt_eval_count / (last.prompt_eval_duration / 1e9) : null,
      truncated: last?.done_reason === 'length',
    });
    finalText = content;
    if (!calls.length) {
      if (!content.trim() && thinking && last?.done_reason === 'length') {
        rec.event('note', { text: `It used all ${budget} output tokens thinking and never answered. Raise the output cap or pick a non-thinking model.` });
      }
      break;
    }

    if (totals.tokensOut >= budget) { rec.event('note', { text: 'Output cap reached across tool rounds.' }); break; }

    convo.push({ role: 'assistant', content, ...(thinking ? { thinking } : {}), tool_calls: calls });
    if (round === config.maxToolRounds) { rec.event('note', { text: `Tool round limit (${config.maxToolRounds}) reached.` }); break; }

    for (const call of calls) {
      totals.toolCalls++;
      const v = validateCall(call, toolNames);
      rec.event('tool_call', { name: v.name ?? call?.function?.name ?? '?', args: v.args ?? call?.function?.arguments ?? null, invalid: !!v.error });
      if (v.error) {
        badStreak++;
        rec.event('tool_result', { name: v.name ?? '?', ok: false, error: v.error });
        convo.push({ role: 'tool', tool_name: v.name ?? 'unknown', content: JSON.stringify({ error: v.error }) });
        if (badStreak > config.maxBadToolCalls) throw Err.badToolCalls(badStreak);
        continue;
      }
      badStreak = 0;
      try {
        const out = await toolRunner(v.name, v.args);
        rec.event('tool_result', { name: v.name, ok: true, result: out.result, diff: out.diff });
        convo.push({ role: 'tool', tool_name: v.name, content: JSON.stringify(out.result) });
      } catch (e) {
        const msg = e instanceof LabError ? e.message : String(e?.message ?? e);
        rec.event('tool_result', { name: v.name, ok: false, error: msg, code: e?.code });
        convo.push({ role: 'tool', tool_name: v.name, content: JSON.stringify({ error: msg }) });
      }
    }
  }
  rec.flush();
  return { text: finalText, totals, messages: convo };
}

export function systemPrompt(agent, tools = JSON.parse(agent.tools || '[]'), memories = []) {
  const toolLine = tools.length
    ? `You can use these tools: ${tools.join(', ')}. File tools only see a sandbox workspace folder; paths are relative like "notes/plan.md".`
    : 'You have no tools; just answer.';
  const known = memories.length ? `\n\nWhat you remember about the person you're talking to:\n${memories.map((m) => `- ${m.text}`).join('\n')}` : '';
  return `You are ${agent.name}. ${agent.personality}${known}\n\n${toolLine}\nKeep answers focused and fun. This is a playful local lab, not real work.`;
}

export function finishRun(db, runId, fields) {
  const cols = Object.keys(fields);
  db.run(`UPDATE runs SET ${cols.map((c) => `${c} = ?`).join(', ')}, ended_at = ? WHERE id = ?`, ...cols.map((c) => fields[c]), now(), runId);
}
