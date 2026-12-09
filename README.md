# lofigen

An endless, procedurally generated lofi and groove radio. It runs entirely in the browser, and the same engine also runs from the command line in Node.

**Live:** https://karpeleslab.github.io/lofigen/

- **Play forever:** songs are composed and synthesized on the fly and scheduled gaplessly.
- **Download as WAV or Opus:** pick a length (20 s – 4 h). Songs are fitted so the last one ends exactly on time (to the sample, in both formats), and you get a tracklist with timestamps. Opus (160 kbps, via WebCodecs) is about 9× smaller than WAV.
- **Stems and MIDI:** any song in the history (or a whole mix, from *Take it home*) can be saved as stems: drums, bass, keys, pads, lead (plus ambience when it is on) as separate, sample-aligned WAVs in a zip. Each stem goes through its own copy of the master chain with the same settings. Compression and the limiter then react to each stem alone, so the stems sum to nearly the full mix but not bit-exactly; the CLI can also write pre-master stems that sum exactly. *⤓ MIDI* saves the score as a type-1 Standard MIDI File: one track per part with General MIDI programs, drums on channel 10 with GM drum notes, tempo, key and time signatures, velocities, and tempo and program changes at each song of a mix.
- **Streamer overlay:** open the site with `?overlay` for a transparent now-playing card for OBS (see [Streamer mode](#streamer-mode)).
- **19 styles in two groups:**
  - **Chill:** Chillhop, Jazz Café, Sleepy, Dusty Boom Bap, Bossa Lounge, Synth Dusk, Rainy Piano, Koto Garden (koto and shakuhachi in the hirajoshi and yo pentatonics, taiko and woodblocks).
  - **Groove:** Bedroom Rock, Warehouse Techno, Deep House, Liquid DnB, Outrun, Funk Lab, Dub Station, 8-bit Arcade, City Pop (FM e-piano, slap or FM bass, chorus guitar cuts, gated snares), Amapiano (log drum bass, swung shakers, sparse jazzy piano), Afrobeat (interlocking muted guitars, organ or horn stabs, busy bass, bell, shekere and congas).
  - The club styles (techno, house, DnB, outrun, amapiano) use a DJ-friendly form: drum intros, breakdowns, builds with snare rolls and risers, then drops. Consecutive club tracks are beat-matched DJ-style: the next track's drums come in over the last 4 bars of the previous one, at the same tempo and in a compatible key.
- **Set shapes:** a download can follow an arc across the whole mix: *warm-up → peak → cool-down*, *slow build*, or *wind down (sleep)*. The arc leans the energy, tempo, density and the style choice (mellow chill styles at the calm ends, groove and club styles at the peak) along the timeline, and the mix still ends exactly on time. *Flat* (the default) plans the same songs as before. CLI: `--arc warmup|build|winddown`. The live radio can follow one too (*session shape* next to the time-of-day drift toggle): the shape spans the next hour, starting from the next song, and share links carry it.
- **Themed playlists:** a playlist follows a theme style and drifts to related styles every few songs. The *variety* setting goes from one theme to anything goes.
- **Written, not random:** each song states a lead hook, varies it (sequence, inversion, displacement, fragments), foreshadows it in the verses and brings it back in the final chorus. Each playlist keeps a few signature motifs that come back in later songs, transposed and re-harmonized: as the lead hook, as a counter-line in the lead's rests, as a vocal-chop riff cut from the motif's rhythm, or (in songs with no lead) on the sparkle layer or as the top voice of the keys in a break. Chords move with smooth voice leading, and the chill and jazz styles add borrowed chords, secondary dominants, ii–V turnarounds and tritone subs (club styles stay static).
- **Lots of timbres:** 40+ synthesized instruments, played expressively (legato slides, scoops and falls, breath and chiff, pick and finger noise, tone that follows dynamics), including Rhodes, Wurli, FM e-piano, felt piano, nylon, chorus, muted and fuzz guitar, koto, organ, clavinet, horn section, acid 303, reese, slap and FM bass, log drum, supersaw, sax, shakuhachi, melodica, kalimba and chiptune pulses. Each song also picks a model of each instrument (grand, upright, felt or tack piano; stage, suitcase or DX-ish Rhodes; organ drawbar registrations; alto, tenor or breathy sax; clean, punchy or saturated 808; and so on), randomizes the brightness, decay, detune and character of its instruments (its drum kit is retuned too), and sometimes doubles the chords with a second instrument. Drum hits rotate through several slightly different renderings and change colour with velocity (soft hits darker, accented snares become rimshots).
- **Human feel:** a slider (and `--human` in the CLI) for a small, deterministic rate of tasteful mistakes: a chord stab a hair early or late, a fluffed lead note that bends into pitch, a rushed or dragged drum fill, extra ghost snares, a dropped hat, a sampler-style half-beat chop in the keys, a bar of tape-speed wobble. At 0 the music is exactly what it was without it.
- **Pedal hi-hat:** jazz grooves close the hi-hat with the foot on 2 and 4 under the ride, and some boom-bap drummers keep a foot chick going in the verses.
- **Master FX:** muffle, tape wow/flutter, saturation, bit crusher, reverb, echo, chorus, auto-filter sweep, stereo width, plus rain, fireplace, ocean, summer-night (crickets) and café ambience (murmured conversations, laughs, cups on saucers, spoons stirring, the espresso machine's steam wand). Vinyl crackle is chosen per playlist (none, or 10–20%) unless you set it yourself.
- **Sleep / focus timer:** 15 to 90 minutes, then the radio fades out over 30 seconds and pauses.
- **Scenes:** one-click presets (Rainy café, 3 am drive, Beach at dusk, Late-night study, Warehouse, Sunday morning, Arcade, Snowed in) set the styles, feel, effects and ambience together and tint the visualizer. Share links remember the scene.
- **Ratings that steer the radio:** 👍/👎 the playing song (or anything in the history) and upcoming songs quietly lean toward the styles, instruments, tempo and energy you liked. 👎 on the playing song also skips it, instantly when the next song is already rendered (taste changes never throw away songs that are ready). Your taste is kept in the browser until you hit *reset taste*.
- **Time-of-day drift (opt-in):** the live radio slides from upbeat in the morning to dusky in the evening to sleepy late at night, following your local clock.
- Taste and drift only steer the live radio: downloads, share links and the CLI plan the same songs for a seed as without them.
- **Jam pad:** live performance effects on whatever is playing, locked to the song's beat grid: kill (cut to the lows), high-pass riser and low-pass fall sweeps over 1–8 bars, breakdown (low-pass plus extra reverb), ⅛ and 1/16 beat repeat, and a tape stop. Effects start on the next beat and slam back on the next downbeat. Tap a pad for the default length, hold it to keep the effect going, or latch it. Keys: `K` `R` `F` `B` `S` `D` `T`.
- **Background playback:** on phones the output goes through a hidden `<audio>` element (a real media session, with lock-screen title, artwork, position and play/pause/next). While the tab is hidden the player renders further ahead, so throttled timers can't starve the queue.
- **More like this:** pin a song you like and the radio keeps writing new songs with the same instruments, groove and sound.
- **Even loudness:** every song is normalized to a target integrated loudness (ITU-R BS.1770 LUFS), so a sub-heavy dub track and a bright chiptune sit at the same perceived volume.
- **Feedback:** the *feedback* button (and the links in the footer) opens a GitHub issue pre-filled with the playing song, a link that reproduces your settings, and your browser, so a report about a sound can be traced back to the exact song.
- **Listening lab (`#tune`):** a blind A/B page for tuning the sound by ear. Each round plays a short real excerpt twice (loudness-matched) with two values of one knob (breath, chiff, key-off thumps, tine ping, vibrato, organ key click, pick attack, slap fret click, kick click, snare wires, hat brightness, crackle, ocean wash) or two models of an instrument; an adaptive staircase per knob converges in about 5–8 choices. Keys: `1`/`2` play A/B, `Enter` A then B, `←`/`→` choose, `space` same, `S` skip, `U` undo. Answers are kept in the browser; *copy results* gives a JSON + summary to bake into the defaults (`src/engine/tuning.ts`, all ×1 in normal playback), and *listen with these values* renders a full song tuned vs. default. The radio's footer links to it (*help tune the sound →*).
- **Seeds:** the same seed and settings always produce the same music. Share links carry both.
- **My station:** *♡ keep* the playing song (or anything in the history) and it goes to your station, saved in the browser as its full song plan (up to 500 songs), so it replays exactly. Play one now, play them all (in order or shuffled), download, copy a link or embed code, or remove them; the radio carries on afterwards. A picked song starts rendering at once, next to whatever the radio is rendering (resting the pointer on ▶ starts it even earlier), and a radio song that was already rendered is kept for when the radio resumes. Give your station a name and it shows in the header and the page title.
- **Song links:** *🔗 song link* copies a link to one exact song: its whole plan, deflated and base64url-encoded in the hash (`#s=…`, about 1.5 kB). Opening it shows the song in the deck ready to play, then the radio continues with the rest of its playlist. Playlist share links (*share this vibe*) work as before.
- **Embeddable mini player:** `embed.html` is a small player for an iframe (play/pause, next, title, style, a small record visualizer, a link back to the full site). Put a playlist or song link hash after it:

  ```html
  <iframe src="https://karpeleslab.github.io/lofigen/embed.html#s=…" width="480" height="160"
          style="border:0;border-radius:14px" allow="autoplay" title="lofigen"></iframe>
  ```

  Without a hash it plays the default chill radio from a random seed. Anything after `#` in a share link or song link from the app works as is. *</> embed* in the header (the playlist) and *</>* on a song in the history or your station copy a ready-made snippet. Changing the iframe's hash later switches the playlist or song without reloading the player.
- **Generated record labels:** the spinning record wears a label drawn from the song itself: a pattern per style (sunburst for jazz, perspective grid for outrun, a pixel sprite for 8-bit…), its colours, the title and style/key/tempo around the rim, and a catalog number from the seed. It cross-fades when the song changes.
- **Now playing card:** one click makes a 1200×630 PNG of the current song (label art, title, style, key, tempo, seed, site address) to download or send through the system share sheet, and copies the share link.
- **Installable and offline:** lofigen is a PWA. After the first visit it loads and plays with no network (a small hand-written service worker precaches the build; the list of hashed files is generated at build time in `vite.config.ts`). A new deploy is picked up in the background and runs on the next load.

No samples and no server. Every sound is synthesized with the Web Audio API or generated in JS (drum kits, Karplus-Strong guitar, ambience beds, reverb IRs).

## Streamer mode

Everything lofigen plays is generated procedurally, note by note and sound by sound. There are no samples and no copyrighted material, so the music is free to use on streams, in videos and in VODs (no Content ID claims to worry about).

For a stream, add the overlay as an OBS **Browser** source:

- URL: `https://karpeleslab.github.io/lofigen/?overlay` (or `#overlay`), for example `?overlay&pos=br&size=l&theme=glass&controls=0`.
- Width 1920, height 1080 (the card is placed inside the page by `pos`), and check **Control audio via OBS** so the music goes to the stream mix.
- The page background is transparent: the card shows the song title, style · key · bpm, a progress bar and the song's spinning record label.
- OBS allows autoplay. In a normal browser tab, click the play button (or *click to start*) once.

| Parameter | Values | Default |
| --- | --- | --- |
| `pos` | `tl`, `tr`, `bl`, `br`, `top`, `bottom`, `center` | `bl` |
| `size` | `xs`, `s`, `m`, `l`, `xl` or a scale factor such as `1.2` | `m` |
| `theme` | `dark`, `light`, `glass`, `none` (text only, with a shadow) | `dark` |
| `controls` | `0` hides play / skip | shown |
| `label`, `progress`, `credit` | `0` hides the record, the progress bar, the credit line | shown |
| `hue` | 0–360, a fixed accent colour instead of the song's | song |
| `seed`, `styles` | playlist seed; comma list of style ids | your saved settings |

The overlay uses the settings saved in that browser profile (styles, effects), so set things up once in the full page inside OBS (*Interact*), or pass `styles=`.

## Quick start for LLMs / agents (render audio from the command line)

Requires Node 20+. The CLI uses [`node-web-audio-api`](https://github.com/ircam-ismm/node-web-audio-api) (prebuilt native binaries for Linux, macOS and Windows on x64/arm64), so no browser is needed. On Linux the native module links against PipeWire's client library; on minimal systems install it first (`apt install libpipewire-0.3-0t64`, or `libpipewire-0.3-0` on older Debian/Ubuntu). Nothing is played: rendering is fully offline.

```sh
git clone https://github.com/KarpelesLab/lofigen.git
cd lofigen
npm install

# render a 3-minute mix of the default chill styles
npm run render -- --duration 3m --out mix.wav

# a 1-hour techno + house set, fixed seed, a bit of rain
npm run render -- -d 1h -s 42 --styles techno,house --fx rain=0.3 -o set.wav

# just print the planned tracklist (no rendering)
npm run render -- -d 30m -s 7 --styles all --plan

npm run render -- --sampler clips/ --count 2 --clip 45s   # one short clip per style + index.txt, for quick listening
# stems (one WAV per part, mastered) and a MIDI file of song 2 of the mix
npm run render -- -s 42 -d 10m --song 2 --stems stems/ --midi song2.mid
# MIDI of a whole mix (tempo changes at each song); no WAV unless --out is given
npm run render -- -s 42 -d 1h --midi mix.mid

npm run render -- --list-styles   # style ids
npm run render -- --help          # all options
```

Options at a glance:

- `--duration` accepts plain seconds or forms like `90s`, `10m`, `1h30m`.
- `--styles` takes a comma list of style ids, or `all`.
- `--variety`, `--energy` and `--complexity` take 0–1. `--tempo` takes -1..1.
- `--arc` shapes the whole mix: `flat` (default), `warmup`, `build`, `winddown`. `--human` takes 0–1 (rate of tasteful mistakes, default 0.35).
- `--fx` takes `key=value` pairs for any master effect, e.g. `muffle=0.3,wobble=0.5,vinyl=0.15`.
- `--rate` is `44100` or `48000`.
- `--stems <dir>` writes drums, bass, keys, pads, lead (and ambience) WAVs plus a README; add `--stems-raw` for pre-master stems. `--midi <file>` writes a Standard MIDI File. `--song <n>` limits the export to the n-th song of the planned mix. With `--stems` or `--midi`, a full-mix WAV is only written if `--out` is given.

Output is 16-bit stereo WAV, streamed to disk chunk by chunk, so long mixes don't need much memory. Rendering runs about 10–15× faster than realtime in Node; the browser is roughly twice as fast.

## Web app development

```sh
npm install
npm run dev      # dev server
npm test         # engine tests (FULL=1 for the exhaustive sweep)
npm run build    # production build (deployed to GitHub Pages on every push to master)
```

Sound-regression snapshot:

- `scripts/sound-snapshot.json` holds a fingerprint of every layer of every style: one 30 s song per style (seed 7, 22.05 kHz), each layer rendered alone, with its level, spectral centroid, crest factor and a 6-band spectrum.
- `npm test` re-renders a sample of the layers (all of them with `FULL=1`) and fails with a readable list of what moved past the tolerances (±1.5 dB level, ±15% centroid, ±3 dB crest, ±3 dB per band), e.g. `jazz/keys: level -20.2 -> -24.5 dB (-4.3)`.
- When a sound change is intended, regenerate it and commit the JSON with the change: `npm run snapshot` (or `npx tsx scripts/snapshot.ts jazz,dub` for some styles only). It prints what moved against the previous snapshot. Regenerate after merging branches that touch the sound.

Test and diagnostic helpers:

```sh
npx tsx scripts/stems.ts [styles] [seed]            # per-layer levels for each style (Node)
python3 scripts/analyze.py out.wav                  # levels / clipping / click summary
node scripts/smoke.mjs 60 out.wav [seed] [styles]   # render via headless Chrome (needs /usr/bin/google-chrome-stable)
node scripts/bench.mjs 6                            # browser render timing
node scripts/ui.mjs <outdir>                        # drive the built UI headlessly and screenshot it
```

## Layout

- `src/engine/styles.ts`: the 19 style definitions (tempo, modes, instruments, drum feels, neighbours for themed playlists).
- `src/engine/planner.ts`: playlist themes, per-song choices (key, tempo, instruments, timbre, structure), exact-duration fitting, and per-playlist vinyl level.
- `src/engine/composer.ts`: turns a plan into chords and comping, bass lines (walking, acid, funk, dub…), drum patterns, motif-based melodies, builds and automation.
- `src/engine/grooves.ts`: comp, bass line and drum patterns for the City Pop, Koto, Amapiano and Afrobeat styles.
- `src/engine/instruments.ts`: synth voices.
- `src/engine/samples.ts`: generated drum kits, plucks and IRs.
- `src/engine/ambience.ts`: generated ambience beds (vinyl, rain, fireplace, ocean, crickets, café): event-based, seamless loops, levelled by loudness.
- `src/engine/render.ts`: renders one song with an OfflineAudioContext.
- `src/engine/fx.ts`: master chain, shared by live playback and export.
- `src/engine/player.ts`: endless live player.
- `src/engine/exporter.ts`: chunked, streamable WAV export, and stems.
- `src/engine/midi.ts`: Standard MIDI File export of scores. `src/engine/zip.ts`: tiny store-only ZIP writer.
- `src/overlay/`: the streamer overlay (`?overlay`).
- `cli/lofigen.ts`: Node command-line front end.
- `src/components/labelArt.ts`, `cardArt.ts`: record label and share card drawing.
- `src/links.ts`: playlist and song link encoding; `src/components/Favorites.vue`: the *My station* panel.
- `embed.html`, `src/embed.ts`, `src/Embed.vue`: the embeddable mini player (a second Vite entry, precached by the service worker like the rest).
- `pwa/sw.js`: service worker template (filled in and written to `dist/sw.js` by the build).
