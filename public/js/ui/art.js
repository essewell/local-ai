// Procedural card art from avatar_seed: a patterned field plus a small character. Same seed, same drawing.
// The character lives in a 64x64 box (viewBox); the field is drawn far wider and shows through overflow, so one
// drawing serves both the wide card art and the square 40px avatar.
import { html, useMemo } from '../../vendor/preact-htm.js';

function seeded(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { // mulberry32
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const INK = '#17130f';
const FIELDS = [
  { bg: '#173033', ink: '#21484c', spot: '#1d3f43' },
  { bg: '#2e2418', ink: '#45361f', spot: '#3a2e1f' },
  { bg: '#262019', ink: '#3a3127', spot: '#312920' },
  { bg: '#2b2416', ink: '#5a4520', spot: '#3a3019' },
  { bg: '#1b2a2b', ink: '#2e8790', spot: '#223839' },
  { bg: '#2c1f1b', ink: '#4a3027', spot: '#3a2822' },
];
const HEADS = ['#ece6d8', '#d4a83a', '#7cc0c6', '#c08a5a', '#b9b09f', '#2e8790'];
const ACCENTS = { '#ece6d8': '#d4a83a', '#d4a83a': '#ece6d8', '#7cc0c6': '#d4a83a', '#c08a5a': '#7cc0c6', '#b9b09f': '#d4a83a', '#2e8790': '#d4a83a' };

const pick = (r, list) => list[Math.floor(r() * list.length)];

// Field patterns, drawn over x -80..144 so any card width up to ~3.5:1 is covered.
const X0 = -80, X1 = 144, Y0 = -8, Y1 = 72;
function field(kind, ink) {
  const out = [];
  if (kind === 'stripes') {
    for (let x = X0 - 64; x < X1; x += 9) out.push(html`<path d=${`M${x} ${Y0}l${Y1 - Y0} ${Y1 - Y0}`} stroke=${ink} stroke-width="3.2" />`);
  } else if (kind === 'checks') {
    for (let y = Y0, row = 0; y < Y1; y += 8, row++) {
      for (let x = X0 + (row % 2) * 8; x < X1; x += 16) out.push(html`<rect x=${x} y=${y} width="8" height="8" fill=${ink} />`);
    }
  } else if (kind === 'dots') {
    for (let y = Y0, row = 0; y < Y1; y += 7, row++) {
      for (let x = X0 + (row % 2) * 4.5; x < X1; x += 9) out.push(html`<circle cx=${x} cy=${y} r="1.5" fill=${ink} />`);
    }
  } else if (kind === 'waves') {
    for (let y = Y0; y < Y1; y += 7) {
      let d = `M${X0} ${y}`;
      for (let x = X0; x < X1; x += 12) d += ' q3 -3.2 6 0 t6 0';
      out.push(html`<path d=${d} stroke=${ink} stroke-width="1.8" fill="none" />`);
    }
  } else { // scales
    for (let y = Y0, row = 0; y < Y1; y += 6, row++) {
      for (let x = X0 + (row % 2) * 5; x < X1; x += 10) out.push(html`<path d=${`M${x - 5} ${y}a5 5 0 0 0 10 0`} stroke=${ink} stroke-width="1.6" fill="none" />`);
    }
  }
  return out;
}

function head(kind, fill) {
  const s = { fill, stroke: INK, 'stroke-width': 1.6, 'stroke-linejoin': 'round' };
  switch (kind) {
    case 'squircle': return html`<rect x="17" y="23" width="30" height="30" rx="10" ...${s} />`;
    case 'egg': return html`<ellipse cx="32" cy="37.5" rx="13.5" ry="16" ...${s} />`;
    case 'ghost': return html`<path d="M17.5 53V36.5a14.5 14.5 0 0 1 29 0V53l-4.8-3-4.9 3-4.8-3-4.8 3-4.9-3z" ...${s} />`;
    case 'box': return html`<rect x="16.5" y="24" width="31" height="28" rx="4.5" ...${s} />`;
    default: return html`<circle cx="32" cy="38" r="15" ...${s} />`;
  }
}

function eyes(kind, r) {
  const L = 26, R = 38, Y = 36.5;
  switch (kind) {
    case 'sleepy': return html`<path d=${`M${L - 3} ${Y}q3 2.4 6 0M${R - 3} ${Y}q3 2.4 6 0`} stroke=${INK} stroke-width="1.7" fill="none" stroke-linecap="round" />`;
    case 'wide': {
      const dx = (r() - 0.5) * 2.4, dy = (r() - 0.5) * 1.6;
      return html`<g><circle cx=${L} cy=${Y} r="4" fill="#ece6d8" stroke=${INK} stroke-width="1.3" /><circle cx=${R} cy=${Y} r="4" fill="#ece6d8" stroke=${INK} stroke-width="1.3" />
        <circle cx=${L + dx} cy=${Y + dy} r="1.9" fill=${INK} /><circle cx=${R + dx} cy=${Y + dy} r="1.9" fill=${INK} /></g>`;
    }
    case 'cyclops': return html`<g><circle cx="32" cy="35.5" r="5.6" fill="#ece6d8" stroke=${INK} stroke-width="1.4" /><circle cx="32.8" cy="36" r="2.6" fill=${INK} /><circle cx="33.8" cy="34.9" r=".8" fill="#ece6d8" /></g>`;
    case 'stern': return html`<g stroke=${INK} stroke-width="1.7" stroke-linecap="round"><path d=${`M${L - 3.5} ${Y - 4.5}l6 1.8M${R + 3.5} ${Y - 4.5}l-6 1.8`} /></g><circle cx=${L} cy=${Y} r="1.9" fill=${INK} /><circle cx=${R} cy=${Y} r="1.9" fill=${INK} />`;
    case 'shiny': return html`<g><ellipse cx=${L} cy=${Y} rx="2.4" ry="3.2" fill=${INK} /><ellipse cx=${R} cy=${Y} rx="2.4" ry="3.2" fill=${INK} />
      <circle cx=${L + 0.8} cy=${Y - 1.2} r=".85" fill="#ece6d8" /><circle cx=${R + 0.8} cy=${Y - 1.2} r=".85" fill="#ece6d8" /></g>`;
    default: return html`<g><circle cx=${L} cy=${Y} r="2.1" fill=${INK} /><circle cx=${R} cy=${Y} r="2.1" fill=${INK} /></g>`;
  }
}

function mouth(kind) {
  const p = { stroke: INK, 'stroke-width': 1.7, fill: 'none', 'stroke-linecap': 'round' };
  switch (kind) {
    case 'flat': return html`<path d="M28.5 44.5h7" ...${p} />`;
    case 'o': return html`<ellipse cx="32" cy="44.5" rx="2" ry="2.4" fill=${INK} />`;
    case 'grin': return html`<g><rect x="26.5" y="42" width="11" height="5" rx="2.5" fill="#ece6d8" stroke=${INK} stroke-width="1.3" /><path d="M30.2 42v5M33.8 42v5" stroke=${INK} stroke-width=".9" /></g>`;
    case 'smirk': return html`<path d="M28 44.5q4.5 2 8.5-1.8" ...${p} />`;
    default: return html`<path d="M27.5 43q4.5 4 9 0" ...${p} />`;
  }
}

function accessory(kind, accent, headFill) {
  const s = { stroke: INK, 'stroke-width': 1.5, 'stroke-linejoin': 'round' };
  switch (kind) {
    case 'crown': return html`<g><path d="M21.5 25V14.5l5.3 5L32 12l5.2 7.5 5.3-5V25z" fill="#d4a83a" ...${s} />
      <circle cx="32" cy="21" r="1.6" fill="#7cc0c6" stroke=${INK} stroke-width="1" /></g>`;
    case 'wizard': return html`<g><path d="M20 25.5L33.5 3.5q1.5 7 11.5 22z" fill=${accent === '#d4a83a' ? '#1d6b73' : '#2b2416'} ...${s} />
      <path d="M16.5 25.8q15.5 3.6 31 0" stroke=${INK} stroke-width="3.6" fill="none" stroke-linecap="round" />
      <path d="M16.5 25.8q15.5 3.6 31 0" stroke=${accent} stroke-width="1.8" fill="none" stroke-linecap="round" />
      <path d="M32 12.5l.9 1.9 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3z" fill="#d4a83a" /></g>`;
    case 'horns': return html`<g fill=${headFill === '#ece6d8' ? '#b9b09f' : '#ece6d8'} ...${s}>
      <path d="M21.5 27.5q-7-4-5.5-14.5 3 6.5 9.5 9.3z" /><path d="M42.5 27.5q7-4 5.5-14.5-3 6.5-9.5 9.3z" /></g>`;
    case 'antenna': return html`<g><path d="M32 23.5V12" stroke=${INK} stroke-width="1.6" /><circle cx="32" cy="10.5" r="3" fill=${accent} ...${s} /></g>`;
    case 'monocle': return html`<g fill="none"><circle cx="38" cy="36.5" r="5" stroke="#d4a83a" stroke-width="1.6" />
      <path d="M43 37.5q2.5 6 .5 13" stroke="#d4a83a" stroke-width="1" /></g>`;
    case 'headset': return html`<g><path d="M16.2 38a15.8 15.8 0 0 1 31.6 0" stroke=${INK} stroke-width="2.6" fill="none" />
      <rect x="12.5" y="33.5" width="6" height="10" rx="2.5" fill=${accent} ...${s} /><rect x="45.5" y="33.5" width="6" height="10" rx="2.5" fill=${accent} ...${s} />
      <path d="M15.5 43.5q1 6.5 9.5 6" stroke=${INK} stroke-width="1.5" fill="none" /><circle cx="25.5" cy="49.5" r="1.7" fill=${INK} /></g>`;
    default: return html`<g ...${s}><path d="M32 22l-8.5-5.5v10.5z" fill=${accent} /><path d="M32 22l8.5-5.5v10.5z" fill=${accent} />
      <circle cx="32" cy="22" r="2.6" fill=${accent} /></g>`; // bow
  }
}

const HEAD_KINDS = ['round', 'squircle', 'egg', 'ghost', 'box'];
const EYE_KINDS = ['dots', 'shiny', 'wide', 'sleepy', 'cyclops', 'stern'];
const MOUTH_KINDS = ['smile', 'flat', 'o', 'grin', 'smirk'];
const ACC_KINDS = ['crown', 'wizard', 'horns', 'antenna', 'monocle', 'headset', 'bow'];
const FIELD_KINDS = ['stripes', 'checks', 'dots', 'waves', 'scales'];

export function drawing(seed) {
  const r = seeded(String(seed || 'SpudDeck'));
  const f = pick(r, FIELDS);
  const fieldKind = pick(r, FIELD_KINDS);
  const headFill = pick(r, HEADS);
  const accent = ACCENTS[headFill];
  const headKind = pick(r, HEAD_KINDS);
  const eyeKind = pick(r, EYE_KINDS);
  const mouthKind = pick(r, MOUTH_KINDS);
  const acc = pick(r, ACC_KINDS);
  const blush = r() < 0.55;
  return { f, fieldKind, headFill, accent, headKind, eyeKind, mouthKind, acc, blush, r };
}

export function AgentArt({ seed, class: cls = '', label }) {
  const svg = useMemo(() => {
    const d = drawing(seed);
    return html`
      <rect x=${X0} y=${Y0} width=${X1 - X0} height=${Y1 - Y0} fill=${d.f.bg} />
      ${field(d.fieldKind, d.f.ink)}
      <circle cx="32" cy="36" r="25" fill=${d.f.spot} />
      <ellipse cx="32" cy="56.5" rx="14" ry="2.6" fill="#000" opacity=".35" />
      ${d.acc === 'horns' ? accessory('horns', d.accent, d.headFill) : null}
      ${head(d.headKind, d.headFill)}
      ${d.blush ? html`<g fill="#c08a5a" opacity=".55"><circle cx="21.5" cy="42.5" r="2.6" /><circle cx="42.5" cy="42.5" r="2.6" /></g>` : null}
      ${eyes(d.eyeKind, d.r)}
      ${mouth(d.mouthKind)}
      ${d.acc !== 'horns' ? accessory(d.acc, d.accent, d.headFill) : null}`;
  }, [seed]);
  return html`<svg class=${`art-svg ${cls}`} viewBox="3 2 58 58" preserveAspectRatio="xMidYMid meet"
    role=${label ? 'img' : undefined} aria-label=${label} aria-hidden=${label ? undefined : 'true'} focusable="false">${svg}</svg>`;
}
