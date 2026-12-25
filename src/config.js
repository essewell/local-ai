// Every tunable lives here. Env vars exist so tests can point the app at a fake Ollama, a fake GPU and a temp dir.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const MIB = 1024 * 1024;
// LOCAL_AI_* is the old name; still honoured so existing setups keep their data.
const set = (name) => env[`SPUDDECK_${name}`] ?? env[`LOCAL_AI_${name}`];

export const config = {
  root: ROOT,
  host: '127.0.0.1', // never 0.0.0.0: this app is local-only by design
  port: Number(set('PORT') ?? 4870),
  ollamaUrl: set('OLLAMA_URL') ?? 'http://127.0.0.1:11434',
  dataDir: path.resolve(set('DATA_DIR') ?? path.join(ROOT, 'data')),
  workspaceDir: path.resolve(set('WORKSPACE') ?? path.join(ROOT, 'workspace')),
  publicDir: path.join(ROOT, 'public'),
  nvidiaSmi: set('NVIDIA_SMI') ?? 'nvidia-smi',
  fakeGpu: set('FAKE_GPU') ?? null, // "totalMiB,usedMiB" in tests

  gpuPollMs: 2000,
  nvidiaSmiTimeoutMs: 5000,
  freeGpuPolls: 10, // after "free the GPU", how many times to re-check ps (and unload stragglers)
  freeGpuPollMs: 300,
  vramCellMiB: 256,
  // CUDA context + compute buffers Ollama adds on top of weights and KV. Replaced by bench measurements once they exist.
  runtimeOverheadMiB: 700,
  // Head-room kept free so a browser tab or game launcher growing a little does not tip a load into CPU spill.
  safetyMarginMiB: 400,
  kvBytesPerElement: 2, // f16 KV cache (Ollama default)

  defaultNumCtx: 8192,
  minNumCtx: 512,
  maxNumCtx: 131_072,
  charsPerTokenEstimate: 4, // rough English average, only used for the "prompt is longer than the context" warning
  tokenEstimateDebounceMs: 90, // pause after the last keystroke before the Table recounts the prompt
  ctxChoices: [2048, 4096, 8192, 16384, 32768, 65536],
  keepAlive: '10m',
  defaultNumPredict: 1024,
  maxToolRounds: 6,
  maxBadToolCalls: 2,
  streamIdleTimeoutMs: 120_000,
  loadTimeoutMs: 300_000,
  ollamaJsonTimeoutMs: 15_000,
  ollamaUnloadTimeoutMs: 30_000,
  liveStatsMs: 500, // cadence of the live tok/s estimate
  liveStatsMinChunks: 4, // wait for this many chunks before the first estimate
  tokenFlushMs: 60, // batch streamed tokens into one SSE event per frame-ish

  experimentMaxTurns: 12,
  experimentMinTurns: 2,
  experimentHardMaxTurns: 40,
  experimentTicTacToeTurns: 9,
  experimentMinTokens: 500,
  experimentHardMaxTokens: 60_000,
  experimentMaxAgents: 4,
  experimentListLimit: 50,
  experimentMaxTokens: 12_000,
  experimentTurnPredict: 320,
  arenaNumPredict: 600,

  benchCtxSizes: [4096, 8192, 16384, 32768],
  benchPrompt: 'Write a vivid 120-word scene of a Zamboni resurfacing an empty arena at midnight.',
  benchNumPredict: 160,
  benchReplies: 3,
  benchWarmupPredict: 4,
  benchMaxCells: 24,
  benchListLimit: 500,

  runsListDefault: 50,
  runsListMax: 200,
  arenaListLimit: 50,
  diceMaxCount: 20,
  diceMinSides: 2,
  diceMaxSides: 100,
  diffMaxCells: 4_000_000, // LCS table size; bigger middles fall back to delete-all/add-all

  maxFileBytes: 256 * 1024,
  maxListEntries: 400,
  sandboxMaxDepth: 6,
  historyLimit: 100,
  dbBusyTimeoutMs: 3000,
  agentFieldMax: { name: 40, tagline: 80, personality: 1200 }, // characters
  maxBodyBytes: 1 * MIB,

  // First run and computers without a big graphics card.
  nvidiaSmiTries: 5,
  minVramMiB: 5500, // an NVIDIA card smaller than this is shared with system RAM, so the pool shows RAM instead
  ramSafetyMarginMiB: 1024,
  ollamaInstallerUrl: set('OLLAMA_INSTALLER_URL') ?? 'https://ollama.com/download/OllamaSetup.exe',
  ollamaInstallWaitMs: 15 * 60_000,
  ollamaStartWaitMs: 60_000,
  ollamaWaitPollMs: 1500,
  memoryLines: 20,
  memoryLineMax: 200,
  memorySourceChars: 6000,
  memoryPredict: 200,
  pageNumCtx: 8192,
  pagePredict: 4096,
  pageEditMaxChars: 14000,
  setupNumCtx: 4096,
  setupSpeedPredict: 48,
  sseHeartbeatMs: 15_000,
};

export const MIB_BYTES = MIB;
