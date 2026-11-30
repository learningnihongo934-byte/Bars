// Listening: onsets (syllables / hits), tempo + downbeat, beatbox classes, hum pitch, tighten.
import { STYLES, snapToScale } from './styles.js';
import { stepDur } from './util.js';

const N = 1024;
const WIN = (() => { const w = new Float32Array(N); for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)); return w; })();

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang), h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < h; k++) {
        const a = i + k, b = a + h, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
function pct(arr, p) {
  const a = Array.from(arr).sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : 0;
}

export function spectral(data, sr) {
  const hop = Math.round(sr / 100), nb = N / 2, nF = Math.max(0, Math.floor((data.length - N) / hop) + 1);
  const flux = new Float32Array(nF), rms = new Float32Array(nF), cent = new Float32Array(nF), low = new Float32Array(nF), high = new Float32Array(nF);
  const re = new Float32Array(N), im = new Float32Array(N);
  let prev = new Float32Array(nb), cur = new Float32Array(nb);
  const hz = sr / N, lowBin = Math.round(200 / hz), highBin = Math.round(5000 / hz);
  for (let f = 0; f < nF; f++) {
    const off = f * hop; let e = 0;
    for (let i = 0; i < N; i++) { const x = data[off + i]; e += x * x; re[i] = x * WIN[i]; im[i] = 0; }
    fft(re, im);
    rms[f] = Math.sqrt(e / N);
    let fl = 0, num = 0, den = 0, lo = 0, hi = 0;
    for (let k = 1; k < nb; k++) {
      const m = Math.hypot(re[k], im[k]), lm = Math.log1p(m * 10), d = lm - prev[k];
      cur[k] = lm; if (d > 0) fl += d;
      const p = m * m; num += p * k * hz; den += p;
      if (k < lowBin) lo += p; else if (k > highBin) hi += p;
    }
    flux[f] = fl; cent[f] = den ? num / den : 0; low[f] = den ? lo / den : 0; high[f] = den ? hi / den : 0;
    const t = prev; prev = cur; cur = t;
  }
  return { fps: sr / hop, hop, sr, flux, rms, cent, low, high };
}

export function onsetsFrom(sp) {
  const { flux, rms, fps, hop, sr } = sp, n = flux.length;
  if (n < 8) return [];
  const w = Math.max(2, Math.round(fps * 0.12)), cs = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cs[i + 1] = cs[i] + flux[i];
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - w), b = Math.min(n, i + w + 1); env[i] = Math.max(0, flux[i] - (cs[b] - cs[a]) / (b - a)); }
  const ep = pct(env.filter(v => v > 0), 0.9) || 1e-6;
  const loud = pct(rms, 0.95) || 1e-6, gate = Math.max(0.003, pct(rms, 0.15) * 2.5, loud * 0.06);
  const gap = Math.round(fps * 0.07), out = [];
  for (let i = 2; i < n - 2; i++) {
    const v = env[i];
    if (v < ep * 0.18) continue;
    let isMax = true;
    for (let d = -3; d <= 3 && isMax; d++) if (d && i + d >= 0 && i + d < n && env[i + d] > v) isMax = false;
    if (!isMax) continue;
    let r = 0; for (let k = i; k < Math.min(n, i + 8); k++) r = Math.max(r, rms[k]);
    if (r < gate) continue;
    const lastO = out[out.length - 1];
    if (lastO && i - lastO.i < gap) { if (v > lastO.v) out.pop(); else continue; }
    out.push({ i, v, r });
  }
  return out.map(o => ({
    t: +((o.i * hop + N / 2) / sr - 0.004).toFixed(4),
    s: +(0.4 * Math.min(1, o.v / ep) + 0.6 * Math.min(1, o.r / loud)).toFixed(3),
    i: o.i,
  }));
}

// Find tempo, triplet feel and the first downbeat from a list of onsets.
// o: { pref, fixed?, snareAt, cls? (per-onset 'k' | 's' | 'h') }
export function findGrid(onsets, dur, o) {
  const pref = o.pref, lo = pref / Math.SQRT2, hi = pref * Math.SQRT2, fps = 100;
  let best = o.fixed || pref;
  if (!o.fixed) {
    const n = Math.ceil(dur * fps) + 8, x = new Float32Array(n);
    for (const e of onsets) { const c = Math.round(e.t * fps); for (let d = -2; d <= 2; d++) { const i = c + d; if (i >= 0 && i < n) x[i] += e.s * Math.exp((-d * d) / 2); } }
    const maxLag = Math.min(n - 2, Math.ceil(((fps * 60) / lo) * 2) + 3), a = new Float32Array(maxLag + 2);
    for (let L = 0; L <= maxLag + 1; L++) { let s = 0; for (let i = 0; i + L < n; i++) s += x[i] * x[i + L]; a[L] = s / (n - L); }
    const A = L => { if (L < 1 || L >= maxLag) return 0; const i = Math.floor(L), f = L - i; return (a[i] * (1 - f) + a[i + 1] * f) / (a[0] || 1); };
    const score = b => { const L = (fps * 60) / b; return (A(L) + 0.8 * A(L / 2) + 0.6 * A(L / 4) + 0.4 * A(L * 2)) * (1 - 0.25 * Math.abs(Math.log2(b / pref))); };
    let bs = -1;
    for (let b = lo; b <= hi; b += 0.25) { const s = score(b); if (s > bs) { bs = s; best = b; } }
    const c = best;
    for (let b = c - 0.3; b <= c + 0.3; b += 0.02) { const s = score(b); if (s > bs) { bs = s; best = b; } }
    best = Math.round(best * 10) / 10;
  }
  const s16 = 60 / best / 4, s12 = 60 / best / 3, bar = s16 * 16;
  const circ = step => { let C = 0, S = 0, W = 0; for (const e of onsets) { const w = e.s * e.s, a = (2 * Math.PI * e.t) / step; C += w * Math.cos(a); S += w * Math.sin(a); W += w; } const ph = ((Math.atan2(S, C) / (2 * Math.PI)) * step + step) % step; return { R: W ? Math.hypot(C, S) / W : 0, ph }; };
  const g16 = circ(s16), g12 = circ(s12), triplet = !o.cls && g12.R > g16.R * 1.2 && g12.R > 0.3;
  const snareAt = o.snareAt || [8];
  const T = new Float32Array(16);
  for (let p = 0; p < 16; p++) T[p] = p % 4 === 0 ? 1 : p % 2 === 0 ? 0.45 : 0.15;
  T[0] += 0.4; for (const s of snareAt) T[s] += 0.9;
  const cands = [];
  if (triplet) for (let j = 0; j < 12; j++) cands.push(g12.ph + j * s12);
  else for (let j = 0; j < 16; j++) cands.push(g16.ph + j * s16);
  let bestD = cands[0], bsc = -1;
  for (const d of cands) {
    let sc = 0;
    onsets.forEach((e, idx) => {
      const pos = ((((e.t - d) / s16) % 16) + 16) % 16, p = Math.round(pos) % 16, w = e.s * (1 - Math.abs(pos - Math.round(pos)));
      if (o.cls) { const c = o.cls[idx]; sc += w * (c === 'k' ? (p === 0 ? 2 : p % 4 === 0 ? 0.5 : p % 2 === 0 ? 0.3 : 0.1) : c === 's' ? (snareAt.includes(p) ? 2 : 0.1) : 0.2); }
      else sc += w * T[p];
    });
    if (sc > bsc) { bsc = sc; bestD = d; }
  }
  const first = (onsets.find(e => e.s > 0.25) || onsets[0] || { t: 0 }).t;
  const d0 = bestD + Math.floor((first + 2 * s16 - bestD) / bar) * bar;
  return { bpm: best, d0, triplet, s16 };
}

function kmeans3(pts) {
  const dim = pts[0].length, order = pts.map((p, i) => [p[0], i]).sort((a, b) => a[0] - b[0]);
  let cen = [0.15, 0.5, 0.85].map(q => pts[order[Math.min(order.length - 1, Math.floor(q * order.length))][1]].slice());
  let lab = new Array(pts.length).fill(0);
  for (let it = 0; it < 25; it++) {
    lab = pts.map(p => { let bi = 0, bd = Infinity; cen.forEach((c, j) => { let d = 0; for (let k = 0; k < dim; k++) d += (p[k] - c[k]) ** 2; if (d < bd) { bd = d; bi = j; } }); return bi; });
    cen = cen.map((c, j) => { const m = pts.filter((_, i) => lab[i] === j); if (!m.length) return c; return c.map((_, k) => m.reduce((s, p) => s + p[k], 0) / m.length); });
  }
  return { lab, cen };
}

// Beatbox recording -> kick/snare/hat lanes (64 steps) and its tempo.
export function beatboxToDrums(data, sr, style, fixedBpm) {
  const sp = spectral(data, sr), ons = onsetsFrom(sp);
  if (ons.length < 4) return null;
  const feats = ons.map(o => {
    let c = 0, l = 0, h = 0, k = 0;
    for (let f = o.i; f < Math.min(sp.flux.length, o.i + 4); f++, k++) { c += sp.cent[f]; l += sp.low[f]; h += sp.high[f]; }
    k = k || 1;
    return [Math.log2(c / k + 50), l / k, h / k];
  });
  const z = feats[0].map((_, d) => { const v = feats.map(f => f[d]), m = v.reduce((a, b) => a + b, 0) / v.length, sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) || 1; return [m, sd]; });
  const pts = feats.map(f => f.map((x, d) => (x - z[d][0]) / z[d][1]));
  const { lab, cen } = kmeans3(pts);
  const rank = cen.map((c, j) => [c[0] - c[1] * 1.5 + c[2], j]).sort((a, b) => a[0] - b[0]);
  const role = {}; role[rank[0][1]] = 'k'; role[rank[1][1]] = 's'; role[rank[2][1]] = 'h';
  const cls = lab.map(l => role[l]);
  const st = STYLES[style];
  const gr = findGrid(ons, data.length / sr, { pref: fixedBpm || st.pref, fixed: fixedBpm, snareAt: st.snareAt, cls });
  const kick = new Array(64).fill(0), snare = new Array(64).fill(0), hat = new Array(64).fill(0);
  let maxStep = 0;
  ons.forEach((o, i) => {
    const step = Math.round((o.t - gr.d0) / gr.s16);
    if (step < 0 || step >= 64) return;
    const lane = cls[i] === 'k' ? kick : cls[i] === 's' ? snare : hat, v = +Math.max(0.55, Math.min(1, o.s * 1.3)).toFixed(2);
    lane[step] = Math.max(lane[step], v);
    maxStep = Math.max(maxStep, step);
  });
  const bars = Math.max(1, Math.min(4, Math.floor(maxStep / 16) + 1)), L = bars * 16;
  if (bars === 3) for (let i = 48; i < 64; i++) { kick[i] = kick[i - 32]; snare[i] = snare[i - 32]; hat[i] = hat[i - 32]; }
  else for (let i = L; i < 64; i++) { kick[i] = kick[i % L]; snare[i] = snare[i % L]; hat[i] = hat[i % L]; }
  return { bpm: gr.bpm, kick, snare, hat, hits: ons.length };
}

// YIN pitch track, ~100 frames/s. midi[] is NaN where unvoiced.
export function pitchTrack(data, sr) {
  const f = Math.max(1, Math.floor(sr / 16000)), sr2 = sr / f, n = Math.floor(data.length / f), x = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < f; k++) s += data[i * f + k]; x[i] = s / f; }
  const W = Math.round(sr2 * 0.032), hop = Math.round(sr2 * 0.01), tmin = Math.floor(sr2 / 700), tmax = Math.ceil(sr2 / 65);
  const frames = Math.max(0, Math.floor((n - W - tmax) / hop)), midi = new Float32Array(frames).fill(NaN), rms = new Float32Array(frames);
  for (let fr = 0; fr < frames; fr++) { const o = fr * hop; let e = 0; for (let i = 0; i < W; i++) e += x[o + i] ** 2; rms[fr] = Math.sqrt(e / W); }
  const gate = Math.max(0.004, pct(rms, 0.95) * 0.12), d = new Float32Array(tmax + 1);
  for (let fr = 0; fr < frames; fr++) {
    if (rms[fr] < gate) continue;
    const o = fr * hop;
    for (let tau = 1; tau <= tmax; tau++) { let s = 0; for (let i = 0; i < W; i++) { const df = x[o + i] - x[o + i + tau]; s += df * df; } d[tau] = s; }
    let sum = 0, tau = -1;
    for (let t = 1; t <= tmax; t++) {
      sum += d[t];
      let v = (d[t] * t) / (sum || 1), nv;
      if (t >= tmin && v < 0.15) {
        while (t + 1 <= tmax && (nv = (d[t + 1] * (t + 1)) / (sum + d[t + 1])) < v) { t++; sum += d[t]; v = nv; }
        tau = t; break;
      }
    }
    if (tau < 0) continue;
    const a = d[tau - 1] ?? d[tau], b = d[tau], c = d[tau + 1] ?? d[tau], den = a - 2 * b + c;
    const tt = den ? tau + (0.5 * (a - c)) / den : tau;
    midi[fr] = 69 + 12 * Math.log2(sr2 / tt / 440);
  }
  return { fps: sr2 / hop, midi };
}

// Hum recording -> a 64-step note lane. offset: song time of sample 0. from: song time the 4 bars start.
export function humToLane(tr, offset, song, from, kind) {
  const sd = stepDur(song), g0 = Math.round(from / sd), raw = new Array(64).fill(null);
  for (let k = 0; k < 64; k++) {
    const ts = (g0 + k) * sd - offset, a = Math.floor(ts * tr.fps), b = Math.ceil((ts + sd) * tr.fps), vals = [];
    let tot = 0;
    for (let i = a; i < b; i++) { if (i < 0 || i >= tr.midi.length) continue; tot++; if (!isNaN(tr.midi[i])) vals.push(tr.midi[i]); }
    if (tot && vals.length / tot >= 0.5) { vals.sort((p, q) => p - q); raw[k] = vals[vals.length >> 1]; }
  }
  const voiced = raw.filter(v => v != null);
  if (voiced.length < 2) return null;
  const med = [...voiced].sort((p, q) => p - q)[voiced.length >> 1], target = kind === 'bass' ? 38 : 69;
  const shift = Math.round((target - med) / 12) * 12;
  const lane = new Array(64).fill(null);
  let cur = null, prevN = null;
  for (let k = 0; k < 64; k++) {
    const m = raw[k] == null ? null : snapToScale(Math.round(raw[k] + shift), song.key);
    if (m == null) { cur = null; continue; }
    if (cur && cur.n === m) { cur.len++; continue; }
    const idx = (g0 + k) % 64;
    cur = { n: m, len: 1, g: kind === 'bass' && !!cur && prevN != null };
    lane[idx] = cur; prevN = m;
  }
  return lane;
}

// Nudge each syllable toward the song grid. Returns a new buffer (same length + margin).
export function tighten(data, sr, onsets, offset, song, amount, triplet) {
  if (!amount || !onsets || onsets.length < 2) return data;
  const step = triplet ? (4 * stepDur(song)) / 3 : stepDur(song), maxS = 0.07, xf = Math.round(sr * 0.006);
  const out = new Float32Array(data.length + Math.ceil(sr * maxS) + xf);
  const starts = onsets.map(o => Math.max(0, Math.round((o.t - 0.012) * sr)));
  const shifts = onsets.map(o => { const st = offset + o.t, tg = Math.round(st / step) * step; return Math.round(Math.max(-maxS, Math.min(maxS, tg - st)) * amount * sr); });
  const segs = [[0, starts[0], 0]];
  for (let k = 0; k < starts.length; k++) segs.push([starts[k], starts[k + 1] ?? data.length, shifts[k]]);
  for (const [a, b, sh] of segs) {
    if (b <= a) continue;
    const end = Math.min(data.length, b + xf);
    for (let i = a; i < end; i++) {
      const j = i + sh;
      if (j < 0 || j >= out.length) continue;
      let w = 1;
      if (a > 0 && i < a + xf) w = (i - a) / xf;
      if (i >= b) w = 1 - (i - b) / xf;
      out[j] += data[i] * w;
    }
  }
  return out;
}
