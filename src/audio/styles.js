// Style definitions and the 4-bar pattern generator.
import { rng, pick } from './util.js';

export const STYLES = {
  trap: {
    name: 'Trap', pref: 145, swing: 0, half: true, keys: 'pad', lead: 'bell', drive: 0.35, glide: 0.3, snareAt: [8], perc: 'rim', clapLayer: true,
    kick: { decay: 0.38, f0: 165, f1: 46 }, snare: { freq: 2000, decay: 0.18, tone: 210 },
  },
  boombap: {
    name: 'Boom bap', pref: 90, swing: 0.2, half: false, keys: 'ep', lead: null, drive: 0.12, glide: 0, snareAt: [4, 12], perc: 'rim', crackle: true, shortBass: true,
    kick: { decay: 0.4, f0: 140, f1: 52, sweep: 0.05 }, snare: { freq: 1500, decay: 0.24, tone: 180 },
  },
  drill: {
    name: 'Drill', pref: 142, swing: 0, half: true, keys: 'strings', lead: 'piano', drive: 0.55, glide: 0.6, snareAt: [8], perc: 'rim',
    kick: { decay: 0.3, f0: 175, f1: 50 }, snare: { freq: 2400, decay: 0.15, tone: 240 },
  },
  phonk: {
    name: 'Phonk', pref: 132, swing: 0, half: true, keys: 'pad', lead: 'cowbell', drive: 0.85, glide: 0.35, snareAt: [8], perc: 'rim', clapLayer: true,
    kick: { decay: 0.45, f0: 170, f1: 44 }, snare: { freq: 1800, decay: 0.2, tone: 200 },
  },
  jersey: {
    name: 'Jersey club', pref: 140, swing: 0, half: false, keys: 'piano', lead: 'pluck', drive: 0.3, glide: 0, snareAt: [4, 12], perc: 'chirp', clapLayer: true, shortBass: true,
    kick: { decay: 0.26, f0: 190, f1: 55 }, snare: { freq: 2200, decay: 0.14, tone: 220 },
  },
};

const MINOR = [0, 2, 3, 5, 7, 8, 10], MAJOR = [0, 2, 4, 5, 7, 9, 11];
export const scaleOf = key => (key.minor ? MINOR : MAJOR);
export const degNote = (key, d) => { const sc = scaleOf(key); return sc[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7); };
export function snapToScale(m, key) {
  const sc = scaleOf(key);
  let best = m, bd = 99;
  for (let o = -1; o <= 1; o++) for (const s of sc) {
    const c = Math.floor((m - key.root) / 12) * 12 + key.root + s + o * 12;
    if (Math.abs(c - m) < bd) { bd = Math.abs(c - m); best = c; }
  }
  return best;
}
// 808 root for a chord: A1..G#2
export const bassRoot = (chord, key) => 33 + ((((key.root + degNote(key, chord.deg)) % 12) - 9 + 12) % 12);

const P = s => [...s].map(c => (c === 'x' ? 1 : c === 'o' ? 0.55 : 0));
const KICKS = {
  trap: ['x.........x.....', 'x.....x...x.....', 'x......x..x...x.', 'x.x.......x..x..', 'x.....x.x.....x.'],
  boombap: ['x......x.x......', 'x.....xx..x.....', 'x.......x.x..x..', 'x......x..x.x...'],
  drill: ['x.........x.....', 'x......x..x.....', 'x.....x...x..x..', 'x..x......x.....'],
  phonk: ['x.....x...x.....', 'x..x..x...x.x...', 'x.....x.x...x...'],
  jersey: ['x...x...x..x..x.', 'x...x...x.x.x...', 'x..x..x.x...x...'],
};
const SNARES = {
  trap: ['........x.......', '........x......o'],
  boombap: ['....x.......x...', '....x.......x..o'],
  drill: ['........x.......', '........x.....o.', '......o.x.......'],
  phonk: ['........x.......'],
  jersey: ['....x.......x...'],
};
const HATS = {
  trap: ['x.x.x.x.x.x.x.x.', 'x.x.xxx.x.x.x.xx', 'xxxxxxxxxxxxxxxx'],
  boombap: ['x.x.x.x.x.x.x.x.', 'x.xox.x.x.xox.x.', 'xoxoxoxoxoxoxoxo'],
  drill: ['x..x..x...x..x..', 'x..x..x.x..x..x.', 'x..x.xx.x..x.xx.'],
  phonk: ['x.x.x.x.x.x.x.x.', 'xoxoxoxoxoxoxoxo', 'xxxxxxxxxxxxxxxx'],
  jersey: ['..x...x...x...x.', 'x.x.x.x.x.x.x.x.', 'xxx.x.xxx.x.x.x.'],
};
const PROGS = {
  trap: [[0, 5, 3, 6], [0, 0, 5, 4], [0, 3, 5, 4], [0, 6, 5, 6], [0, 5, 0, 6]],
  boombap: [[0, 3, 0, 4], [0, 5, 3, 4], [1, 4, 0, 0], [0, 3, 6, 2]],
  drill: [[0, 5, 0, 4], [0, 6, 5, 4], [0, 0, 5, 6], [0, 3, 0, 5]],
  phonk: [[0, 0, 5, 6], [0, 5, 3, 4], [0, 3, 0, 6]],
  jersey: [[0, 5, 2, 6], [0, 3, 5, 4], [5, 6, 0, 0]],
};
const HITS = {
  pad: [[[0, 16]]], strings: [[[0, 16]], [[0, 8], [8, 8]]],
  ep: [[[0, 6], [8, 6]], [[0, 4], [6, 4], [10, 6]], [[0, 10], [12, 4]]],
  piano: [[[0, 2], [3, 2], [6, 2], [10, 2], [12, 3]], [[0, 3], [6, 2], [8, 3], [14, 2]]],
};
const MEL_RHYTHM = {
  bell: [[0, 3, 6, 8, 11, 14], [0, 2, 4, 7, 10], [0, 3, 6, 10, 12]],
  piano: [[0, 3, 6, 10, 12], [0, 3, 6, 8, 11, 14], [0, 4, 6, 10]],
  cowbell: [[0, 3, 6, 8, 11, 14], [0, 2, 3, 6, 8, 10, 11, 14], [0, 3, 4, 6, 8, 11, 12, 14]],
  pluck: [[0, 3, 6, 8, 10, 12, 14], [0, 2, 6, 8, 11, 14]],
};
const LEAD_BASE = { bell: 72, piano: 60, cowbell: 72, pluck: 72 };

export function emptyPattern() {
  const z = () => new Array(64).fill(0), n = () => new Array(64).fill(null);
  return { kick: z(), snare: z(), clap: z(), hat: z(), roll: z(), ohat: z(), perc: z(), bass: n(), melody: n(), chords: [] };
}

function voiceChord(key, deg, sev) {
  const ds = sev ? [deg, deg + 2, deg + 4, deg + 6] : [deg, deg + 2, deg + 4];
  return ds.map(d => { let m = 48 + key.root + degNote(key, d); while (m < 55) m += 12; while (m > 70) m -= 12; return m; }).sort((a, b) => a - b);
}

function genDrums(song, r) {
  const id = song.style, st = STYLES[id], d = song.density, p = song.pattern;
  const kA = pick(r, KICKS[id]), kB = pick(r, KICKS[id]), kpat = [kA, kB, kA, r() < 0.5 ? kB : pick(r, KICKS[id])];
  const hats = HATS[id], hp = P(hats[Math.min(hats.length - 1, Math.floor(d * hats.length * 0.999))]);
  for (const k of ['kick', 'snare', 'clap', 'hat', 'roll', 'ohat', 'perc']) p[k] = new Array(64).fill(0);
  for (let b = 0; b < 4; b++) {
    const kp = P(kpat[b]), sp = P(b === 3 ? pick(r, SNARES[id]) : SNARES[id][0]);
    for (let s = 0; s < 16; s++) {
      const i = b * 16 + s;
      p.kick[i] = kp[s] ? +(kp[s] * (0.9 + r() * 0.1)).toFixed(2) : 0;
      p.snare[i] = sp[s];
      if (st.clapLayer && sp[s] === 1) p.clap[i] = 1;
      if (hp[s]) p.hat[i] = +(hp[s] * (s % 4 === 0 ? 1 : s % 2 === 0 ? 0.78 : 0.58) * (0.9 + r() * 0.1)).toFixed(2);
    }
    if (st.half && r() < 0.35 + d * 0.5) {
      const s = pick(r, [6, 7, 14, 15, 10, 11, 3]), i = b * 16 + s;
      p.hat[i] = p.hat[i] || 0.8; p.roll[i] = pick(r, id === 'drill' ? [3, 3, 2] : [2, 3, 4]);
    }
    if (id === 'boombap' && b % 2 === 1) { p.ohat[b * 16 + 14] = 0.7; p.hat[b * 16 + 14] = 0; }
    if (id === 'boombap' && r() < 0.5) p.perc[b * 16 + pick(r, [7, 15, 11])] = 0.6;
    if (id === 'drill' && r() < 0.6) p.perc[b * 16 + pick(r, [3, 11, 13])] = 0.7;
    if (id === 'jersey') { p.perc[b * 16 + 2] = 0.8; if (r() < 0.6) p.perc[b * 16 + 10] = 0.7; }
    if (id === 'trap' && b % 2 === 1 && r() < 0.4) p.ohat[b * 16 + 12] = 0.6;
  }
  // bar 4 turnaround
  if (st.half) { p.hat[60] = p.hat[60] || 0.8; p.roll[60] = 4; p.hat[62] = p.hat[62] || 0.8; p.roll[62] = 3; }
  else { p.kick[62] = p.kick[62] || 0.8; }
}

function genChords(song, r) {
  const id = song.style, st = STYLES[id], prog = pick(r, PROGS[id]), sev = id === 'boombap' || id === 'drill';
  const hits = pick(r, HITS[st.keys] || HITS.pad);
  song.pattern.chords = prog.map(deg => ({ deg, notes: voiceChord(song.key, deg, sev), hits }));
}

function genBass(song, r) {
  const st = STYLES[song.style], p = song.pattern, bass = new Array(64).fill(null);
  const ks = []; for (let i = 0; i < 64; i++) if (p.kick[i]) ks.push(i);
  let prev = null;
  for (let k = 0; k < ks.length; k++) {
    const i = ks[k], next = ks[k + 1] ?? 64, bar = i >> 4, root = bassRoot(p.chords[bar], song.key);
    let n = root, g = false;
    if (prev != null && (prev >> 4) === bar && r() < st.glide) { n = root + pick(r, [12, 7, 12, 3, -2]); g = true; }
    bass[i] = { n, len: Math.max(1, Math.min(next - i, st.shortBass ? 3 : 16)), g };
    prev = i;
  }
  p.bass = bass;
}

function genMelody(song, r) {
  const st = STYLES[song.style], p = song.pattern, mel = new Array(64).fill(null);
  if (st.lead) {
    const rh = pick(r, MEL_RHYTHM[st.lead]), base = LEAD_BASE[st.lead];
    let d = pick(r, [0, 2, 4]);
    const motif = rh.map(() => { d += pick(r, [-2, -1, 0, 1, 1, 2]); d = Math.max(-2, Math.min(7, d)); return d; });
    const vary = motif.map(x => x + pick(r, [-1, 0, 1]));
    for (let b = 0; b < 4; b++) {
      const m = b === 3 ? vary : motif, cd = p.chords[b].deg;
      rh.forEach((s, j) => {
        const nx = rh[j + 1] ?? 16, len = Math.max(1, Math.min(nx - s, st.lead === 'cowbell' ? 2 : 4));
        mel[b * 16 + s] = { n: base + song.key.root + degNote(song.key, m[j] + cd), len };
      });
    }
  }
  p.melody = mel;
}

// parts: any of drums, chords, bass, melody. Locked parts (beatboxed, hummed, hand-edited) are kept
// unless asked for by name with force.
export function generate(song, parts, force = []) {
  if (!song.pattern) song.pattern = emptyPattern();
  const want = new Set(parts), L = song.locks;
  const run = (part, fn) => { if (want.has(part) && (!L[part] || force.includes(part))) { L[part] = false; fn(song, rng(song.seeds[part] + part.length * 7919)); } };
  run('drums', genDrums);
  run('chords', genChords);
  run('bass', genBass);
  run('melody', genMelody);
}

export const KEYS = [];
for (const minor of [true, false]) for (let root = 0; root < 12; root++) KEYS.push({ root, minor });
