# lofigen

An endless, procedurally generated lofi radio that runs entirely in the browser. **Live:** https://karpeleslab.github.io/lofigen/

- **Play forever:** songs are composed and synthesized on the fly and scheduled gaplessly.
- **Download as WAV:** pick a length (20 s – 4 h). Songs are fitted so the last one ends exactly on time. You also get a tracklist with timestamps.
- **7 styles:** Chillhop, Jazz Café, Sleepy, Dusty Boom Bap, Bossa Lounge, Synth Dusk, Rainy Piano. Each has its own tempo range, modes, chord progressions, instruments, drum feels and comping patterns.
- **Vibe controls:** energy, complexity, tempo, swing, sidechain pump, song length, and per-layer toggles.
- **Live master FX:** muffle, tape wow/flutter, saturation, bit crusher, reverb, echo, stereo width, plus vinyl, rain, fireplace and ocean ambience.
- **Seeds and share links:** the same seed and settings give the same music.

No samples and no server. Every sound is synthesized with the Web Audio API or generated in JS (drums, Karplus-Strong guitar, ambience beds, reverb IRs).

## Development

```sh
npm install
npm run dev      # dev server
npm run build    # production build (deployed to GitHub Pages on push to master)
```

Headless test helpers (need Chrome at `/usr/bin/google-chrome-stable`):

```sh
node scripts/smoke.mjs 60 out.wav [seed] [styles]   # render a mix to WAV
python3 scripts/analyze.py out.wav                  # levels / clicks summary
node scripts/bench.mjs 6                            # render timing
node scripts/stems.mjs [seed] [index]               # per-layer levels
node scripts/ui.mjs <outdir>                        # drive the built UI and screenshot
```

## Layout

- `src/engine/planner.ts`: picks style, key, tempo, instruments and structure, and fits songs to an exact duration.
- `src/engine/composer.ts`: turns a plan into chords, bass lines, drum patterns, motif-based melodies and automation.
- `src/engine/instruments.ts`: synth voices (FM Rhodes/Wurli, piano, vibes, flute, 808…).
- `src/engine/samples.ts`: generated drum kits, plucks, ambience loops and IRs.
- `src/engine/render.ts`: renders one song offline (notes are created just in time to keep rendering fast).
- `src/engine/fx.ts`: master chain, shared by live playback and export.
- `src/engine/player.ts`: endless live player.
- `src/engine/exporter.ts`: chunked WAV export.
