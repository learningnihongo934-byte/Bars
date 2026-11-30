export const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const stepDur = song => 60 / song.bpm / 4;
export const barDur = song => stepDur(song) * 16;
export const songDur = song => song.bars * barDur(song);

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
export const newSeed = () => (Math.random() * 2 ** 31) | 0;

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = m => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
export const pcName = pc => NAMES[((pc % 12) + 12) % 12];
