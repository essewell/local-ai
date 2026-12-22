import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBudget, estimateKvMiB, measuredNeed, fitCheck } from '../src/gpu.js';

const GiB = 1024 ** 3;

test('budget splits used VRAM into desktop, weights and context', () => {
  const b = computeBudget({ ok: true, totalMiB: 12282, usedMiB: 9000 },
    [{ name: 'qwen3:8b', size: 7 * GiB, size_vram: 7 * GiB }], new Map([['qwen3:8b', 5 * GiB]]));
  assert.equal(b.weightsMiB, 5120);
  assert.equal(b.contextMiB, 2048);
  assert.equal(b.desktopMiB, 9000 - 7168);
  assert.equal(b.freeMiB, 3282);
  assert.equal(computeBudget({ ok: false }, [], new Map()), null);
});

test('KV estimate matches the formula for qwen3:8b at 16K', () => {
  const info = { 'general.architecture': 'qwen3', 'qwen3.block_count': 36, 'qwen3.attention.head_count_kv': 8, 'qwen3.attention.key_length': 128, 'qwen3.attention.value_length': 128 };
  assert.equal(estimateKvMiB(info, 16384), 2304); // 36 * 8 * 256 * 16384 * 2 bytes
  assert.equal(estimateKvMiB({}, 16384), null);
});

test('KV estimate respects sliding windows and SSM layers', () => {
  const gemma4 = { 'general.architecture': 'gemma4', 'gemma4.block_count': 12, 'gemma4.attention.head_count': 16,
    'gemma4.attention.head_count_kv': [8, 8, 8, 8, 8, 1, 8, 8, 8, 8, 8, 1], 'gemma4.attention.key_length': 512, 'gemma4.attention.value_length': 512,
    'gemma4.attention.key_length_swa': 256, 'gemma4.attention.value_length_swa': 256, 'gemma4.attention.sliding_window': 1024,
    'gemma4.attention.sliding_window_pattern': [true, true, true, true, true, false, true, true, true, true, true, false] };
  // 10 SWA layers: 8 heads * 512 * 1024 tokens * 2B = 8 MiB each; 2 global: 1 head * 1024 * 16384 * 2B = 32 MiB each
  assert.equal(estimateKvMiB(gemma4, 16384), 10 * 8 + 2 * 32);
  const hybrid = { 'general.architecture': 'qwen35', 'qwen35.block_count': 8, 'qwen35.attention.head_count': 16,
    'qwen35.attention.head_count_kv': [0, 0, 0, 4, 0, 0, 0, 4], 'qwen35.attention.key_length': 256, 'qwen35.attention.value_length': 256 };
  assert.equal(estimateKvMiB(hybrid, 8192), 2 * (4 * 512 * 8192 * 2) / 1024 ** 2);
});

test('measured points beat the formula and interpolate between sizes', () => {
  const pts = [{ numCtx: 4096, vramMiB: 6000 }, { numCtx: 16384, vramMiB: 7200 }];
  assert.equal(measuredNeed(pts, 4096), 6000);
  assert.equal(measuredNeed(pts, 8192), 6400);
  assert.equal(measuredNeed(pts, 32768), 8800); // extrapolates the last slope
  assert.equal(measuredNeed([pts[0]], 8192), null);
});

test('fit check reports spill against desktop use and the safety margin', () => {
  const budget = { totalMiB: 12282, desktopMiB: 1500 };
  const fits = fitCheck({ model: 'm', numCtx: 8192, weightsMiB: 5000, kvMiB: 1000, measured: null, budget });
  assert.equal(fits.fits, true);
  assert.equal(fits.source, 'estimated');
  const big = fitCheck({ model: 'm', numCtx: 65536, weightsMiB: 18000, kvMiB: 6000, measured: null, budget });
  assert.equal(big.fits, false);
  assert.ok(big.spillMiB > 10000);
  assert.equal(fitCheck({ model: 'm', numCtx: 1, weightsMiB: 1, kvMiB: 1, measured: 7000, budget }).needMiB, 7000);
});
