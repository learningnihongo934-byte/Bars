// Syllable counts and end-rhyme colours for the lyric pad.
export function syllables(word) {
  let w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const m = w.match(/[aeiouy]{1,2}/g);
  return m ? m.length : 1;
}
export const lineSyllables = line => line.split(/\s+/).reduce((n, w) => n + syllables(w), 0);

function rhymeKey(line) {
  const words = line.toLowerCase().replace(/[^a-z\s']/g, ' ').trim().split(/\s+/);
  let w = words[words.length - 1] || '';
  w = w.replace(/'/g, '').replace(/igh/g, 'i').replace(/ph/g, 'f').replace(/ck$/, 'k').replace(/([^aeiou])e$/, '$1').replace(/y$/, 'i');
  const m = w.match(/[aeiou]+[^aeiou]*$/);
  return m && w.length > 1 ? m[0] : null;
}

const COLORS = ['#c8553d', '#2f6f8f', '#6a8f3a', '#8f5a9e', '#b58a1f', '#3d8f7a'];
export function analyzeLyrics(text) {
  const lines = text.split('\n'), keys = lines.map(l => (l.trim() ? rhymeKey(l) : null)), colorOf = new Map();
  let ci = 0;
  return lines.map((l, i) => {
    const k = keys[i];
    let color = null;
    if (k) {
      const near = keys.some((o, j) => j !== i && Math.abs(j - i) <= 4 && o === k);
      if (near) { if (!colorOf.has(k)) colorOf.set(k, COLORS[ci++ % COLORS.length]); color = colorOf.get(k); }
    }
    return { syl: l.trim() ? lineSyllables(l) : 0, color, blank: !l.trim() };
  });
}
