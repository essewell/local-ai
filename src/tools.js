// Tools an agent may be granted. No shell, no network: file tools go through the sandbox, dice is pure fun.
import { config } from './config.js';
import { Err } from './errors.js';

const str = (description) => ({ type: 'string', description });
const int = (description) => ({ type: 'integer', description });

export const TOOL_DEFS = {
  list_files: {
    description: 'List files and folders in the shared workspace.',
    parameters: { type: 'object', properties: { path: str('Folder inside the workspace, default "."') }, required: [] },
  },
  read_file: {
    description: 'Read a text file from the workspace.',
    parameters: { type: 'object', properties: { path: str('File path inside the workspace, like "notes/idea.md"') }, required: ['path'] },
  },
  write_file: {
    description: 'Create or overwrite a text file in the workspace. The user can see the diff and undo it.',
    parameters: { type: 'object', properties: { path: str('File path inside the workspace'), content: str('Full new file content') }, required: ['path', 'content'] },
  },
  append_file: {
    description: 'Append text to the end of a workspace file (creates it if missing).',
    parameters: { type: 'object', properties: { path: str('File path inside the workspace'), content: str('Text to append') }, required: ['path', 'content'] },
  },
  calculate: {
    description: 'Do arithmetic exactly. Supports + - * / % ^ and parentheses.',
    parameters: { type: 'object', properties: { expression: str('Like "(12.5 * 4) / 3"') }, required: ['expression'] },
  },
  what_time: {
    description: 'Get the current date, day and time on this computer.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  roll_dice: {
    description: 'Roll dice. Returns each roll and the total.',
    parameters: { type: 'object', properties: { count: int('How many dice'), sides: int('Sides per die') }, required: ['count', 'sides'] },
  },
};

export const TOOL_NAMES = Object.keys(TOOL_DEFS);

export function toolSchemas(names) {
  return names.filter((n) => TOOL_DEFS[n]).map((name) => ({ type: 'function', function: { name, ...TOOL_DEFS[name] } }));
}

// Model output is untrusted: arguments may be a JSON string, missing fields, or the wrong types.
export function validateCall(call, allowed) {
  const name = call?.function?.name;
  if (!name || !TOOL_DEFS[name]) return { error: `Unknown tool "${name ?? '(none)'}". Available: ${allowed.join(', ') || 'none'}.` };
  if (!allowed.includes(name)) return { error: `Tool "${name}" is not enabled for this agent.` };
  let args = call.function.arguments ?? {};
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { return { name, error: 'Arguments were not valid JSON.' }; }
  }
  if (typeof args !== 'object' || Array.isArray(args) || args === null) return { name, error: 'Arguments must be a JSON object.' };
  const { properties, required } = TOOL_DEFS[name].parameters;
  for (const r of required) if (args[r] === undefined) return { name, args, error: `Missing required argument "${r}".` };
  for (const [k, v] of Object.entries(args)) {
    const spec = properties[k];
    if (!spec) return { name, args, error: `Unexpected argument "${k}".` };
    if (spec.type === 'string' && typeof v !== 'string') return { name, args, error: `"${k}" must be a string.` };
    if (spec.type === 'integer' && !Number.isInteger(Number(v))) return { name, args, error: `"${k}" must be a whole number.` };
  }
  return { name, args };
}

// A small arithmetic reader. Model output is untrusted, so nothing here is ever evaluated as code.
export function calculate(expression) {
  const source = String(expression);
  const bad = () => Err.invalid(`Can't work out "${source.slice(0, 80)}". Use numbers, + - * / % ^ and parentheses.`);
  if (source.length > 200) throw bad();
  const tokens = source.match(/\d+(?:\.\d+)?|\.\d+|[-+*/%^()]|\S/g) ?? [];
  let i = 0;
  const take = (...ops) => (ops.includes(tokens[i]) ? tokens[i++] : null);
  const sum = () => { let v = product(), op; while ((op = take('+', '-'))) v = op === '+' ? v + product() : v - product(); return v; };
  const product = () => { let v = signed(), op; while ((op = take('*', '/', '%'))) { const w = signed(); v = op === '*' ? v * w : op === '/' ? v / w : v % w; } return v; };
  const signed = () => (take('-') ? -signed() : power());
  const power = () => { const v = atom(); return take('^') ? v ** signed() : v; };
  const atom = () => {
    if (take('(')) { const v = sum(); if (!take(')')) throw bad(); return v; }
    const n = Number(tokens[i++]);
    if (!Number.isFinite(n)) throw bad();
    return n;
  };
  const value = sum();
  if (i !== tokens.length || !Number.isFinite(value)) throw bad();
  return Math.round(value * 1e10) / 1e10;
}

export function createToolRunner({ sandbox, runId, random = Math.random }) {
  const impl = {
    list_files: ({ path = '.' }) => sandbox.list(path),
    read_file: ({ path }) => ({ path, content: sandbox.read(path) }),
    write_file: ({ path, content }) => {
      const v = sandbox.write(path, content, { runId });
      return { result: { path: v.path, op: v.op, added: v.diff.stats.added, removed: v.diff.stats.removed, versionId: v.id }, diff: v.diff };
    },
    append_file: ({ path, content }) => {
      const v = sandbox.write(path, content, { runId, append: true });
      return { result: { path: v.path, op: v.op, added: v.diff.stats.added, versionId: v.id }, diff: v.diff };
    },
    calculate: ({ expression }) => ({ expression, value: calculate(expression) }),
    what_time: () => ({ now: new Date().toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short' }) }),
    roll_dice: ({ count, sides }) => {
      const c = Number(count), s = Number(sides);
      if (!(c >= 1 && c <= config.diceMaxCount && s >= config.diceMinSides && s <= config.diceMaxSides)) throw Err.invalid(`Roll 1-${config.diceMaxCount} dice with ${config.diceMinSides}-${config.diceMaxSides} sides.`);
      const rolls = Array.from({ length: c }, () => 1 + Math.floor(random() * s));
      return { rolls, total: rolls.reduce((a, b) => a + b, 0) };
    },
  };
  return async (name, args) => {
    const out = await impl[name](args);
    return out && 'result' in out ? out : { result: out };
  };
}
