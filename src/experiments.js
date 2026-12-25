// Multi-agent experiments with hard turn and token caps: debate, tic-tac-toe (server referees), co-write.
import { config } from './config.js';
import { Err } from './errors.js';
import { newId, now } from './db.js';
import { systemPrompt } from './runner.js';

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

export const ticTacToe = {
  winner(b) {
    for (const [x, y, z] of LINES) if (b[x] && b[x] === b[y] && b[x] === b[z]) return b[x];
    return b.every(Boolean) ? 'draw' : null;
  },
  render: (b) => [0, 3, 6].map((r) => b.slice(r, r + 3).map((c, i) => c ?? String(r + i + 1)).join(' | ')).join('\n'),
  // Pulls the first legal square (1-9) out of free text. Returns null if the model never named a free square.
  parseMove(text, b) {
    const m = String(text).match(/\b(?:square|move|play|cell)?\s*([1-9])\b/gi) ?? [];
    for (const hit of m) {
      const n = Number(hit.match(/[1-9]/)[0]);
      if (!b[n - 1]) return n;
    }
    return null;
  },
};

const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : d; };

export function createExperiments({ db, bus, runs, agents, queue, sandbox }) {
  const live = new Map(); // id -> { stopped, currentRunId }

  function save(id, f) {
    const cols = Object.keys(f);
    db.run(`UPDATE experiments SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => f[c]), id);
    bus.emit('experiment', { id, ...f });
  }

  function start({ kind, agentIds, topic, maxTurns, maxTokens, allowSpill = false }) {
    if (!['debate', 'tictactoe', 'cowrite'].includes(kind)) throw Err.invalid('kind must be debate, tictactoe or cowrite.');
    if (!Array.isArray(agentIds) || agentIds.length < 2) throw Err.invalid('Pick at least two agents.');
    if (kind === 'tictactoe' && agentIds.length !== 2) throw Err.invalid('Tic-tac-toe takes exactly two agents.');
    if (agentIds.length > config.experimentMaxAgents) throw Err.invalid(`${config.experimentMaxAgents} agents at most.`);
    if (kind !== 'tictactoe' && (typeof topic !== 'string' || !topic.trim())) throw Err.invalid('Give them a topic.');
    if (queue.paused) throw Err.gpuPaused();
    const picked = agentIds.map((a) => agents.get(a));
    // Cards sharing a model share its largest context, or Ollama reloads the model between every turn.
    const cast = picked.map((c) => ({ ...c, num_ctx: Math.max(...picked.filter((o) => o.model === c.model).map((o) => o.num_ctx)) }));
    const caps = {
      maxTurns: clampInt(maxTurns, config.experimentMinTurns, config.experimentHardMaxTurns, kind === 'tictactoe' ? config.experimentTicTacToeTurns : config.experimentMaxTurns),
      maxTokens: clampInt(maxTokens, config.experimentMinTokens, config.experimentHardMaxTokens, config.experimentMaxTokens),
    };
    const id = newId();
    const title = kind === 'tictactoe' ? `${cast[0].name} vs ${cast[1].name}` : topic.trim().slice(0, 120);
    const cfg = { kind, agentIds, topic: topic?.trim() ?? null, ...caps, allowSpill, swaps: new Set(cast.map((c) => c.model)).size > 1 };
    db.run(`INSERT INTO experiments (id, kind, title, config, status, created_at) VALUES (?,?,?,?, 'running', ?)`, id, kind, title, JSON.stringify(cfg), now());
    live.set(id, { stopped: false, currentRunId: null });
    loop(id, kind, cast, cfg)
      .catch((e) => { try { save(id, { status: 'failed', error_message: e.message, ended_at: now() }); } catch (e2) { console.error(e2); } })
      .finally(() => live.delete(id));
    bus.emit('experiment', { id, status: 'running' });
    return { id };
  }

  async function turn(id, n, agent, userContent, allowSpill, numPredict, format) {
    const runId = runs.createRow({ kind: 'experiment', agentId: agent.id, parentId: id, label: `Turn ${n}${format ? ' (again)' : ''} · ${agent.name}`, model: agent.model, numCtx: agent.num_ctx, prompt: userContent });
    live.get(id).currentRunId = runId;
    const res = await runs.queueTurn({ runId, agent, allowSpill, kind: 'experiment', label: `Experiment turn ${n}`, numPredict, think: false, format,
      messages: [{ role: 'system', content: systemPrompt(agent) }, { role: 'user', content: userContent }] }).promise;
    return { runId, text: res.text.trim(), tokens: res.totals.tokensOut };
  }

  async function secondTry(id, n, agent, prompt, board, cfg, room) {
    const free = board.flatMap((c, i) => (c ? [] : [i + 1]));
    const format = { type: 'object', properties: { move: { type: 'integer', enum: free } }, required: ['move'] };
    const ask = `${prompt}\nThe free squares are ${free.join(', ')}. Answer as JSON: {"move": <number>}.`;
    const out = await turn(id, n, { ...agent, tools: '[]' }, ask, cfg.allowSpill, Math.min(32, room), format);
    let move = null;
    try { move = JSON.parse(out.text).move; } catch { /* still a foul */ }
    return { move: free.includes(move) ? move : null, tokens: out.tokens ?? 0 };
  }

  async function loop(id, kind, cast, cfg) {
    const transcript = [];
    const board = Array(9).fill(null);
    let tokens = 0, result = null, stopReason = null;
    const docPath = `cowrite/${id.slice(0, 8)}.md`;

    for (let n = 1; n <= cfg.maxTurns; n++) {
      if (live.get(id)?.stopped) { stopReason = 'stopped'; break; }
      if (tokens >= cfg.maxTokens) { stopReason = 'token cap'; break; }
      const agent = cast[(n - 1) % cast.length];
      const history = transcript.slice(-8).map((t) => `${t.name}: ${t.text}`).join('\n\n') || '(nothing yet)';
      let prompt;
      if (kind === 'debate') {
        prompt = `Debate topic: "${cfg.topic}". Turn ${n} of ${cfg.maxTurns}.\nSo far:\n${history}\n\nMake your next point in under 110 words. Respond to the last speaker directly.`;
      } else if (kind === 'cowrite') {
        prompt = `You are co-writing a short story titled "${cfg.topic}" with ${cast.filter((c) => c !== agent).map((c) => c.name).join(' and ')}. Turn ${n} of ${cfg.maxTurns}.\nStory so far:\n${transcript.map((t) => t.text).join('\n\n') || '(blank page)'}\n\nWrite only the next paragraph (60-110 words) in your own voice.${n === cfg.maxTurns ? ' This is the final paragraph: land the ending.' : ''}`;
      } else {
        const mark = n % 2 === 1 ? 'X' : 'O';
        prompt = `We're playing tic-tac-toe. You are ${mark}. Board (numbers are free squares):\n${ticTacToe.render(board)}\n\nPick one free square. Reply with one short line of trash talk, then "MOVE: <number>".`;
      }

      let out;
      // The token cap is hard: never let one turn generate past what's left of it.
      try { out = await turn(id, n, agent, prompt, cfg.allowSpill, Math.min(config.experimentTurnPredict, cfg.maxTokens - tokens)); }
      catch (e) {
        if (e.code === 'STOPPED') { stopReason = 'stopped'; break; }
        throw e;
      }
      tokens += out.tokens ?? 0;
      const entry = { n, agentId: agent.id, name: agent.name, runId: out.runId, text: out.text };

      if (kind === 'tictactoe') {
        const mark = n % 2 === 1 ? 'X' : 'O';
        let move = ticTacToe.parseMove(out.text.match(/MOVE:\s*(\d)/i)?.[1] ?? out.text, board);
        // Small models often name a taken square. Ask once more with the answer held to the free ones.
        if (!move && !live.get(id)?.stopped && tokens < cfg.maxTokens) {
          const again = await secondTry(id, n, agent, prompt, board, cfg, cfg.maxTokens - tokens).catch((e) => { if (e.code !== 'STOPPED') throw e; return null; });
          tokens += again?.tokens ?? 0;
          move = again?.move ?? null;
          if (move) entry.retried = true;
        }
        // Still nothing legal forfeits the turn: the referee places nothing, the game moves on.
        if (move) board[move - 1] = mark;
        Object.assign(entry, { mark, move, board: [...board], foul: !move });
        const w = ticTacToe.winner(board);
        transcript.push(entry);
        if (w) { result = w === 'draw' ? { outcome: 'draw' } : { outcome: 'win', winner: cast[w === 'X' ? 0 : 1].name, mark: w }; save(id, { turns: n, tokens, result: JSON.stringify({ ...result, transcript }) }); break; }
      } else {
        transcript.push(entry);
      }
      save(id, { turns: n, tokens, result: JSON.stringify({ transcript, board }) });
    }

    if (kind === 'cowrite' && transcript.length) {
      const story = `# ${cfg.topic}\n\n${transcript.map((t) => t.text).join('\n\n')}\n`;
      // One versioned write at the end, so the whole story is a single undoable change in the sandbox.
      try { sandbox.write(docPath, story, { runId: null }); }
      catch (e) { save(id, { error_message: `Story kept in the transcript; saving it failed: ${e.message}` }); }
    }
    const status = stopReason === 'stopped' ? 'stopped' : 'done';
    save(id, { status, ended_at: now(), result: JSON.stringify({ ...(result ?? {}), transcript, board, stopReason: stopReason ?? (result ? null : 'turn cap'), docPath: kind === 'cowrite' ? docPath : null }) });
  }

  function stop(id) {
    const l = live.get(id);
    if (!l) throw Err.invalid('That experiment is not running.');
    l.stopped = true;
    if (l.currentRunId) queue.stop(l.currentRunId);
    return { stopping: true };
  }

  const list = () => db.all('SELECT id, kind, title, status, turns, tokens, config, created_at, ended_at FROM experiments ORDER BY created_at DESC LIMIT ?', config.experimentListLimit)
    .map((e) => ({ ...e, config: JSON.parse(e.config) }));
  function get(id) {
    const e = db.get('SELECT * FROM experiments WHERE id = ?', id);
    if (!e) throw Err.notFound('Experiment');
    return { ...e, config: JSON.parse(e.config), result: e.result ? JSON.parse(e.result) : null };
  }

  return { start, stop, list, get };
}
