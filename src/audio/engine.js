// Song -> timed events (the arrangement + flow lock), the live scheduler, and offline export.
import { STYLES, bassRoot } from './styles.js';
import { playEvent, impulse } from './synth.js';
import { buildChain } from './vocalfx.js';
import { stepDur, songDur } from './util.js';

const EMPTY = { acc: new Float32Array(0), act: new Uint8Array(0), triplet: false, any: false };

// Where the lead vocals put their syllables, on the song's 16th grid.
export function computeFlow(song) {
  const sd = stepDur(song), total = song.bars * 16 + 128;
  const acc = new Float32Array(total), act = new Uint8Array(total);
  const leads = song.takes.filter(t => !t.mute && t.role === 'lead');
  let c16 = 0, s16 = 0, c12 = 0, s12 = 0, W = 0;
  const hold = Math.max(1, Math.round(0.3 / sd));
  for (const t of leads) for (const o of t.onsets || []) {
    const st = t.offset + o.t, g = Math.round(st / sd);
    if (g < 0 || g >= total) continue;
    acc[g] = Math.max(acc[g], o.s);
    for (let k = 0; k < hold && g + k < total; k++) act[g + k] = 1;
    const w = o.s * o.s, a = (2 * Math.PI * st) / sd, b = (2 * Math.PI * st) / ((4 * sd) / 3);
    c16 += w * Math.cos(a); s16 += w * Math.sin(a); c12 += w * Math.cos(b); s12 += w * Math.sin(b); W += w;
  }
  const R16 = W ? Math.hypot(c16, s16) / W : 0, R12 = W ? Math.hypot(c12, s12) / W : 0;
  return { acc, act, triplet: R12 > R16 * 1.2 && R12 > 0.3, any: leads.length > 0, R16, R12 };
}

export function buildEvents(song, opts = {}) {
  const st = STYLES[song.style], P = song.pattern, sd = stepDur(song), bars = opts.bars ?? song.bars;
  const ev = [], A = song.arrange, intro = A ? song.intro : 0, lock = song.lock, ex = opts.exclude || [];
  const flow = opts.flow || EMPTY, fa = i => flow.acc[i] || 0, ft = i => flow.act[i] || 0;
  const T = g => g * sd + (g & 1 ? song.swing * sd : 0);
  let prevBass = null;
  for (let b = 0; b < bars; b++) {
    const pb = b % 4, base = pb * 16, g0 = b * 16, chord = P.chords[pb];
    const isIntro = b < intro, last = A && b === bars - 1 && bars > intro + 2;
    const fill = A && !isIntro && !last && (b - intro) % 8 === 7, drumsOn = !isIntro && !last;
    let dens = 0, early = 0, late = 0;
    for (let s = 0; s < 16; s++) { if (fa(g0 + s) > 0.2) dens++; if (ft(g0 + s)) s < 12 ? early++ : late++; }
    const gapFill = flow.any && st.half && !fill && lock > 0.3 && early > 3 && late === 0;
    // flow lock: extra kicks on the bar's strongest off-beat syllables
    const extra = new Set();
    if (drumsOn && flow.any && lock > 0.05) {
      const c = [];
      for (let s = 1; s < 16; s++) {
        const i = base + s, a = fa(g0 + s);
        if (a > 0.3 && s % 4 && !P.kick[i] && !P.snare[i] && !st.snareAt.includes(s) && !P.kick[base + s - 1] && !P.kick[base + ((s + 1) % 16)]) c.push([a, s]);
      }
      c.sort((x, y) => y[0] - x[0]);
      for (const [, s] of c.slice(0, Math.round(lock * 2.2))) if (!(fill && s >= 8)) extra.add(s);
    }
    if (drumsOn) {
      const trip = flow.triplet && st.half && lock > 0.3;
      for (let s = 0; s < 16; s++) {
        const i = base + s, t = T(g0 + s);
        const kv = P.kick[i] || (extra.has(s) ? 0.82 : 0);
        if (kv && !(fill && s >= 8)) ev.push({ t, k: 'kick', cat: 'drums', v: kv, ...st.kick });
        if (P.snare[i]) ev.push({ t, k: 'snare', cat: 'drums', v: P.snare[i] * 0.9, ...st.snare });
        if (P.clap[i]) ev.push({ t, k: 'clap', cat: 'drums', v: P.clap[i] * 0.75 });
        if (fill && s >= 12) {
          if (st.half) for (const h of [0, 0.5]) ev.push({ t: t + h * sd, k: 'snare', cat: 'drums', v: 0.3 + 0.1 * (s - 12) + h * 0.1, ...st.snare });
          else if (s >= 14) ev.push({ t, k: 'snare', cat: 'drums', v: 0.5, ...st.snare });
        }
        if (!trip && P.hat[i]) {
          let roll = P.roll[i] || 0;
          if (st.half && (fill || gapFill) && s >= 12 && s % 2 === 0) roll = Math.max(roll, s >= 14 ? 4 : 3);
          if (roll > 1) for (let r = 0; r < roll; r++) ev.push({ t: t + (r * sd) / roll, k: 'hat', cat: 'drums', v: P.hat[i] * (0.55 + (0.45 * r) / roll) });
          else ev.push({ t, k: 'hat', cat: 'drums', v: P.hat[i] });
        }
        if (P.ohat[i]) ev.push({ t, k: 'hat', open: true, cat: 'drums', v: P.ohat[i] * 0.7 });
        if (P.perc[i]) ev.push({ t, k: st.perc, cat: 'drums', v: P.perc[i] * 0.7 });
      }
      if (trip) for (let k = 0; k < 12; k++) ev.push({ t: (g0 + (k * 4) / 3) * sd, k: 'hat', cat: 'drums', v: k % 3 === 0 ? 0.85 : 0.55 });
    } else if (last) ev.push({ t: T(g0), k: 'kick', cat: 'drums', v: 1, ...st.kick });

    if (!ex.includes('sub') && chord) {
      const notes = [];
      if (drumsOn) {
        for (let s = 0; s < 16; s++) { const n = P.bass[base + s]; if (n && !(fill && s >= 8)) notes.push({ s, n: n.n, len: n.len, g: n.g }); }
        for (const s of extra) if (!notes.some(x => x.s === s)) notes.push({ s, n: bassRoot(chord, song.key), len: 4, g: false });
        notes.sort((a, b) => a.s - b.s);
      } else if (last) notes.push({ s: 0, n: bassRoot(P.chords[0], song.key), len: 16, g: false });
      notes.forEach((x, k) => {
        const nx = notes[k + 1], len = Math.max(1, Math.min(x.len, nx ? nx.s - x.s : x.len));
        ev.push({ t: T(g0 + x.s), k: 'sub', cat: 'bass', v: 0.9, note: x.n, dur: len * sd, from: x.g && prevBass != null ? prevBass : null,
          drive: song.drive, decay: st.shortBass ? 0.15 : 0.9, sustain: st.shortBass ? 0.3 : 0.6 });
        prevBass = x.n;
      });
    }
    if (!ex.includes('keys') && chord) for (const [hs, hl] of chord.hits)
      ev.push({ t: T(g0 + hs), k: 'keys', cat: 'music', v: isIntro ? 0.42 : 0.5, notes: chord.notes, dur: hl * sd, voice: st.keys });
    if (!ex.includes('lead')) {
      const duck = 1 - Math.min(1, dens / 8) * 0.6 * lock;
      for (let s = 0; s < 16; s++) { const m = P.melody[base + s]; if (m) ev.push({ t: T(g0 + s), k: 'lead', cat: 'music', v: 0.5 * duck, note: m.n, dur: m.len * sd, voice: st.lead || 'piano' }); }
    }
    if (st.crackle) ev.push({ t: T(g0), k: 'crackle', cat: 'music', v: 0.35, dur: 16 * sd });
  }
  if (!opts.noVox) {
    const solo = song.takes.some(t => t.solo);
    for (const t of song.takes) if (solo ? t.solo : !t.mute) ev.push({ t: t.offset, k: 'vox', cat: 'vox', take: t });
  }
  if (opts.clicks != null) for (let k = 0; k < 4; k++) ev.push({ t: opts.clicks + k * 4 * sd, k: 'click', cat: 'click', v: 0.7, accent: k === 0 });
  ev.sort((a, b) => a.t - b.t);
  return ev;
}

function comp(ctx, th, ratio, att, rel, knee = 6) {
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = th; c.ratio.value = ratio; c.attack.value = att; c.release.value = rel; c.knee.value = knee;
  return c;
}
export function makeGraph(ctx) {
  const g = {}, G = () => ctx.createGain();
  g.master = G();
  const lim = comp(ctx, -2, 20, 0.002, 0.1, 0); g.master.connect(lim); g.out = lim;
  g.beat = G(); g.beat.connect(comp(ctx, -12, 2.5, 0.015, 0.2)).connect(g.master);
  g.drums = G(); g.drums.connect(g.beat);
  g.bass = G(); g.bass.connect(g.beat);
  g.music = G(); g.tone = ctx.createBiquadFilter(); g.tone.type = 'lowpass'; g.music.connect(g.tone).connect(g.beat);
  g.vox = G(); g.vox.connect(comp(ctx, -10, 2, 0.01, 0.15)).connect(g.master);
  g.rev = ctx.createConvolver(); g.rev.buffer = impulse(ctx, 2.3); g.revRet = G(); g.rev.connect(g.revRet).connect(g.master);
  g.dly = ctx.createDelay(2); g.dlyLp = ctx.createBiquadFilter(); g.dlyLp.type = 'lowpass'; g.dlyLp.frequency.value = 3200;
  g.dlyFb = G(); g.dlyFb.gain.value = 0.32; g.dlyRet = G();
  g.dly.connect(g.dlyLp); g.dlyLp.connect(g.dlyFb).connect(g.dly); g.dlyLp.connect(g.dlyRet).connect(g.master);
  g.click = G(); g.click.connect(ctx.destination);
  return g;
}
export function applyMix(g, song) {
  g.beat.gain.value = song.mix.beat;
  g.vox.gain.value = song.mix.vox;
  g.revRet.gain.value = song.mix.fx * 1.3;
  g.dlyRet.gain.value = song.mix.fx * 0.9;
  g.dly.delayTime.value = Math.min(1.9, (60 / song.bpm) * 0.75);
  g.tone.frequency.value = 500 + Math.pow(song.bright, 2) * 15000;
  g.drums.gain.value = 0.85; g.bass.gain.value = 0.55; g.music.gain.value = 0.5;
}

const abCache = new WeakMap();
function audioBuf(ctx, data, sr) {
  const c = abCache.get(data);
  if (c && c.ctx === ctx) return c.buf;
  const buf = ctx.createBuffer(1, data.length, sr); buf.copyToChannel(data, 0);
  abCache.set(data, { ctx, buf });
  return buf;
}
const lowerBound = (ev, t) => { let lo = 0, hi = ev.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ev[m].t < t) lo = m + 1; else hi = m; } return lo; };
const upperBound = (ev, t) => { let lo = 0, hi = ev.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ev[m].t <= t) lo = m + 1; else hi = m; } return lo; };

export class Player {
  constructor() { this.ctx = null; this.playing = false; this.cursor = 0; this.timer = null; this.srcs = []; }
  ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      this.g = makeGraph(this.ctx);
      this.g.out.connect(this.ctx.destination);
      this.an = this.ctx.createAnalyser(); this.an.fftSize = 1024; this.g.out.connect(this.an);
    }
    if (this.ctx.state !== 'running') this.ctx.resume();
    return this.ctx;
  }
  get latency() { return (this.ctx && (this.ctx.outputLatency || this.ctx.baseLatency)) || 0.01; }
  // opts: { song, dur, loop, getData, onEnd }
  start(events, from, opts) {
    this.ensure(); this.halt();
    const ctx = this.ctx, g = this.g, G = dst => { const x = ctx.createGain(); x.connect(dst); return x; };
    applyMix(g, opts.song);
    this.grp = { drums: G(g.drums), bass: G(g.bass), music: G(g.music), click: G(g.click) };
    this.st = {}; this.opts = opts; this.events = events; this.dur = opts.dur;
    this.t0 = ctx.currentTime + 0.08 - from; this.base = 0; this.until = ctx.currentTime;
    this.idx = lowerBound(events, from);
    for (const e of events) {
      if (e.k !== 'vox' || e.t >= from) continue;
      const d = opts.getData(e.take);
      if (d && e.t + d.data.length / d.sr > from) this.vox(e, this.t0 + from, from - e.t);
    }
    this.playing = true;
    this.timer = setInterval(() => this.pump(), 25);
    this.pump();
  }
  pump() {
    const ctx = this.ctx, now = ctx.currentTime, ahead = now + 0.16, ev = this.events, loop = this.opts.loop && this.dur > 0;
    for (;;) {
      if (this.idx >= ev.length) {
        if (loop && this.t0 + this.base + this.dur <= ahead) { this.base += this.dur; this.idx = 0; if (!ev.length) break; continue; }
        break;
      }
      const e = ev[this.idx], when = this.t0 + this.base + e.t;
      if (loop && e.t >= this.dur) { this.idx = ev.length; continue; }
      if (when > ahead) break;
      this.idx++;
      if (e.k === 'vox') { this.vox(e, Math.max(when, now), Math.max(0, now - when)); continue; }
      if (when < now - 0.02) continue;
      playEvent(ctx, this.grp, e, Math.max(when, now), this.st);
    }
    this.until = ahead;
    if (!loop && isFinite(this.dur) && now > this.t0 + this.dur + 0.3) { const cb = this.opts.onEnd; this.stop(); this.cursor = 0; cb && cb(); }
  }
  vox(e, when, skip) {
    const d = this.opts.getData(e.take);
    if (!d) return;
    const buf = audioBuf(this.ctx, d.data, d.sr);
    if (skip >= buf.duration) return;
    const chain = buildChain(this.ctx, this.g, e.take), s = this.ctx.createBufferSource();
    s.buffer = buf; s.connect(chain.input); s.start(when, skip);
    this.srcs.push(s);
    s.onended = () => { const i = this.srcs.indexOf(s); if (i >= 0) this.srcs.splice(i, 1); try { chain.input.disconnect(); } catch {} };
  }
  get pos() {
    if (!this.playing) return this.cursor;
    let p = this.ctx.currentTime - this.t0;
    if (this.opts.loop && this.dur > 0 && p >= 0) p %= this.dur;
    return p;
  }
  setEvents(events, dur) {
    if (!this.playing) return;
    if (dur != null) this.dur = dur;
    const done = this.until - this.t0 - this.base;
    this.events = events;
    this.idx = upperBound(events, done);
  }
  halt() {
    clearInterval(this.timer); this.timer = null;
    if (this.grp) {
      const now = this.ctx.currentTime, grp = this.grp;
      for (const k in grp) grp[k].gain.setTargetAtTime(0, now, 0.01);
      setTimeout(() => { for (const k in grp) try { grp[k].disconnect(); } catch {} }, 300);
      this.grp = null;
    }
    for (const s of this.srcs) try { s.stop(); } catch {}
    this.srcs = [];
    this.playing = false;
  }
  stop() { if (this.playing) this.cursor = Math.max(0, this.pos); this.halt(); }
  preview(e) {
    const ctx = this.ensure();
    applyMix(this.g, e.song);
    playEvent(ctx, { drums: this.g.drums, bass: this.g.bass, music: this.g.music }, e, ctx.currentTime + 0.02, {});
  }
}

// opts: { cats: [...], roles: [...] }
export async function renderSong(song, getData, opts = {}) {
  const sr = 44100, dur = songDur(song) + 2.5;
  const ctx = new OfflineAudioContext(2, Math.ceil(dur * sr), sr);
  const g = makeGraph(ctx); g.out.connect(ctx.destination); applyMix(g, song);
  const cats = opts.cats || ['drums', 'bass', 'music', 'vox'];
  const grp = { drums: g.drums, bass: g.bass, music: g.music };
  const st = {}, flow = computeFlow(song);
  for (const e of buildEvents(song, { flow })) {
    if (!cats.includes(e.cat)) continue;
    if (e.k === 'vox') {
      if (opts.roles && !opts.roles.includes(e.take.role)) continue;
      const d = getData(e.take);
      if (!d) continue;
      const buf = ctx.createBuffer(1, d.data.length, d.sr); buf.copyToChannel(d.data, 0);
      const ch = buildChain(ctx, g, e.take), s = ctx.createBufferSource();
      s.buffer = buf; s.connect(ch.input); s.start(Math.max(0, e.t), Math.max(0, -e.t));
      continue;
    }
    if (e.t >= 0) playEvent(ctx, grp, e, e.t, st);
  }
  return ctx.startRendering();
}
