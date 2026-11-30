import { STYLES, KEYS, generate, bassRoot, degNote, snapToScale } from './audio/styles.js';
import { Player, buildEvents, computeFlow, renderSong, applyMix } from './audio/engine.js';
import { PRESETS } from './audio/vocalfx.js';
import { openMic, capture } from './audio/recorder.js';
import { spectral, onsetsFrom, findGrid, beatboxToDrums, pitchTrack, humToLane, tighten } from './audio/analysis.js';
import { wav, zip, download } from './export.js';
import * as db from './store.js';
import { analyzeLyrics } from './lyrics.js';
import { stepDur, barDur, songDur, newSeed, noteName, pcName, clamp } from './audio/util.js';

const $ = s => document.querySelector(s);
const player = new Player();
const bufs = new Map(), peaksCache = new Map(), tightCache = new Map();
const TAKE_COLORS = ['#e0603c', '#4e9cc2', '#8fb85a', '#b07fc4', '#d9a93a', '#58b59c'];
const ROLE = { lead: 'Lead', double: 'Double', adlib: 'Ad-lib' };
let song, flow, events, page = 0, rec = null, cells = [], lastNow = -1, tlGeom = null;

// ---------- song ----------
function newSong(style = 'trap') {
  const st = STYLES[style], roots = [9, 1, 4, 6, 11, 2, 7];
  const s = {
    v: 1, name: 'Untitled', style, bpm: st.pref, key: { root: roots[Math.floor(Math.random() * roots.length)], minor: true },
    seeds: { drums: newSeed(), bass: newSeed(), chords: newSeed(), melody: newSeed() }, locks: {},
    swing: st.swing, lock: 0.6, bright: 0.65, density: 0.5, drive: st.drive, arrange: true, intro: 1, bars: 16, loop: true,
    latencyMs: 0, mix: { beat: 0.85, vox: 1, fx: 0.35 }, takes: [], lyrics: '', pattern: null,
  };
  generate(s, ['drums', 'chords', 'bass', 'melody']);
  return s;
}
function fitBars() {
  const bd = barDur(song);
  let end = 0;
  for (const t of song.takes) end = Math.max(end, t.offset + t.len / t.sr);
  let bars = song.takes.length ? Math.ceil(end / bd - 0.05) + 1 : 16;
  song.bars = Math.min(256, Math.max(8, Math.ceil(bars / 4) * 4));
}
function getData(t) {
  const raw = bufs.get(t.id);
  if (!raw) return null;
  if (!t.tighten) return { data: raw, sr: t.sr };
  const key = `${t.tighten}|${t.offset.toFixed(4)}|${song.bpm}|${flow && flow.triplet}`;
  let c = tightCache.get(t.id);
  if (!c || c.key !== key) { c = { key, data: tighten(raw, t.sr, t.onsets, t.offset, song, t.tighten, flow && flow.triplet) }; tightCache.set(t.id, c); }
  return { data: c.data, sr: t.sr };
}
function rebuild() {
  flow = computeFlow(song);
  events = buildEvents(song, { flow });
  if (player.playing && !rec) player.setEvents(events, songDur(song));
}
function changed(...parts) {
  const all = !parts.length;
  fitBars(); rebuild();
  renderHeader();
  if (all || parts.includes('grid')) renderGrid();
  if (all || parts.includes('takes')) renderTakes();
  renderTimeline();
  save();
}
let saveT;
function save() { clearTimeout(saveT); saveT = setTimeout(() => db.put('kv', 'song', JSON.stringify(song)), 400); }

// ---------- transport ----------
function setPlaying(v) { document.body.classList.toggle('playing', v); }
function play(from = player.cursor) {
  if (from >= songDur(song) || from < 0) from = 0;
  player.start(events, from, { song, dur: songDur(song), loop: song.loop, getData, onEnd: () => setPlaying(false) });
  setPlaying(true);
}
function stop() { player.stop(); setPlaying(false); }
function restartIfPlaying() { if (player.playing && !rec) play(Math.max(0, player.pos)); }
function seek(p) {
  p = clamp(p, 0, Math.max(0, songDur(song) - 0.01));
  if (player.playing && !rec) play(p); else player.cursor = p;
}

// ---------- recording ----------
async function startRec(kind, extra = {}) {
  if (rec) return;
  player.ensure();
  let mic;
  try { mic = await openMic(player.ctx); }
  catch (e) { toast(e && e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it in the address bar to record.' : 'No microphone found.'); return; }
  const bd = barDur(song);
  rec = { kind, mic, ...extra };
  if (kind === 'rap' || kind === 'beatbox') stop();
  else {
    const from = extra.from ?? clamp(Math.floor(Math.max(0, player.pos) / bd) * bd, 0, Math.max(0, songDur(song) - bd));
    rec.from = from;
    const ev = buildEvents(song, { flow, bars: song.bars + 64, clicks: from - bd, exclude: extra.exclude });
    player.start(ev, from - bd, { song, dur: Infinity, loop: false, getData });
    setPlaying(true);
    if (extra.autoStop) rec.timer = setTimeout(stopRec, (bd * (1 + extra.autoStop) + 0.3) * 1000);
  }
  rec.cap = capture(player.ctx, mic);
  rec.started = performance.now();
  document.body.classList.add('recording');
  $('#rectext').textContent = {
    rap: 'Rap your verse. No beat yet: Bars is listening for your tempo.',
    beatbox: 'Beatbox a groove: kicks, snares, hats. One to four bars is plenty.',
    over: 'Recording over the beat. Four clicks, then go.',
    hum: extra.which === 'bass' ? 'Hum the 808 line for 4 bars after the clicks.' : 'Hum the lead for 4 bars after the clicks.',
  }[kind];
  $('#recbar').hidden = false;
}

async function stopRec() {
  const r = rec;
  if (!r) return;
  rec = null; clearTimeout(r.timer);
  document.body.classList.remove('recording'); $('#recbar').hidden = true;
  const songT0 = player.t0, res = await r.cap.stop();
  r.mic.close();
  player.stop(); setPlaying(false); player.cursor = r.from ?? 0;
  if (res.data.length < res.sr * 0.5) { toast('That was too short. Try again.'); return; }
  const lat = player.latency + r.mic.inLatency + song.latencyMs / 1000, offset = res.t0 - songT0 - lat;
  busy({ rap: 'Finding your tempo…', beatbox: 'Turning hits into drums…', hum: 'Reading your notes…', over: 'Placing your take…' }[r.kind]);
  await frame();
  try {
    if (r.kind === 'rap') doRapFirst(res);
    else if (r.kind === 'beatbox') doBeatbox(res);
    else if (r.kind === 'hum') doHum(res, offset, r);
    else doOver(res, offset, r);
  } catch (e) { console.error(e); toast('Something went wrong reading that take.'); }
  busy(false);
}

function addTake(data, sr, offset, extra = {}) {
  const id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const ons = extra.onsets || onsetsFrom(spectral(data, sr));
  const t = {
    id, name: `Take ${song.takes.length + 1}`, role: extra.role || 'lead', preset: 'studio', vol: 1, pan: 0, mute: false, solo: false,
    offset, sr, len: data.length, tighten: 0, onsets: ons.map(o => ({ t: o.t, s: o.s })),
  };
  song.takes.push(t); bufs.set(id, data); db.put('audio', id, data);
  return t;
}
function doOver(res, offset, r) {
  const cut = Math.max(0, Math.floor((r.from - 0.15 - offset) * res.sr));
  addTake(res.data.slice(cut), res.sr, offset + cut / res.sr);
  changed();
  toast(`Take ${song.takes.length} added. Press play to hear it.`);
}
function doRapFirst(res) {
  const ons = onsetsFrom(spectral(res.data, res.sr)), dur = res.data.length / res.sr;
  if (ons.length < 8) { toast('Bars needs a few more words to find a tempo. Try at least two bars.'); return; }
  const st = STYLES[song.style], gr = findGrid(ons, dur, { pref: st.pref, snareAt: st.snareAt });
  song.bpm = gr.bpm; song.intro = 1;
  const perBeat = ons.length / ((dur * song.bpm) / 60);
  song.density = perBeat > 3 ? 0.85 : perBeat < 1.6 ? 0.3 : 0.55;
  addTake(res.data, res.sr, song.intro * barDur(song) - gr.d0, { onsets: ons });
  song.seeds.drums = newSeed();
  generate(song, ['drums', 'bass']);
  changed();
  toast(`Locked at ${Math.round(song.bpm)} BPM${flow.triplet ? ', triplet flow' : ''}. The beat now follows your words.`);
  play(0);
}
function doBeatbox(res) {
  const fixed = song.takes.length ? song.bpm : null, bb = beatboxToDrums(res.data, res.sr, song.style, fixed);
  if (!bb) { toast("Couldn't hear enough hits. Get closer to the mic and go a bit louder."); return; }
  if (!fixed) song.bpm = bb.bpm;
  const P = song.pattern, z = () => new Array(64).fill(0);
  P.kick = bb.kick; P.snare = bb.snare; P.hat = bb.hat; P.roll = z(); P.ohat = z();
  P.clap = STYLES[song.style].clapLayer ? bb.snare.map(v => (v >= 0.75 ? 1 : 0)) : z();
  song.locks.drums = true;
  generate(song, ['bass']);
  changed();
  toast(`Heard ${bb.hits} hits at ${Math.round(song.bpm)} BPM. Those are your drums now.`);
  play(song.arrange ? song.intro * barDur(song) : 0);
}
function doHum(res, offset, r) {
  const lane = humToLane(pitchTrack(res.data, res.sr), offset, song, r.from, r.which);
  if (!lane) { toast('No clear notes heard. Hum steady and a little louder.'); return; }
  song.pattern[r.which] = lane; song.locks[r.which] = true;
  changed();
  toast(r.which === 'bass' ? 'Your 808 line is in.' : 'Your lead is in.');
  play(r.from);
}
function hum(which) {
  startRec('hum', { which, from: song.arrange ? song.intro * barDur(song) : 0, exclude: [which === 'bass' ? 'sub' : 'lead'], autoStop: 4 });
}

function relock(t) {
  const st = STYLES[song.style], gr = findGrid(t.onsets, t.len / t.sr, { pref: st.pref, snareAt: st.snareAt });
  if (!t.onsets.length) return toast('That take has no clear syllables to lock to.');
  const old = t.offset;
  song.bpm = gr.bpm;
  const d = song.intro * barDur(song) - gr.d0 - old;
  for (const x of song.takes) x.offset += d;
  changed(); restartIfPlaying();
  toast(`Re-locked at ${Math.round(song.bpm)} BPM.`);
}
function gridTool(k, shift) {
  if (k === 'half' || k === 'double') {
    const nb = Math.round((k === 'half' ? song.bpm / 2 : song.bpm * 2) * 10) / 10;
    if (nb < 55 || nb > 220) return toast('That tempo is out of range.');
    const ob = barDur(song); song.bpm = nb;
    const d = song.intro * (barDur(song) - ob);
    song.takes.forEach(t => (t.offset += d));
  } else {
    if (!song.takes.length) return;
    const d = (shift ? 4 : 1) * stepDur(song) * (k === 'left' ? -1 : 1);
    song.takes.forEach(t => (t.offset += d));
  }
  changed(); restartIfPlaying();
}

// ---------- beat editing ----------
function setStyle(id) {
  if (id === song.style) return;
  const st = STYLES[id];
  song.style = id; song.swing = st.swing; song.drive = st.drive; song.locks = {};
  if (!song.takes.length) song.bpm = st.pref;
  else if (Math.abs(Math.log2(song.bpm / st.pref)) > 0.5) toast('The tempo stays locked to your vocals. Try ×½ or ×2 for this style.');
  generate(song, ['drums', 'chords', 'bass', 'melody']);
  changed();
}
function setKey(i) {
  const nk = { ...KEYS[i] };
  let d = (((nk.root - song.key.root) % 12) + 12) % 12; if (d > 6) d -= 12;
  for (const lane of ['bass', 'melody']) if (song.locks[lane]) song.pattern[lane] = song.pattern[lane].map(n => (n ? { ...n, n: snapToScale(n.n + d, nk) } : n));
  song.key = nk;
  generate(song, ['chords', 'bass', 'melody']);
  changed();
}
function reroll(part) {
  const deps = { drums: ['drums', 'bass'], chords: ['chords', 'bass', 'melody'], bass: ['bass'], melody: ['melody'] };
  if (part === 'all') {
    for (const k in song.seeds) song.seeds[k] = newSeed();
    song.locks = {};
    generate(song, ['drums', 'chords', 'bass', 'melody']);
  } else {
    song.seeds[part] = newSeed();
    generate(song, deps[part], [part]);
  }
  changed();
  if (!player.playing && !rec) play();
}
function previewEvent(k, i) {
  const st = STYLES[song.style], P = song.pattern, s = song;
  const m = {
    kick: { k: 'kick', cat: 'drums', ...st.kick }, snare: { k: 'snare', cat: 'drums', ...st.snare }, clap: { k: 'clap', cat: 'drums' },
    hat: { k: 'hat', cat: 'drums' }, ohat: { k: 'hat', cat: 'drums', open: true }, perc: { k: st.perc, cat: 'drums' },
    bass: P.bass[i] && { k: 'sub', cat: 'bass', note: P.bass[i].n, dur: 0.45, drive: s.drive },
    melody: P.melody[i] && { k: 'lead', cat: 'music', note: P.melody[i].n, dur: 0.3, voice: st.lead || 'piano' },
  }[k];
  if (m) player.preview({ v: 0.9, ...m, song: s });
}
function editCell(k, i, e) {
  const P = song.pattern, st = STYLES[song.style], chord = P.chords[i >> 4];
  if (k === 'bass') {
    const cur = P.bass[i];
    if (cur && e.shiftKey) cur.g = !cur.g;
    else if (cur) P.bass[i] = null;
    else {
      let nx = i + 1; while (nx < 64 && !P.bass[nx]) nx++;
      P.bass[i] = { n: bassRoot(chord, song.key) + (e.shiftKey ? 12 : 0), len: Math.min(nx - i, st.shortBass ? 3 : 8), g: !!e.shiftKey };
    }
    song.locks.bass = true;
  } else if (k === 'melody') {
    if (P.melody[i]) P.melody[i] = null;
    else P.melody[i] = { n: (st.lead === 'piano' || !st.lead ? 60 : 72) + song.key.root + degNote(song.key, chord.deg + 2), len: 2 };
    song.locks.melody = true;
  } else if (k === 'hat' && e.altKey) {
    if (!P.hat[i]) P.hat[i] = 0.8;
    const seq = [0, 2, 3, 4]; P.roll[i] = seq[(seq.indexOf(P.roll[i] || 0) + 1) % 4];
    song.locks.drums = true;
  } else {
    P[k][i] = P[k][i] ? 0 : e.shiftKey ? 0.55 : 1;
    if (k === 'hat' && !P.hat[i]) P.roll[i] = 0;
    song.locks.drums = true;
  }
  changed('grid');
  if (!player.playing) previewEvent(k, i);
}

// ---------- rendering ----------
const ROWS = [['kick', 'Kick', 'drums'], ['snare', 'Snare', 'drums'], ['clap', 'Clap', 'drums'], ['hat', 'Hat', 'drums'], ['ohat', 'Open hat', 'drums'], ['perc', 'Perc', 'drums'], ['bass', '808', 'bass'], ['melody', 'Lead', 'melody']];
function renderGrid() {
  const P = song.pattern, off = page * 32;
  let h = '';
  for (const [k, label, lk] of ROWS) {
    h += `<div class="gl">${label}${song.locks[lk] ? '<i title="Yours: kept when other parts change">●</i>' : ''}</div>`;
    let hold = -1;
    if (k === 'bass' || k === 'melody') for (let i = 0; i < off; i++) { const n = P[k][i]; if (n) hold = i + n.len - 1; }
    for (let s = 0; s < 32; s++) {
      const i = off + s;
      let cls = 'c', title = '', txt = '';
      if (k === 'bass' || k === 'melody') {
        const n = P[k][i];
        if (n) { cls += ' on' + (n.g ? ' glide' : ''); hold = i + n.len - 1; title = noteName(n.n) + (n.g ? ', slide' : ''); }
        else if (i <= hold) cls += ' hold';
      } else {
        const v = P[k][i];
        if (v) cls += ' on' + (v < 0.7 ? ' ghost' : '');
        if (k === 'hat' && v && P.roll[i] > 1) { txt = P.roll[i]; title = `Roll ×${P.roll[i]}`; }
      }
      if (s % 4 === 0 && s) cls += ' beat4';
      h += `<button class="${cls}" data-r="${k}" data-i="${i}"${title ? ` title="${title}"` : ''}>${txt}</button>`;
    }
  }
  const el = $('#grid');
  el.innerHTML = h;
  cells = [];
  el.querySelectorAll('.c').forEach(c => { const i = +c.dataset.i; (cells[i] ||= []).push(c); });
  lastNow = -1;
}
function fmtPct(v) { return Math.round(v * 100) + '%'; }
function renderHeader() {
  $('#name').value = song.name;
  const bpm = $('#bpm');
  if (document.activeElement !== bpm) bpm.value = Math.round(song.bpm * 10) / 10;
  bpm.disabled = song.takes.length > 0;
  bpm.title = song.takes.length ? 'Locked to your vocals. Use ×½ / ×2 or Re-lock.' : 'Tempo';
  $('#loop').setAttribute('aria-pressed', song.loop);
  $('#styles').innerHTML = Object.entries(STYLES).map(([id, s]) => `<button data-style="${id}" aria-pressed="${song.style === id}">${s.name}</button>`).join('');
  $('#key').value = String(KEYS.findIndex(k => k.root === song.key.root && k.minor === song.key.minor));
  $('#arrange').checked = song.arrange;
  document.querySelectorAll('[data-k]').forEach(inp => {
    const k = inp.dataset.k; inp.value = song[k];
    inp.nextElementSibling.textContent = k === 'swing' ? fmtPct(song[k] / 0.33) : fmtPct(song[k]);
  });
  document.querySelectorAll('[data-m]').forEach(inp => { inp.value = song.mix[inp.dataset.m]; inp.nextElementSibling.textContent = fmtPct(song.mix[inp.dataset.m]); });
  $('#latency').value = song.latencyMs; $('#latency').nextElementSibling.textContent = song.latencyMs + ' ms';
  const st = STYLES[song.style];
  $('#flowinfo').textContent = `${st.name} · ${Math.round(song.bpm)} BPM · ${song.bars} bars` + (flow && flow.any ? ` · ${flow.triplet ? 'triplet' : 'straight'} flow` : '');
  $('#start').hidden = song.takes.length > 0;
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function renderTakes() {
  $('#takes').innerHTML = song.takes.map((t, i) => `<div class="take" data-id="${t.id}">
    <span class="chip" style="background:${TAKE_COLORS[i % TAKE_COLORS.length]}"></span>
    <input class="tname" value="${esc(t.name)}" aria-label="Take name">
    <select class="role" aria-label="Role">${Object.entries(ROLE).map(([v, l]) => `<option value="${v}"${t.role === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
    <select class="preset" aria-label="Vocal sound">${Object.entries(PRESETS).map(([v, p]) => `<option value="${v}"${t.preset === v ? ' selected' : ''}>${p.name}</option>`).join('')}</select>
    <label>Vol <input type="range" class="vol" min="0" max="1.6" step="0.01" value="${t.vol}"></label>
    <label>Pan <input type="range" class="pan" min="-1" max="1" step="0.01" value="${t.pan}"></label>
    <label title="Nudge each syllable toward the grid">Tighten <input type="range" class="tight" min="0" max="1" step="0.05" value="${t.tighten}"></label>
    <button class="btn m" aria-pressed="${t.mute}" title="Mute">M</button>
    <button class="btn s" aria-pressed="${t.solo}" title="Solo">S</button>
    ${t.role === 'lead' ? '<button class="btn relock" title="Find the tempo again from this take">Re-lock</button>' : ''}
    <button class="btn del">Delete</button>
  </div>`).join('');
}
function peaks(t) {
  let p = peaksCache.get(t.id);
  if (p) return p;
  const d = bufs.get(t.id);
  if (!d) return new Float32Array(0);
  const hop = Math.round(t.sr / 100), n = Math.ceil(d.length / hop);
  p = new Float32Array(n);
  let mx = 0;
  for (let i = 0; i < n; i++) { let m = 0; for (let k = i * hop, e = Math.min(d.length, k + hop); k < e; k++) { const a = Math.abs(d[k]); if (a > m) m = a; } p[i] = m; if (m > mx) mx = m; }
  if (mx) for (let i = 0; i < n; i++) p[i] = Math.min(1, p[i] / (mx * 0.9));
  peaksCache.set(t.id, p);
  return p;
}
const TL = { ruler: 20, beat: 30, lane: 46 };
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function renderTimeline() {
  const wrap = $('#tlwrap'), cv = $('#tl'), cp = $('#tlp'), dpr = window.devicePixelRatio || 1;
  const bars = song.bars, W0 = wrap.clientWidth || 600, ppb = Math.max(34, W0 / bars), W = Math.max(W0, Math.ceil(ppb * bars));
  const H = TL.ruler + TL.beat + Math.max(1, song.takes.length) * TL.lane + 4;
  for (const c of [cv, cp]) { c.width = W * dpr; c.height = H * dpr; c.style.width = W + 'px'; c.style.height = H + 'px'; }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pps = ppb / barDur(song), ink = cssVar('--lcdink') || '#cfdcbf', accent = cssVar('--accent') || '#d4421c', mono = cssVar('--mono');
  tlGeom = { pps, W, H, accent };
  g.clearRect(0, 0, W, H);
  g.font = `10px ${mono}`; g.textBaseline = 'middle';
  const every = ppb < 24 ? 4 : ppb < 40 ? 2 : 1;
  for (let b = 0; b <= bars; b++) {
    const x = Math.round(b * ppb) + 0.5;
    g.fillStyle = `rgba(207,220,191,${b % 4 === 0 ? 0.28 : 0.1})`; g.fillRect(x, TL.ruler, 1, H - TL.ruler);
    if (b < bars && b % every === 0) { g.fillStyle = ink; g.globalAlpha = 0.75; g.fillText(String(b + 1), x + 4, TL.ruler / 2 + 1); g.globalAlpha = 1; }
  }
  const intro = song.arrange ? song.intro : 0;
  for (let b = 0; b < bars; b++) {
    const isIntro = b < intro, last = song.arrange && b === bars - 1 && bars > intro + 2, fill = song.arrange && !isIntro && !last && (b - intro) % 8 === 7;
    g.fillStyle = isIntro || last ? 'rgba(207,220,191,.06)' : fill ? 'rgba(224,96,60,.28)' : 'rgba(207,220,191,.13)';
    g.fillRect(b * ppb + 1, TL.ruler + 3, ppb - 2, TL.beat - 6);
  }
  for (const e of events) {
    if (e.k === 'kick') { g.fillStyle = ink; g.fillRect(e.t * pps, TL.ruler + 6, 1.5, TL.beat - 12); }
    else if (e.k === 'snare' && e.v > 0.6) { g.fillStyle = accent; g.fillRect(e.t * pps, TL.ruler + 9, 1.5, TL.beat - 18); }
  }
  song.takes.forEach((t, i) => {
    const y = TL.ruler + TL.beat + i * TL.lane, mid = y + TL.lane / 2, pk = peaks(t), x0 = t.offset * pps, len = t.len / t.sr;
    g.fillStyle = 'rgba(207,220,191,.04)'; g.fillRect(0, y + 2, W, TL.lane - 4);
    g.globalAlpha = t.mute ? 0.3 : 1;
    g.fillStyle = TAKE_COLORS[i % TAKE_COLORS.length];
    const pxA = Math.max(0, Math.floor(x0)), pxB = Math.min(W, Math.ceil(x0 + len * pps));
    for (let px = pxA; px < pxB; px++) {
      const a = Math.floor(((px - x0) / pps) * 100), b = Math.max(a + 1, Math.floor(((px + 1 - x0) / pps) * 100));
      let m = 0; for (let k = Math.max(0, a); k < b && k < pk.length; k++) if (pk[k] > m) m = pk[k];
      const h = Math.max(1, m * (TL.lane - 12)); g.fillRect(px, mid - h / 2, 1, h);
    }
    g.fillStyle = ink;
    for (const o of t.onsets) { const x = x0 + o.t * pps; if (x >= 0 && x <= W) g.fillRect(x, y + 3, 1, 2 + o.s * 5); }
    g.globalAlpha = 1;
    g.fillText(t.name + (t.role !== 'lead' ? ` · ${ROLE[t.role]}` : ''), Math.max(4, x0 + 4), y + 11);
  });
  if (!song.takes.length) { g.fillStyle = ink; g.globalAlpha = 0.45; g.fillText('Your takes show up here, lined up with the beat.', 8, TL.ruler + TL.beat + TL.lane / 2); g.globalAlpha = 1; }
}
function renderGutter() {
  const info = analyzeLyrics(song.lyrics || '');
  $('#gut').innerHTML = info.map((l, i) => `<div><span class="n">${i + 1}</span><span class="sy">${l.syl || ''}</span>${l.color ? `<i style="background:${l.color}"></i>` : ''}</div>`).join('') + '<div></div>'.repeat(40);
  $('#gut').scrollTop = $('#lyrics').scrollTop;
}
function renderAll() { fitBars(); rebuild(); renderHeader(); renderGrid(); renderTakes(); renderTimeline(); renderGutter(); $('#lyrics').value = song.lyrics || ''; }

// ---------- frame loop ----------
function fmtPos(p) {
  if (p < 0) return 'in ' + Math.ceil(-p / (60 / song.bpm));
  const bd = barDur(song);
  return `${Math.floor(p / bd) + 1}.${Math.floor((p % bd) / (bd / 4)) + 1}`;
}
const meterBuf = new Float32Array(1024);
function tick() {
  const p = player.pos;
  $('#pos').textContent = fmtPos(p);
  if (tlGeom) {
    const cp = $('#tlp'), g = cp.getContext('2d'), dpr = window.devicePixelRatio || 1, x = Math.max(0, p) * tlGeom.pps;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, tlGeom.W, tlGeom.H);
    g.fillStyle = tlGeom.accent; g.fillRect(x - 1, 0, 2, tlGeom.H);
    const wrap = $('#tlwrap');
    if (player.playing && (x < wrap.scrollLeft || x > wrap.scrollLeft + wrap.clientWidth - 30)) wrap.scrollLeft = Math.max(0, x - 40);
  }
  const step = player.playing && p >= 0 ? Math.floor(p / stepDur(song)) % 64 : -1;
  if (step !== lastNow) { (cells[lastNow] || []).forEach(c => c.classList.remove('now')); (cells[step] || []).forEach(c => c.classList.add('now')); lastNow = step; }
  const m = $('#meter'), mg = m.getContext('2d');
  let pk = 0;
  if (player.an) { player.an.getFloatTimeDomainData(meterBuf); for (let i = 0; i < meterBuf.length; i++) pk = Math.max(pk, Math.abs(meterBuf[i])); }
  mg.clearRect(0, 0, 60, 10); mg.fillStyle = pk > 0.95 ? tlGeom?.accent || '#d4421c' : cssInk; mg.fillRect(0, 0, Math.min(60, pk * 60), 10);
  if (rec && rec.cap) {
    const s = Math.floor((performance.now() - rec.started) / 1000);
    $('#rectime').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const c = $('#reclvl'), cg = c.getContext('2d'), l = rec.cap.level();
    cg.clearRect(0, 0, 120, 8); cg.fillStyle = l > 0.9 ? '#d4421c' : '#1c1a17'; cg.fillRect(0, 0, Math.min(120, l * 120), 8);
  }
  requestAnimationFrame(tick);
}
let cssInk = '#1c1a17';

// ---------- ui helpers ----------
let toastT;
function toast(m) { const el = $('#toast'); el.textContent = m; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (el.hidden = true), 4200); }
function busy(m) { $('#busy').hidden = !m; if (m) $('#busytext').textContent = m; }
const frame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

async function doExport(kind) {
  $('#exportmenu').hidden = true;
  const base = (song.name || 'Bars').replace(/[^\w\- ]+/g, '').trim() || 'Bars';
  if (kind === 'lyrics') return download(new Blob([song.lyrics || ''], { type: 'text/plain' }), `${base} lyrics.txt`);
  const W = b => new Blob([wav(b)], { type: 'audio/wav' });
  busy('Rendering…'); await frame();
  try {
    if (kind === 'mix') download(W(await renderSong(song, getData)), `${base}.wav`);
    else if (kind === 'beat') download(W(await renderSong(song, getData, { cats: ['drums', 'bass', 'music'] })), `${base} (beat).wav`);
    else {
      const parts = [['drums', { cats: ['drums'] }], ['808', { cats: ['bass'] }], ['music', { cats: ['music'] }]];
      if (song.takes.some(t => t.role !== 'adlib')) parts.push(['vocals', { cats: ['vox'], roles: ['lead', 'double'] }]);
      if (song.takes.some(t => t.role === 'adlib')) parts.push(['adlibs', { cats: ['vox'], roles: ['adlib'] }]);
      const files = [];
      for (const [n, o] of parts) { busy(`Rendering ${n}…`); await frame(); files.push({ name: `${base} - ${n}.wav`, data: wav(await renderSong(song, getData, o)) }); }
      download(zip(files), `${base} stems.zip`);
    }
  } catch (e) { console.error(e); toast('Export failed: ' + e.message); }
  busy(false);
}

// ---------- wiring ----------
function wire() {
  $('#play').onclick = () => (rec ? stopRec() : player.playing ? stop() : play());
  $('#home').onclick = () => { seek(0); $('#tlwrap').scrollLeft = 0; };
  $('#rec').onclick = () => (rec ? stopRec() : startRec('over'));
  $('#recstop').onclick = stopRec;
  $('#loop').onclick = () => { song.loop = !song.loop; changed('header'); restartIfPlaying(); };
  $('#name').oninput = e => { song.name = e.target.value; save(); };
  $('#bpm').onchange = e => { const v = clamp(+e.target.value || song.bpm, 60, 200); song.bpm = Math.round(v * 10) / 10; changed(); restartIfPlaying(); };
  $('#newsong').onclick = async () => {
    if (!confirm('Start a new song? This one, including its takes, will be cleared.')) return;
    stop(); await db.clear('audio'); bufs.clear(); peaksCache.clear(); tightCache.clear();
    song = newSong(song.style); player.cursor = 0; renderAll(); save();
  };
  $('#export').onclick = e => { e.stopPropagation(); $('#exportmenu').hidden = !$('#exportmenu').hidden; };
  $('#exportmenu').onclick = e => { const b = e.target.closest('[data-x]'); if (b) doExport(b.dataset.x); };
  document.addEventListener('click', e => { if (!e.target.closest('.menuwrap')) $('#exportmenu').hidden = true; });

  $('#start').onclick = e => {
    const c = e.target.closest('[data-start]'); if (!c) return;
    const k = c.dataset.start;
    if (k === 'rap') startRec('rap'); else if (k === 'beatbox') startRec('beatbox'); else play(0);
  };
  document.querySelector('.song .tools').onclick = e => { const b = e.target.closest('[data-g]'); if (b) gridTool(b.dataset.g, e.shiftKey); };

  $('#styles').onclick = e => { const b = e.target.closest('[data-style]'); if (b) setStyle(b.dataset.style); };
  $('#key').innerHTML = KEYS.map((k, i) => `<option value="${i}">${pcName(k.root)} ${k.minor ? 'minor' : 'major'}</option>`).join('');
  $('#key').onchange = e => setKey(+e.target.value);
  $('#pages').onclick = e => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    page = +b.dataset.p;
    $('#pages').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
    renderGrid();
  };
  $('#grid').addEventListener('click', e => { const c = e.target.closest('.c'); if (c) editCell(c.dataset.r, +c.dataset.i, e); });
  $('#grid').addEventListener('contextmenu', e => { const c = e.target.closest('.c'); if (c && c.dataset.r === 'hat') { e.preventDefault(); editCell('hat', +c.dataset.i, { altKey: true }); } });

  document.querySelectorAll('[data-k]').forEach(inp => {
    const k = inp.dataset.k;
    inp.addEventListener('input', () => {
      song[k] = +inp.value;
      if (k === 'density') { inp.nextElementSibling.textContent = fmtPct(song[k]); return; }
      if (k === 'bright' && player.g) applyMix(player.g, song);
      changed('header');
    });
    if (k === 'density') inp.addEventListener('change', () => {
      if (song.locks.drums) return toast('The drums are yours (beatboxed or edited). Press New › Drums to apply.');
      generate(song, ['drums', 'bass']); changed();
    });
  });
  document.querySelectorAll('[data-m]').forEach(inp => inp.addEventListener('input', () => {
    song.mix[inp.dataset.m] = +inp.value;
    if (player.g) applyMix(player.g, song);
    inp.nextElementSibling.textContent = fmtPct(+inp.value); save();
  }));
  $('#latency').oninput = e => { song.latencyMs = +e.target.value; e.target.nextElementSibling.textContent = song.latencyMs + ' ms'; save(); };
  $('#arrange').onchange = e => { song.arrange = e.target.checked; changed(); };
  document.querySelector('.beat .actions').onclick = e => {
    const r = e.target.closest('[data-roll]'), v = e.target.closest('[data-voice]');
    if (r) reroll(r.dataset.roll);
    if (v) { if (rec) return; v.dataset.voice === 'beatbox' ? startRec('beatbox') : hum(v.dataset.voice); }
  };

  const takes = $('#takes'), tk = e => song.takes.find(t => t.id === e.target.closest('.take')?.dataset.id);
  takes.addEventListener('input', e => {
    const t = tk(e); if (!t) return;
    if (e.target.matches('.tname')) { t.name = e.target.value; renderTimeline(); save(); }
    else if (e.target.matches('.vol')) { t.vol = +e.target.value; save(); }
    else if (e.target.matches('.pan')) { t.pan = +e.target.value; save(); }
  });
  takes.addEventListener('change', e => {
    const t = tk(e); if (!t) return;
    if (e.target.matches('.role')) {
      t.role = e.target.value;
      if (t.role === 'adlib') { t.preset = 'ghost'; t.vol = Math.min(t.vol, 0.7); t.pan = song.takes.filter(x => x.role === 'adlib').length % 2 ? 0.45 : -0.45; }
      if (t.role === 'double') { t.preset = 'hard'; t.vol = Math.min(t.vol, 0.6); }
      changed('takes');
    } else if (e.target.matches('.preset')) { t.preset = e.target.value; save(); }
    else if (e.target.matches('.tight')) { t.tighten = +e.target.value; save(); }
    else if (!e.target.matches('.vol, .pan')) return;
    restartIfPlaying();
  });
  takes.addEventListener('click', e => {
    const t = tk(e); if (!t) return;
    if (e.target.matches('.m')) { t.mute = !t.mute; changed('takes'); restartIfPlaying(); }
    else if (e.target.matches('.s')) { t.solo = !t.solo; changed('takes'); restartIfPlaying(); }
    else if (e.target.matches('.relock')) relock(t);
    else if (e.target.matches('.del')) {
      if (!confirm(`Delete ${t.name}? This can't be undone.`)) return;
      song.takes = song.takes.filter(x => x !== t); bufs.delete(t.id); peaksCache.delete(t.id); tightCache.delete(t.id); db.del('audio', t.id);
      changed(); restartIfPlaying();
    }
  });

  const cp = $('#tlp');
  let drag = null;
  const local = e => { const r = cp.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cp.addEventListener('pointerdown', e => {
    if (!tlGeom) return;
    const [x, y] = local(e), lane = Math.floor((y - TL.ruler - TL.beat) / TL.lane), t = y > TL.ruler + TL.beat ? song.takes[lane] : null;
    if (t) {
      const x0 = t.offset * tlGeom.pps, x1 = x0 + (t.len / t.sr) * tlGeom.pps;
      if (x >= x0 && x <= x1) { drag = { t, x, off: t.offset, moved: false }; cp.setPointerCapture(e.pointerId); return; }
    }
    seek(x / tlGeom.pps);
  });
  cp.addEventListener('pointermove', e => {
    if (!drag) return;
    const [x] = local(e), dx = x - drag.x;
    if (Math.abs(dx) > 3) drag.moved = true;
    if (!drag.moved) return;
    let d = dx / tlGeom.pps;
    if (!e.altKey) d = Math.round(d / stepDur(song)) * stepDur(song);
    drag.t.offset = drag.off + d;
    renderTimeline();
  });
  cp.addEventListener('pointerup', e => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.moved) { changed(); restartIfPlaying(); } else seek(local(e)[0] / tlGeom.pps);
  });

  const ly = $('#lyrics');
  ly.addEventListener('input', () => { song.lyrics = ly.value; renderGutter(); save(); });
  ly.addEventListener('scroll', () => { $('#gut').scrollTop = ly.scrollTop; });

  addEventListener('keydown', e => {
    if (e.target.matches('input, textarea, select') || e.metaKey || e.ctrlKey) return;
    if (e.code === 'Space') { e.preventDefault(); rec ? stopRec() : player.playing ? stop() : play(); }
    else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); rec ? stopRec() : startRec('over'); }
  });
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(renderTimeline, 120); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { cssInk = cssVar('--ink'); renderTimeline(); });
}

async function load() {
  let s = null;
  try { const j = await db.get('kv', 'song'); if (j) s = JSON.parse(j); } catch {}
  if (s && s.v === 1 && s.pattern && STYLES[s.style]) {
    song = Object.assign(newSong(s.style), s);
    for (const t of song.takes) { const d = await db.get('audio', t.id); if (d) bufs.set(t.id, d); }
    song.takes = song.takes.filter(t => bufs.has(t.id));
  } else song = newSong();
}

(async () => {
  await load();
  cssInk = cssVar('--ink') || cssInk;
  wire();
  renderAll();
  requestAnimationFrame(tick);
})();
