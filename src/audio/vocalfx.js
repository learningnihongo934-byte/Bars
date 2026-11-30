import { curve } from './synth.js';

export const PRESETS = {
  studio: { name: 'Studio', hp: 90, lowF: 260, low: -2, pres: 4, air: 3, th: -20, ratio: 4, drive: 0.06, rev: 0.12, dly: 0.05, wide: 0 },
  clean: { name: 'Clean', hp: 80, lowF: 260, low: 0, pres: 1.5, air: 1.5, th: -16, ratio: 2.5, drive: 0, rev: 0.05, dly: 0, wide: 0 },
  hard: { name: 'Hard', hp: 110, lowF: 300, low: -3, pres: 6, air: 4, th: -26, ratio: 7, drive: 0.3, rev: 0.08, dly: 0.12, wide: 1 },
  phone: { name: 'Phone', hp: 500, lp: 3200, lowF: 300, low: 0, pres: 6, air: 0, th: -22, ratio: 5, drive: 0.55, rev: 0.05, dly: 0.08, wide: 0 },
  ghost: { name: 'Ghost', hp: 220, lp: 7000, lowF: 300, low: -4, pres: 2, air: 2, th: -24, ratio: 4, drive: 0.05, rev: 0.55, dly: 0.3, wide: 1 },
  lofi: { name: 'Lo-fi', hp: 180, lp: 3800, lowF: 300, low: -2, pres: 2, air: 0, th: -20, ratio: 4, drive: 0.35, rev: 0.1, dly: 0.06, wide: 0 },
};

const db = x => Math.pow(10, x / 20);
function f(ctx, type, freq, q = 0.7, gain = 0) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = freq; b.Q.value = q; b.gain.value = gain; return b; }

// take -> processing chain feeding the graph's vocal bus and the reverb/delay sends
export function buildChain(ctx, g, take) {
  const p = PRESETS[take.preset] || PRESETS.studio;
  const input = ctx.createGain();
  let n = input;
  const link = x => { n.connect(x); n = x; };
  link(f(ctx, 'highpass', p.hp, 0.7));
  link(f(ctx, 'peaking', p.lowF, 1, p.low));
  link(f(ctx, 'peaking', 3500, 0.9, p.pres));
  link(f(ctx, 'highshelf', 10000, 0.7, p.air));
  if (p.lp) link(f(ctx, 'lowpass', p.lp, 0.7));
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = p.th; c.ratio.value = p.ratio; c.attack.value = 0.004; c.release.value = 0.12; c.knee.value = 6;
  link(c);
  const mk = ctx.createGain(); mk.gain.value = db(Math.min(14, -p.th * (1 - 1 / p.ratio) * 0.55)); link(mk);
  if (p.drive > 0) { const s = ctx.createWaveShaper(); s.curve = curve(ctx, p.drive); link(s); }
  const vol = ctx.createGain(); vol.gain.value = take.vol ?? 1; link(vol);
  const pan = ctx.createStereoPanner(); pan.pan.value = take.pan ?? 0; vol.connect(pan); pan.connect(g.vox);
  const rs = ctx.createGain(); rs.gain.value = p.rev; vol.connect(rs).connect(g.rev);
  const ds = ctx.createGain(); ds.gain.value = p.dly; vol.connect(ds).connect(g.dly);
  if (p.wide) for (const [t, pp] of [[0.014, -0.75], [0.023, 0.75]]) {
    const d = ctx.createDelay(0.05); d.delayTime.value = t;
    const dg = ctx.createGain(); dg.gain.value = 0.42;
    const dp = ctx.createStereoPanner(); dp.pan.value = pp;
    vol.connect(d).connect(dg).connect(dp).connect(g.vox);
  }
  return { input };
}
