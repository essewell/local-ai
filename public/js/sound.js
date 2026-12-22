// Opt-in clicks, synthesised with WebAudio. Off unless the user turns it on; the choice is remembered.
const KEY = 'local-ai:sound';
let ctx = null;

export const soundEnabled = () => localStorage.getItem(KEY) === 'on';
export function setSoundEnabled(on) { localStorage.setItem(KEY, on ? 'on' : 'off'); if (on) play('toggle'); }

// Each note: [startOffsetS, fromHz, toHz, durS, gain]
const VOICES = {
  cast: [[0, 520, 780, 0.07, 0.09], [0.07, 780, 1170, 0.09, 0.07]],
  free: [[0, 900, 300, 0.22, 0.08]],
  toggle: [[0, 660, 660, 0.05, 0.06]],
};

export function play(kind) {
  if (!soundEnabled()) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    const t0 = ctx.currentTime;
    for (const [at, from, to, dur, vol] of VOICES[kind] ?? []) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(from, t0 + at);
      osc.frequency.exponentialRampToValueAtTime(to, t0 + at + dur);
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + dur + 0.02);
    }
  } catch { /* audio is decoration; never let it break an action */ }
}
