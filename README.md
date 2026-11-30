# Bars

**Rap first. The beat follows.** Live at [bars.rennko.tech](https://bars.rennko.tech).

Bars is a free rap studio that runs entirely in your browser. Instead of rapping over somebody else's beat, you rap and Bars builds the beat around your flow.

- **Rap first:** record a verse a cappella. Bars finds your tempo, your downbeat and whether you rap in straight 16ths or triplets, then lines a beat up under you.
- **Lock to flow:** kicks land on your strongest off-beat syllables, hats roll in the gaps at the end of your bars, and the lead melody ducks when you rap dense.
- **Beatbox drums:** beatbox a groove and your kicks, snares and hats become the drum pattern. Hits are sorted by sound, so it adapts to your voice.
- **Hum the 808 or the lead:** hum four bars over the beat and the notes get snapped to the song's key.
- **Five styles:** trap, boom bap, drill, phonk and Jersey club. Every sound is synthesized, with no samples.
- **Step editor:** a 4-bar grid for every lane, with ghost notes, hat rolls and 808 slides.
- **Takes:** record over the beat with a count-in. Each take has a role (lead, double, ad-lib), a vocal chain (Studio, Clean, Hard, Phone, Ghost, Lo-fi), volume, pan and Tighten, which nudges each syllable onto the grid.
- **Lyric pad:** one line per bar, with live syllable counts and matching colours for end rhymes.
- **Export:** full mix .wav, beat only, stems (.zip of drums, 808, music, vocals, ad-libs) and lyrics .txt.

Nothing is uploaded. Takes and the song are saved in your browser (IndexedDB).

## Run it

```bash
./build.sh          # syntax check + build dist/
./build.sh serve    # http://localhost:8830
./build.sh deploy   # Cloudflare Workers (static assets) -> bars.rennko.tech
```

There are no dependencies: plain ES modules, Web Audio and an AudioWorklet for mic capture.

## Layout

- `src/main.js`: UI, recording flows, editing, export
- `src/audio/styles.js`: styles and the 4-bar pattern generator (drums, chords, 808, lead)
- `src/audio/engine.js`: arrangement + flow lock (song -> events), live scheduler, offline render
- `src/audio/synth.js`: every instrument voice
- `src/audio/analysis.js`: onsets, tempo/downbeat finding, beatbox classes, YIN pitch, tighten
- `src/audio/vocalfx.js`: vocal chains
- `src/audio/recorder.js`: AudioWorklet capture

Made by **Virat Reddy Kaukuntla** ([@learningnihongo934-byte](https://github.com/learningnihongo934-byte))
