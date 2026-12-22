// Line diff: trim the shared head and tail, then LCS on the middle. Big middles fall back to delete-all/add-all.
import { config } from './config.js';

export function lineDiff(a, b) {
  // A final newline ends the last line; it isn't an extra empty line.
  const lines = (s) => (s === '' ? [] : s.replace(/\n$/, '').split('\n'));
  const A = lines(a), B = lines(b);
  let start = 0;
  while (start < A.length && start < B.length && A[start] === B[start]) start++;
  let endA = A.length, endB = B.length;
  while (endA > start && endB > start && A[endA - 1] === B[endB - 1]) { endA--; endB--; }
  const midA = A.slice(start, endA), midB = B.slice(start, endB);

  const ops = A.slice(0, start).map((t) => ({ op: '=', t }));
  if (midA.length * midB.length > config.diffMaxCells) {
    midA.forEach((t) => ops.push({ op: '-', t }));
    midB.forEach((t) => ops.push({ op: '+', t }));
  } else {
    const n = midA.length, m = midB.length;
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      L[i][j] = midA[i] === midB[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) { ops.push({ op: '=', t: midA[i] }); i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) ops.push({ op: '-', t: midA[i++] });
      else ops.push({ op: '+', t: midB[j++] });
    }
    while (i < n) ops.push({ op: '-', t: midA[i++] });
    while (j < m) ops.push({ op: '+', t: midB[j++] });
  }
  A.slice(endA).forEach((t) => ops.push({ op: '=', t }));
  const stats = { added: ops.filter((o) => o.op === '+').length, removed: ops.filter((o) => o.op === '-').length };
  return { ops, stats };
}
