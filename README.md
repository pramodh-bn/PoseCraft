# PoseCraft

Upload two dance clips and get a short video of a dancing skeleton (or a patchwork Frankenstein figure) moving from one clip into the other, cut on the beat where the tempos allow, with a beat generated from the moves, ready to download and share.

PoseCraft is a Frankenstein-category project: a chimera of three stitched technologies, pose extraction, motion blending and a beat generated from the dancer's moves.

**Primary user:** aspiring TikTok stars (the owner's words: "wanna be TikTok stars") and other short-form dance creators who want to try a transition between two routines in seconds. Choreographers are a secondary user. The owner named the primary user on Dec 2, recorded in the `posecraft-mashup-video` requirements.

**Live demo (GitHub Pages):** https://pramodh-bn.github.io/PoseCraft/

This is the address of the GitHub Pages site. GitHub Pages builds and deploys this site from the `main` branch. The live-site check is recorded in `.kiro/specs/posecraft-mashup-video/show-me/M5.md`.

## Quick start

Requires Node.js and npm.

```
npm install
npm run fetch-model
npm start
```

Open the URL that `npm start` prints and click **Try with sample dancers**.

`npm run fetch-model` downloads the MediaPipe pose model and wasm files into `public/mediapipe/` once. After that the app serves them locally.

## What you can do

- Load two of your own clips, or the sample pair.
- See a motion tempo estimate for each clip, with its source and confidence.
- Set the tempo by hand (tap tempo or a BPM field, x2 and /2, and a beat offset).
- Get a beat-aware cut that lands the transition on a beat, and compare it with the plain cut.
- View the blend as a Skeleton, a Frankenstein figure or a Stick figure.
- Use **Compare cuts** to play the same pair three ways in sync: hard cut, plain interpolation and beat-aware blend.
- Pick the sound: a beat generated in the browser from the motion tempo, or a crossfade between the clips' own audio.
- Record the blend and download it as WebM or MP4 (up to 20 seconds).

## Privacy

Everything runs in the browser. No video, audio or landmark data leaves the device. The pose model and wasm files are served from the app itself, and there is no server, account or database.

## Other commands

| Command | What it does |
| --- | --- |
| `npm test` | Run the Vitest suite. |
| `npm run typecheck` | Type-check with `tsc --noEmit`. |
| `npm run check-tracking` | Check that `clips/` is ignored and everything else is tracked. |
| `npm run build` | Build the static site with Vite. |
| `npm run export-samples -- <videoA> <videoB>` | Extract pose JSON from two videos. |
| `npm run make-songs` | Synthesise the original test songs in `test-assets/songs/`. |
| `npm run compare-cuts -- <a.json> <b.json>` | Print the plain and beat-aware cut for two pose files. |
| `npm run show-me -- <stage>` | Take the show-me screenshots for a stage (`M1`, `M1-layout`, `M2-figure`, `M2-compare`, `M3-audio`, `M4-share`, `M4-skeleton`). |

## Browser support

Recording needs `MediaRecorder`. Where it is missing, the Record control is hidden and the page says so. The page offers whichever of WebM and MP4 the browser can record, and says which one it produced. Recording was tested in Edge (both formats). Other browsers were not tested; Safari is expected to offer MP4 only.

## Known limits

- The sample pair's motion tempos (66 and 94 BPM) cannot be matched within the 0.85x to 1.15x speed range. Both clips then play at their original speed and the beat follows clip A.
- Smoothing softens fast leg moves, such as knee lifts.
- MediaPipe depth is weak for limbs pointing toward the camera, so some thighs look short.
- Output latency is not compensated, so a recording may differ slightly from what you heard live on a device with a large audio delay.

## How Kiro was used

The project was built spec first with Kiro.

- **Specs** in `.kiro/specs`: `posecraft-blend-test-page` (the original blend page) and `posecraft-mashup-video` (beat alignment, figure, audio, sharing and packaging). Each has requirements, design and tasks.
- **Steering** in `.kiro/steering`: the hard constraints (no network request carries video, audio or landmark data, no copyrighted music, no invented tempo, speed scale 0.85 to 1.15).
- **Hooks** in `.kiro/hooks`: type-check when a `.ts` file is saved, and the tracking check when `.gitignore` is saved.
- **Show-me checks** in `.kiro/specs/posecraft-mashup-video/show-me`: one note and screenshot per stage, reviewed by the owner before the stage counts as done.
- **Branches:** each stage is built on its own `feature/` branch and merged into `dev` by pull request after review.

## Sample data and audio

The sample pose files in `public/samples/` are pose JSON only, with no faces or video. The test songs are original and synthesised by `scripts/makeTestSongs.mjs`. The app's generated beat is synthesised in the browser. No copyrighted music is included.

## Licence

MIT. See [LICENSE](LICENSE).
