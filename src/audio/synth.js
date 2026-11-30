// Every sound in Bars is synthesized here. Each voice takes (ctx, out, time, velocity, params)
// so the same code drives live playback and the OfflineAudioContext export.
import { mtof } from './util.js';

const cache = new WeakMap();
const C = ctx => { let c = cache.get(ctx); if (!c) cache.set(ctx, (c = {})); return c; };

function noiseBuf(ctx) {
  const c = C(ctx);
  if (!c.noise) {
    const n = ctx.sampleRate * 2, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    c.noise = b;
  }
  return c.noise;
}
function crackleBuf(ctx) {
  const c = C(ctx);
  if (!c.crackle) {
    const n = ctx.sampleRate * 4, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      lp += ((Math.random() * 2 - 1) * 0.02 - lp) * 0.3;
      d[i] = lp + (Math.random() < 0.0006 ? (Math.random() * 2 - 1) * 0.8 : 0);
    }
    c.crackle = b;
  }
  return c.crackle;
}
export function curve(ctx, amt) {
  const c = C(ctx), k = 'd' + Math.round(amt * 100);
  if (!c[k]) {
    const n = 2048, cur = new Float32Array(n), g = 1 + amt * 18;
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; cur[i] = Math.tanh(x * g) / Math.tanh(g); }
    c[k] = cur;
  }
  return c[k];
}
export function impulse(ctx, secs) {
  const n = Math.floor(ctx.sampleRate * secs), b = ctx.createBuffer(2, n, ctx.sampleRate), pre = Math.floor(ctx.sampleRate * 0.018);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < n; i++) {
      lp += ((Math.random() * 2 - 1) - lp) * 0.45;
      d[i] = lp * Math.pow(1 - (i - pre) / (n - pre), 3.2);
    }
  }
  return b;
}

function noise(ctx, t, dur) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf(ctx); s.loop = true;
  s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
  return s;
}
function filt(ctx, type, f, q = 0.7) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
function osc(ctx, type, f) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return o; }
// percussive envelope
function amp(ctx, t, peak, a, d) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(Math.max(peak, 0.0002), t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  return g;
}
// sustained envelope: attack, decay toward sus*peak with time constant tau, release at t+dur
function held(ctx, t, peak, a, tau, sus, dur, rel) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  g.gain.setTargetAtTime(peak * sus, t + a, tau);
  g.gain.setTargetAtTime(0, Math.max(t + a, t + dur), rel);
  return g;
}

// tonal voices used by chords and leads: (ctx, out, t, v, freq, dur)
const TONE = {
  ep(ctx, out, t, v, f, d) {
    const g = held(ctx, t, v * 0.5, 0.004, 0.6, 0.3, d, 0.09);
    const a = osc(ctx, 'sine', f), b = osc(ctx, 'sine', f * 2), bg = ctx.createGain(); bg.gain.value = 0.22;
    a.connect(g); b.connect(bg).connect(g);
    const tine = osc(ctx, 'sine', f * 4), tg = amp(ctx, t, v * 0.08, 0.002, 0.18); tine.connect(tg).connect(out);
    g.connect(out);
    for (const o of [a, b, tine]) { o.start(t); o.stop(t + d + 0.6); }
  },
  piano(ctx, out, t, v, f, d) {
    const g = held(ctx, t, v * 0.45, 0.003, 0.55, 0.05, d, 0.1), lp = filt(ctx, 'lowpass', 3800);
    const a = osc(ctx, 'triangle', f), b = osc(ctx, 'sine', f * 2), bg = ctx.createGain(); bg.gain.value = 0.3;
    a.connect(lp); b.connect(bg).connect(lp); lp.connect(g).connect(out);
    for (const o of [a, b]) { o.start(t); o.stop(t + d + 0.6); }
  },
  pad(ctx, out, t, v, f, d) {
    const g = held(ctx, t, v * 0.16, 0.28, 0.8, 0.85, d, 0.28), lp = filt(ctx, 'lowpass', 1100, 0.5);
    const a = osc(ctx, 'sawtooth', f * 0.996), b = osc(ctx, 'sawtooth', f * 1.004);
    a.connect(lp); b.connect(lp); lp.connect(g).connect(out);
    for (const o of [a, b]) { o.start(t); o.stop(t + d + 1.5); }
  },
  strings(ctx, out, t, v, f, d) {
    const g = held(ctx, t, v * 0.11, 0.1, 1, 0.9, d, 0.22), lp = filt(ctx, 'lowpass', 2100, 0.4);
    for (const det of [0.993, 1, 1.007]) { const o = osc(ctx, 'sawtooth', f * det); o.connect(lp); o.start(t); o.stop(t + d + 1.2); }
    lp.connect(g).connect(out);
  },
  bell(ctx, out, t, v, f, d) {
    const car = osc(ctx, 'sine', f), mod = osc(ctx, 'sine', f * 3.5), mg = ctx.createGain();
    mg.gain.setValueAtTime(f * 2, t); mg.gain.setTargetAtTime(f * 0.2, t, 0.12);
    mod.connect(mg).connect(car.frequency);
    const g = held(ctx, t, v * 0.32, 0.002, 0.5, 0.15, d + 0.25, 0.2);
    car.connect(g).connect(out);
    for (const o of [car, mod]) { o.start(t); o.stop(t + d + 1.5); }
  },
  pluck(ctx, out, t, v, f, d) {
    const o = osc(ctx, 'sawtooth', f), lp = filt(ctx, 'lowpass', 4000, 2);
    lp.frequency.setValueAtTime(4200, t); lp.frequency.setTargetAtTime(450, t, 0.07);
    const g = held(ctx, t, v * 0.28, 0.002, 0.22, 0.1, d, 0.06);
    o.connect(lp).connect(g).connect(out); o.start(t); o.stop(t + d + 0.5);
  },
  cowbell(ctx, out, t, v, f, d) { V.cowbell(ctx, out, t, v, { note: 69 + 12 * Math.log2(f / 440), dur: d }); },
};

export const V = {
  kick(ctx, out, t, v, o) {
    const dec = o.decay ?? 0.4, k = osc(ctx, 'sine', o.f0 ?? 165);
    k.frequency.setValueAtTime(o.f0 ?? 165, t);
    k.frequency.exponentialRampToValueAtTime(o.f1 ?? 47, t + (o.sweep ?? 0.075));
    const g = amp(ctx, t, v, 0.002, dec); k.connect(g).connect(out); k.start(t); k.stop(t + dec + 0.1);
    const n = noise(ctx, t, 0.02), hp = filt(ctx, 'highpass', 2500), ng = amp(ctx, t, v * 0.3, 0.001, 0.014);
    n.connect(hp).connect(ng).connect(out);
  },
  snare(ctx, out, t, v, o) {
    const dec = o.decay ?? 0.2;
    const n = noise(ctx, t, dec), bp = filt(ctx, 'bandpass', o.freq ?? 1900, 0.6), hp = filt(ctx, 'highpass', 350), g = amp(ctx, t, v * 0.9, 0.001, dec);
    n.connect(bp).connect(hp).connect(g).connect(out);
    const tn = o.tone ?? 200, s = osc(ctx, 'triangle', tn);
    s.frequency.setValueAtTime(tn, t); s.frequency.exponentialRampToValueAtTime(tn * 0.8, t + 0.08);
    const sg = amp(ctx, t, v * 0.5, 0.001, 0.09); s.connect(sg).connect(out); s.start(t); s.stop(t + 0.2);
  },
  clap(ctx, out, t, v, o) {
    const dec = o.decay ?? 0.17, n = noise(ctx, t, dec + 0.06), bp = filt(ctx, 'bandpass', 1150, 1.1), g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    for (let k = 0; k < 3; k++) { const s = t + k * 0.0105; g.gain.setValueAtTime(v, s); g.gain.exponentialRampToValueAtTime(v * 0.15, s + 0.009); }
    g.gain.setValueAtTime(v * 0.85, t + 0.032); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.032 + dec);
    n.connect(bp).connect(g).connect(out);
  },
  hat(ctx, out, t, v, o) {
    const dec = o.open ? 0.3 : (o.decay ?? 0.045);
    const n = noise(ctx, t, dec), hp = filt(ctx, 'highpass', 7200), bp = filt(ctx, 'bandpass', 10500, 0.5), g = amp(ctx, t, v * 0.5, 0.001, dec);
    n.connect(hp).connect(bp).connect(g).connect(out);
  },
  rim(ctx, out, t, v) {
    const s = osc(ctx, 'triangle', 480), g = amp(ctx, t, v * 0.5, 0.001, 0.035); s.connect(g).connect(out); s.start(t); s.stop(t + 0.08);
    const n = noise(ctx, t, 0.03), bp = filt(ctx, 'bandpass', 3200, 1.5), ng = amp(ctx, t, v * 0.4, 0.001, 0.02); n.connect(bp).connect(ng).connect(out);
  },
  chirp(ctx, out, t, v) {
    for (const [a, b, gv] of [[1500, 2700, 0.3], [3000, 4300, 0.1]]) {
      const s = osc(ctx, 'sine', a); s.frequency.setValueAtTime(a, t); s.frequency.exponentialRampToValueAtTime(b, t + 0.07);
      const g = amp(ctx, t, v * gv, 0.004, 0.07); s.connect(g).connect(out); s.start(t); s.stop(t + 0.12);
    }
  },
  cowbell(ctx, out, t, v, o) {
    const f = o.note ? mtof(o.note) : 560, dec = Math.min(o.dur ?? 0.3, 0.45);
    const bp = filt(ctx, 'bandpass', f * 1.6, 1.4), g = amp(ctx, t, v * 0.32, 0.001, dec);
    for (const m of [1, 1.48]) { const s = osc(ctx, 'square', f * m); s.connect(bp); s.start(t); s.stop(t + dec + 0.05); }
    bp.connect(g).connect(out);
  },
  sub(ctx, out, t, v, o, st) {
    const f = mtof(o.note), dur = o.dur, rel = 0.08, s = osc(ctx, 'sine', f);
    if (o.from != null && o.from !== o.note) { s.frequency.setValueAtTime(mtof(o.from), t); s.frequency.exponentialRampToValueAtTime(f, t + 0.09); }
    else s.frequency.setValueAtTime(f, t);
    const g = held(ctx, t, v, 0.004, o.decay ?? 0.6, o.sustain ?? 0.55, dur, rel / 3);
    const sh = ctx.createWaveShaper(); sh.curve = curve(ctx, o.drive ?? 0.3); sh.oversample = '2x';
    s.connect(g).connect(sh).connect(out); s.start(t); s.stop(t + dur + 0.6);
    if (o.from == null) {
      const k = osc(ctx, 'sine', f * 4); k.frequency.setValueAtTime(f * 4, t); k.frequency.exponentialRampToValueAtTime(f, t + 0.03);
      const kg = amp(ctx, t, v * 0.35, 0.001, 0.03); k.connect(kg).connect(out); k.start(t); k.stop(t + 0.06);
    }
    // mono 808: a new note cuts the previous one
    if (st) {
      const p = st.lastSub;
      if (p && p.end > t) { p.g.gain.cancelScheduledValues(t); p.g.gain.setTargetAtTime(0, t, 0.01); }
      st.lastSub = { g, end: t + dur + rel };
    }
  },
  keys(ctx, out, t, v, o) {
    const fn = TONE[o.voice] || TONE.ep, sc = v / Math.sqrt(o.notes.length);
    for (const n of o.notes) fn(ctx, out, t, sc, mtof(n), o.dur);
  },
  lead(ctx, out, t, v, o) { (TONE[o.voice] || TONE.piano)(ctx, out, t, v, mtof(o.note), o.dur); },
  crackle(ctx, out, t, v, o) {
    const s = ctx.createBufferSource(); s.buffer = crackleBuf(ctx); s.loop = true;
    const lp = filt(ctx, 'lowpass', 7000), g = ctx.createGain(); g.gain.value = v * 0.5;
    s.connect(lp).connect(g).connect(out); s.start(t, Math.random() * 3); s.stop(t + o.dur);
  },
  click(ctx, out, t, v, o) {
    const s = osc(ctx, 'sine', o.accent ? 1650 : 1100), g = amp(ctx, t, v * 0.45, 0.001, 0.035);
    s.connect(g).connect(out); s.start(t); s.stop(t + 0.06);
  },
};

export function playEvent(ctx, buses, e, t, st) {
  const fn = V[e.k], out = buses[e.cat];
  if (fn && out) fn(ctx, out, t, e.v, e, st);
}
