// Arena: one task, two contenders, run back to back (one GPU), then you vote. Scores roll up per agent and model.
import { config } from './config.js';
import { Err } from './errors.js';
import { newId, now } from './db.js';
import { systemPrompt } from './runner.js';
import { clampCtx } from './models.js';

export function createArena({ db, bus, runs, agents, queue }) {
  // A contender is an agent, optionally forced onto another model/context so the same persona can test two models.
  function contender(side, spec) {
    if (!spec?.agentId) throw Err.invalid(`Pick an agent for side ${side.toUpperCase()}.`);
    const base = agents.get(spec.agentId);
    return { ...base, model: spec.model || base.model, num_ctx: spec.numCtx ? clampCtx(spec.numCtx) : base.num_ctx };
  }

  function start({ task, a, b, allowSpill = false }) {
    if (typeof task !== 'string' || !task.trim()) throw Err.invalid('Give the arena a task.');
    if (queue.paused) throw Err.gpuPaused();
    const A = contender('a', a), B = contender('b', b);
    const id = newId();
    const mk = (side, ag) => runs.createRow({ kind: 'arena', agentId: ag.id, parentId: id, label: `${side.toUpperCase()} · ${ag.name}`, model: ag.model, numCtx: ag.num_ctx, prompt: task });
    const aRun = mk('a', A), bRun = mk('b', B);
    db.run(`INSERT INTO arena_matches (id, task, a_agent_id, b_agent_id, a_run_id, b_run_id, status, created_at)
      VALUES (?,?,?,?,?,?, 'running', ?)`, id, task.trim(), A.id, B.id, aRun, bRun, now());

    const turn = (runId, ag, side) => runs.queueTurn({
      runId, agent: ag, allowSpill, kind: 'arena', label: `Arena ${side} · ${ag.name}`, numPredict: config.arenaNumPredict,
      // Thinking off: a thinking model can burn the whole output cap before answering, which isn't a fair match.
      think: false, messages: [{ role: 'system', content: systemPrompt(ag) }, { role: 'user', content: task.trim() }],
    }).promise;

    // Both are queued now; the GPU queue runs them one after the other.
    const aTurn = turn(aRun, A, 'A'), bTurn = turn(bRun, B, 'B');
    // A stopped side A means the match is off: don't let B run after a resume.
    aTurn.catch((e) => { if (e?.code === 'STOPPED') queue.stop(bRun); });
    Promise.allSettled([aTurn, bTurn]).then((results) => {
      const failed = results.filter((r) => r.status === 'rejected');
      const stopped = failed.some((r) => r.reason?.code === 'STOPPED');
      const status = !failed.length ? 'voting' : stopped ? 'stopped' : results.every((r) => r.status === 'rejected') ? 'failed' : 'voting';
      db.run('UPDATE arena_matches SET status = ? WHERE id = ?', status, id);
      bus.emit('arena', { id, status });
    });
    bus.emit('arena', { id, status: 'running' });
    return { id, aRunId: aRun, bRunId: bRun };
  }

  function vote(id, winner) {
    if (!['a', 'b', 'tie'].includes(winner)) throw Err.invalid('winner must be "a", "b" or "tie".');
    const m = db.get('SELECT * FROM arena_matches WHERE id = ?', id);
    if (!m) throw Err.notFound('Match');
    if (m.status === 'running') throw Err.invalid('Let both sides finish before voting.');
    if (m.status !== 'voting') throw Err.invalid(`This match is ${m.status}; there is nothing to vote on.`);
    db.run(`UPDATE arena_matches SET winner = ?, voted_at = ?, status = 'decided' WHERE id = ?`, winner, now(), id);
    bus.emit('arena', { id, status: 'decided', winner });
    return get(id);
  }

  function get(id) {
    const m = db.get('SELECT * FROM arena_matches WHERE id = ?', id);
    if (!m) throw Err.notFound('Match');
    return { ...m, a: runs.get(m.a_run_id), b: runs.get(m.b_run_id) };
  }

  // Standings: points 2 for a win, 1 for a tie. Keyed by agent and by model.
  function standings() {
    const rows = db.all(`SELECT m.winner, ra.model AS a_model, rb.model AS b_model, m.a_agent_id, m.b_agent_id,
        aa.name AS a_name, ab.name AS b_name
      FROM arena_matches m JOIN runs ra ON ra.id = m.a_run_id JOIN runs rb ON rb.id = m.b_run_id
      LEFT JOIN agents aa ON aa.id = m.a_agent_id LEFT JOIN agents ab ON ab.id = m.b_agent_id
      WHERE m.winner IS NOT NULL`);
    const tally = (map, key, name, res) => {
      const t = map.get(key) ?? { key, name, w: 0, l: 0, t: 0, pts: 0, gp: 0 };
      t.gp++; t[res]++; t.pts += res === 'w' ? 2 : res === 't' ? 1 : 0;
      map.set(key, t);
    };
    const byAgent = new Map(), byModel = new Map();
    for (const r of rows) {
      const [ra, rb] = r.winner === 'tie' ? ['t', 't'] : r.winner === 'a' ? ['w', 'l'] : ['l', 'w'];
      tally(byAgent, r.a_agent_id, r.a_name ?? 'Retired agent', ra);
      tally(byAgent, r.b_agent_id, r.b_name ?? 'Retired agent', rb);
      tally(byModel, r.a_model, r.a_model, ra);
      tally(byModel, r.b_model, r.b_model, rb);
    }
    const sort = (m) => [...m.values()].sort((x, y) => y.pts - x.pts || y.w - x.w || x.gp - y.gp);
    return { agents: sort(byAgent), models: sort(byModel) };
  }

  const list = () => ({
    matches: db.all(`SELECT m.*, aa.name AS a_name, ab.name AS b_name, aa.avatar_seed AS a_seed, ab.avatar_seed AS b_seed,
        ra.model AS a_model, rb.model AS b_model, ra.status AS a_status, rb.status AS b_status
      FROM arena_matches m JOIN runs ra ON ra.id = m.a_run_id JOIN runs rb ON rb.id = m.b_run_id
      LEFT JOIN agents aa ON aa.id = m.a_agent_id LEFT JOIN agents ab ON ab.id = m.b_agent_id
      ORDER BY m.created_at DESC LIMIT ?`, config.arenaListLimit),
    standings: standings(),
  });

  return { start, vote, get, list, standings };
}
