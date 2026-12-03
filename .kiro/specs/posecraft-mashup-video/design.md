# Design Document

> **Status: Pass 1 of 2.** This pass covers the overview, release approach, architecture, spike results and the detailed design of Stage M1 (beat alignment). The remaining sections are listed under "Pass 2 pending" at the end. The blend-test-page spec is not changed by this document.

## Overview

PoseCraft Mashup Video extends the browser-only blend test page. The user loads two dance clips (or presses the Sample_Button). The Mashup_App estimates a tempo for each Clip from the dancer's own movement, selects one Working_BPM for the pair, scales each Clip to that tempo inside 0.85x to 1.15x, proposes a cut that lands on beats, and later (Stages M2 to M5) draws a stitched Frankenstein figure, plays a generated drum loop at the Working_BPM, and records a short video.

Design principles, taken from the requirements and from the existing code:

- **Pure, testable core.** Tempo estimation, Working_BPM selection, time scaling and the beat-phase term are pure functions over plain data. They live outside the DOM so that vitest and fast-check can test them in Node, as the existing `src/blend` and `src/extract` code is tested.
- **The existing Blender stays the single source of truth for blending.** Time scaling happens before the Blender, by resampling Clips. The Blender changes by one optional constructor argument (see "Time scaling").
- **No invented tempo.** Every beat time comes from the Clip's movement, the Clip's audio or the user (Requirements 12.8, 20.9, 28.9).
- **No data leaves the device.** No new module calls `fetch`, `XMLHttpRequest`, `WebSocket` or `sendBeacon` (Requirement 2).

## Release approach

Owner decision (recorded here as the release rule for this spec):

- Stage work stays on `dev` and on per-stage feature branches: `feature/mashup-m1-beat-alignment`, `feature/mashup-m2-figure-comparison`, `feature/mashup-m3-audio-crossfade`, `feature/mashup-m4-share-video`, `feature/mashup-m5-packaging`.
- Each feature branch is created from `dev` and merged back into `dev` by pull request.
- `main` is **not** updated until the owner decides to ship. Merging into `main` redeploys the Judged_App through the existing GitHub Pages workflow (`.github/workflows/deploy.yml`), so that merge is the owner's release act.
- The deploy workflow stays unchanged and no new deploy target is added. This is consistent with Requirement 6 (deploy from `main` only, no other trigger).
- Requirement 39.1 describes the merge `dev` into `main` by pull request. That merge, and the Release_Tag `v1.0.0` of Requirement 39.2, happen only on the owner's go-ahead and before the official close, Friday 4 December 2026, 2:00 PM PT.

## Architecture

### Module layout for all stages

New code follows the existing three-folder split. `src/blend` stays free of the DOM, `src/extract` holds analysis, `src/ui` holds drawing and controls. Three new folders hold the tempo model (`src/tempo`), audio (`src/audio`) and recording (`src/share`).

```mermaid
flowchart TD
    subgraph Existing
        EX[src/extract: poseExtractor, smoothing, sampleClip, loadVideo]
        CPS[src/extract/cutPointSearch.ts]
        BL[src/blend/blender.ts]
        PB[src/ui/playback.ts]
        CV[src/ui/canvasView.ts]
        BP[src/ui/blendPage.ts]
    end
    subgraph M1[M1 Beat alignment]
        MT[src/extract/motionTempo.ts]
        TY[src/tempo/tempoTypes.ts]
        BG[src/tempo/beatGrid.ts]
        TS[src/tempo/tempoSource.ts]
        WB[src/tempo/workingBpm.ts]
        TP[src/tempo/tapTempo.ts]
        AB[src/audio/audioBeat.ts]
        SC[src/blend/timeScale.ts]
        BPH[src/extract/beatPhase.ts]
        TPN[src/ui/tempoPanel.ts]
    end
    subgraph M2[M2 Figure and comparison]
        FF[src/ui/frankensteinFigure.ts]
        CMP[src/ui/comparisonView.ts]
    end
    subgraph M3[M3 Audio]
        GB[src/audio/generatedBeat.ts]
        SCH[src/audio/beatSchedule.ts]
        XF[src/audio/crossfade.ts]
        AS[src/audio/audioSource.ts]
    end
    subgraph M4[M4 Share]
        RC[src/share/recorder.ts]
    end
    EX --> MT
    MT --> TS
    AB --> TS
    TP --> TS
    TS --> WB
    BG --> TS
    WB --> SC
    SC --> CPS
    BPH --> CPS
    SC --> BL
    CPS --> BL
    BL --> PB
    PB --> CV
    CV --> FF
    BL --> CMP
    WB --> GB
    BG --> SCH
    SCH --> GB
    AS --> XF
    GB --> RC
    XF --> RC
    CV --> RC
    TS --> TPN
    WB --> TPN
    TPN --> BP
```

### New modules and the existing modules they extend

| New module | Stage | Purpose | Existing module it extends or feeds |
|---|---|---|---|
| `src/tempo/tempoTypes.ts` | M1 | `TempoEstimate`, `ClipTempo`, `WorkingTempo`, constants | none (new types) |
| `src/extract/motionTempo.ts` | M1 | Motion_Tempo_Estimator | reads `Clip` from `src/blend/types.ts`, built by `src/extract/smoothing.ts` and `sampleClip.ts` |
| `src/tempo/beatGrid.ts` | M1 | Beat grids, x2 and /2 derivation, offset, regular grid | none |
| `src/tempo/tapTempo.ts` | M1 | Tap-tempo state machine, BPM field validation | none |
| `src/tempo/tempoSource.ts` | M1 | Tempo_Source chain and Clip_BPM | none |
| `src/tempo/workingBpm.ts` | M1 | Candidate_Set, Working_BPM selection, Speed_Scale, warnings | none |
| `src/audio/audioBeat.ts` | M1 (cuttable 4) | Decode audio, run Beat_Detector behind an interface | `src/extract/loadVideo.ts` (keeps the `File`) |
| `src/blend/timeScale.ts` | M1 | `scaleClip` resampling | feeds `src/blend/blender.ts` and `src/extract/cutPointSearch.ts` |
| `src/extract/beatPhase.ts` | M1 | Beat_Phase_Term, bar boundaries | used by `src/extract/cutPointSearch.ts` |
| `src/extract/cutPointSearch.ts` | M1 (modified) | Objective-based search, beat-aware and bar-boundary modes | existing module, same exports kept |
| `src/blend/blender.ts` | M1 (modified) | Optional `referenceClip` argument | existing module, default behaviour unchanged |
| `src/ui/tempoPanel.ts` | M1 | Tempo display and controls | mounted by `src/ui/blendPage.ts` |
| `src/ui/blendPage.ts`, `src/main.ts` | M1 (modified) | Wire the panel, scaled clips, sample flow | existing |
| `src/ui/frankensteinFigure.ts` | M2 | Patchwork drawing | `src/ui/canvasView.ts` (figure-style switch), `src/ui/projection.ts` (same camera rules) |
| `src/ui/comparisonView.ts` | M2 (cuttable 3) | Three-way view, Master_Control | `src/ui/playback.ts` (one shared state), `src/blend/blender.ts` |
| `src/audio/generatedBeat.ts`, `beatSchedule.ts` | M3 | Web Audio drum synth, scheduling | none |
| `src/audio/crossfade.ts`, `audioSource.ts` | M3 (cuttable 4) | Clip audio and uploaded track crossfade, source switch | none |
| `src/share/recorder.ts` | M4 (cuttable 1) | `MediaRecorder` capture | `src/ui/canvasView.ts` (canvas), `src/audio` (audio stream) |

Existing blend-test-page modules not listed (`rootTrajectory.ts`, `geometry.ts`, `easing.ts`, `skeleton.ts`, `projection.ts`, `playback.ts` logic) are used unchanged in M1.

## Spike results

Both spikes ran during the design phase. No dependency was added to the project. The throw-away spike script `tmp-spike/spike.mjs` was reviewed, reused and then deleted with its folder.

### Spike 1: motion-based tempo (Requirements 12, 21.3, 23)

**Input.** `public/samples/a.json` (220 frames, 7.33 s) and `public/samples/b.json` (273 frames, 9.10 s), parsed as plain JSON at 30 frames per second.

**Signal.** Joint_Speed_Signal: for the hips, knees and wrists, the per-frame speed of each joint relative to the pelvis (so root travel does not dominate), summed over the six joints. The signal is smoothed over 3 frames, a 1-second moving mean is subtracted, and the result is normalised by its standard deviation.

**Methods compared** (BPM searched from 60 to 180 in 0.5 steps):

1. ACF: autocorrelation at the lag of each BPM.
2. ACFenh: ACF plus 0.5 times the value at 2 lags and 0.33 times at 3 lags (harmonic reinforcement).
3. COMB: mean of the signal at pulse-train positions, maximised over phase (comb-filter scoring). It also yields the beat phase.
4. DFT: windowed spectral magnitude at each BPM (spectral peak).
5. FUSED: product of the min-max normalised ACFenh and COMB scores.

Stability check for each method: re-run on 5 sub-analyses (hips only, knees only, wrists only, first 65 percent of the Clip, last 65 percent) and count how many give the same top BPM within 6 percent.

| Clip | ACF | ACFenh | COMB | DFT | FUSED |
|---|---|---|---|---|---|
| A top BPM | 64.5 | 66.5 | 67.5 | 116 | 66.5 |
| A agreeing sub-analyses (of 5) | 3 | 3 | 5 | 2 | 4 |
| B top BPM | 90 | 94.5 | 70 | 72 | 94.5 |
| B agreeing sub-analyses (of 5) | 4 | 4 | 3 | 1 | 4 |

Agreement and octave ambiguity:

- **Clip A.** ACF, ACFenh, COMB and FUSED agree on 64.5 to 67.5 BPM (ratios 0.956 to 1.0). Every one of them also shows a second peak near the double: ACF 128.5, COMB 135, FUSED 134.5. This is a clear x2 and /2 ambiguity. The DFT result (116) agrees with neither.
- **Clip B.** ACF and FUSED agree at 90 to 94.5 BPM. COMB gives 70 and DFT 72, which are not an octave of 90 to 94.5 (ratio about 1.3), so this is a genuine disagreement, not an octave ambiguity. The hip-only sub-analysis gives about 105 to 110 BPM, which is a third reading. B is a less clean signal than A.
- **DFT** is the least stable method (2 of 5 and 1 of 5) and is rejected.
- **COMB alone** is stable on A (5 of 5) but wrong-footed on B. **ACF alone** is stable on B but weaker on A.

**Chosen method: FUSED (ACFenh x COMB), with a stability-and-margin Confidence.** Reasons: it keeps the A result of the best methods, it moves B to the ACF reading that is supported by 4 of 5 sub-analyses, it needs no tuning constants beyond the harmonic weights, it gives beat phase from the comb step, and it is deterministic (verified: repeated runs give identical BPM). Its cost was 8 to 9 ms per Clip in Node for all 6 analyses, which meets Requirement 12.9 with a wide margin.

**Confidence.** `confidence = 0.5 * stability + 0.5 * margin`, where

- `stability` is the mean over the 5 sub-analyses of 1 (same BPM within 6 percent), 0.5 (an octave of it) or 0 (otherwise),
- `margin` is `(best - rival) / best` on the FUSED score, where `rival` is the best peak that is neither the same BPM nor an octave of it (1 when there is no rival).

Spike values:

| Clip | Estimated BPM | Rival | Margin | Stability | Confidence | Nearest Standard_Tempo_Range of the estimate | Nearest range of the x2 value |
|---|---|---|---|---|---|---|---|
| A | 66.5 | 121.5 | 0.71 | 0.80 | 0.76 | 70 BPM (half-time of the 140 range) | 133 BPM: 120 to 130 (house, dance-pop, K-pop) |
| B | 94.5 | 85.5 | 0.27 | 0.80 | 0.53 | 85 to 95 (hip-hop, reggaeton) | 189 BPM: 160 to 200 (Latin) |

Beat times (FUSED comb phase), seconds:

- A at 66.5 BPM: 0.27, 1.17, 2.07, 2.97, 3.88, 4.78, 5.68, 6.58.
- B at 94.5 BPM: 0.27, 0.90, 1.54, 2.17, 2.81, 3.44, 4.08, 4.71, 5.35, 5.98, 6.62, 7.25, 7.89, 8.52.

**Findings that affect the design.**

1. Clip B has a Confidence of 0.53, only just above the Low_Confidence_Threshold of 0.5. A small change to the estimator could flip B into the low-confidence path. The M1 tests must not pin B's Confidence to an exact value (see Testing Strategy in Pass 2).
2. Clip A is reported at 66.5 BPM, but its own signal has a strong peak at about 133. The two readings are 1 octave apart. The estimator returns the lower-BPM, higher-scoring reading by rule. The app cannot tell which one is the "danced" beat. This is what the x2 and /2 controls and the Candidate_Set exist for.
3. **The sample pair cannot be tempo-matched inside 0.85x to 1.15x.** With A at 66.5 (or 133) and B at 94.5, the candidates are 66.5, 133 and 94.5. Every pairing needs a scale of about 1.41 or 0.71, which is outside the Speed_Scale_Range. The Requirement 20.3 fallback therefore applies to the sample pair: both Clips play at Speed_Scale 1, a warning is shown and a Bar_Boundary_Cut is offered. The Working_BPM falls back to the Clip_BPM of the higher-Confidence Clip, which is A at 66.5 BPM. A generated beat at 66.5 BPM would sound slow against a dancer who may really be dancing at 133. The owner decided to keep the selection rule (Decision 1 in "Risks and owner decisions"). The fallback is explained in the UI and in `show-me/M1.md` (Requirements 20.13 and 20.14).

**Provisional_Count (provisional, not an independent check).** The owner delegated the count ("hand counts you guess the standard counts"). The following guesses are labelled **provisional**. They will be copied into `show-me/M1.md` during Stage M1, not into the requirements (Requirement 23.12).

| Clip | Provisional Standard_Tempo_Range | Provisional BPM | Evidence |
|---|---|---|---|
| a.json | 120 to 130 (house, dance-pop, K-pop) | 130 | The motion estimate is 66.5 BPM. Its x2 value (133) is a second peak in ACF (128.5), COMB (135) and FUSED (134.5). A left-right step alternation spans 2 beats, so a speed signal that repeats every 66.5 BPM is consistent with a 133 BPM beat. 133 BPM is within 2.3 percent of the top of the 120 to 130 range. The half-time reading (66.5, near 70 half-time of 140) cannot be excluded. |
| b.json | 85 to 95 (hip-hop, reggaeton) | 93 | The estimate is 94.5 BPM. Sub-analyses (knees 92.5, wrists 95, first part 95.5, last part 95) and ACF (90) cluster at 90 to 95.5, whose midpoint is 92.75. The hip-only sub-analysis (about 109) disagrees. |

**These are not an independent check.** Both guesses come from the same motion analysis that the estimator uses, so agreement with them proves nothing about the estimator. If the Provisional_Count for a.json (130) is compared with the estimator output (66.5), the result is reported as "Octave_Error against a provisional guess (not independent)" and the x2 control is named as the remedy (Requirement 23.4, 23.11). The owner can replace the guesses with real tap counts at any time (Requirement 23.13).

### Spike 2: audio beat library (Requirements 14, 21)

Both libraries were installed into a temporary folder outside the project (not added as dependencies), inspected, and the temporary folder was removed.

| Criterion | `web-audio-beat-detector` | `@audio/beat` |
|---|---|---|
| Current version (npm) | 8.2.39 | 3.2.0 |
| Licence | MIT | MIT |
| First published / last modified | 2016-06 / 2026-08-26 | 2026-07-08 / 2026-11-21 |
| Unpacked size, package plus its direct runtime packages | 42 KB (main) + 30 KB (broker) + 43 KB (worker) = 115 KB | 21 KB (main) plus 74 KB for all `@audio/*` packages installed with it, about 95 KB in total |
| Network calls in package code (search for `fetch(`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`) | 0 hits | 0 hits |
| Input | A Web Audio `AudioBuffer` | Raw mono `Float32Array` or `Float64Array` and a sample rate |
| Output | `analyze()`: BPM. `guess()`: BPM, offset of the first beat, tempo | `beatTrack()`: BPM, beat times (seconds) and confidence. `detect()`: BPM, beats, onsets |
| Runs in Node for tests | Needs an `AudioBuffer` or a mock | Yes, plain arrays |
| Runs off the main thread | Yes, its own worker via a broker package | No, so it must be wrapped in a Web Worker by the app |
| Maintenance | Mature, long history, updated this year | Young, active, one author organisation |

Sanity run of `@audio/beat` `beatTrack()` in Node on synthetic click tracks (20 s, 22.05 kHz, noise added): 90 BPM gave 89.0, 120 BPM gave 120.0 and 133 BPM gave 133.0, in 45 to 76 ms. Confidence was 0.43 to 0.49 on these clean tracks, so its raw confidence scale sits below the Low_Confidence_Threshold of 0.5 even for perfect input. The app must not compare that raw value with 0.5. The design maps it (see "Audio detection"). `web-audio-beat-detector` was not run because it needs a browser `AudioBuffer`.

**Decision: use `@audio/beat`, behind an `AudioBeatDetector` interface.** Reasons:

1. Requirement 14.2 needs BPM, beat times and a Confidence from one call. `beatTrack()` returns all three. `web-audio-beat-detector` returns BPM and the first-beat offset only, so beat times and Confidence would have to be invented.
2. It works on plain arrays, so the detector can be tested in vitest with synthetic clicks and without a browser.
3. It is smaller and has no network API calls.

Risks and mitigation: the package is young and its confidence scale is low, so the interface lets `web-audio-beat-detector` replace it without touching the rest of the code.

**Owed comparison on real audio.** The comparison of both libraries on audio-bearing input (Requirement 21.1) will use owner-requested synthetic songs generated by `scripts/makeTestSongs.mjs`, each with a known tempo and beat times in a manifest, plus any real audio-bearing clips the owner supplies. Limitation: synthetic audio is easier than recorded music (clean drums, no vocals, no room noise), so the songs give a precise tempo-accuracy check but do not replace a real dance clip for the judged check. The result must be labelled "synthetic songs (owner-requested)" wherever it is recorded.

**Task 2.26 result: synthetic songs (owner-requested), with the owner's two clips as a bonus.**

Method. Both libraries were installed in a temporary folder outside the project (the folder was deleted afterwards, and nothing was added to `package.json`). The 5 WAV files of `test-assets/songs/` were decoded to `Float32Array` in Node. `@audio/beat` 3.2.0 `beatTrack()` ran in Node. `web-audio-beat-detector` 8.2.39 needs an `AudioBuffer` and a browser worker, so it ran in headless Edge through `puppeteer-core` (the package bundled with rolldown into one script, `analyze()` and `guess()` called on an `AudioBuffer` built from the same samples). Timings are one run on the development machine. The true tempo in `manifest.json` is exact, so the BPM error is precise, but synthetic songs (clean drums, no vocals, no room noise) are an easier test than recorded music and do not replace a real dance clip for the judged check.

BPM error against the manifest tempo, songs at their native 22.05 kHz:

| Song (true BPM) | `@audio/beat` BPM | Error | Raw confidence | Time | Beat F-measure (70 ms) / mean offset | `web-audio-beat-detector` |
|---|---|---|---|---|---|---|
| Moss Lantern (92) | 92.0 | 0.0% | 0.284 | 121 ms (first call, includes warm-up) | 1.00 / 50 ms | failed: "does not contain any detectable beats" (2.8 s) |
| Paper Comet (105) | 105.0 | 0.0% | 0.258 | 33 ms | 1.00 / 47 ms | failed, same message (2.3 s) |
| Neon Orchard (128) | 129.0 | +0.8% | 0.239 | 48 ms | 1.00 / 44 ms | failed, same message (5.0 s) |
| Slow Tide Glass (140, or 70) | 70.0 | -50% against 140, 0% against 70 | 0.254 | 44 ms | 0.67 against the 140 grid / 48 ms | failed, same message (3.5 s) |
| Wobble Kettle (112, swing) | 112.0 | 0.0% | 0.284 | 50 ms | 1.00 / 49 ms | failed, same message (3.9 s) |

The same songs linearly resampled to 44.1 kHz (the rate a browser `AudioContext` normally decodes to, so closer to what the app will feed the detectors):

| Song (true BPM) | `@audio/beat` BPM | Error | Raw confidence | Time | Beat F-measure / mean offset | `web-audio-beat-detector` `analyze()` | Error | Time |
|---|---|---|---|---|---|---|---|---|
| Moss Lantern (92) | 92.0 | 0.0% | 0.225 | 118 ms | 1.00 / 24 ms | 92.00 | 0.0% | 153 ms |
| Paper Comet (105) | 105.0 | 0.0% | 0.197 | 105 ms | 1.00 / 25 ms | 105.00 | 0.0% | 108 ms |
| Neon Orchard (128) | 128.0 | 0.0% | 0.162 | 207 ms | 1.00 / 24 ms | 128.00 | 0.0% | 68 ms |
| Slow Tide Glass (140, or 70) | 140.0 | 0.0% against 140 (+100% against 70) | 0.277 | 74 ms | 1.00 / 25 ms | 140.00 | 0.0% against 140 | 147 ms |
| Wobble Kettle (112, swing) | 112.0 | 0.0% | 0.223 | 108 ms | 1.00 / 24 ms | 112.00 | 0.0% | 121 ms |

Reading of the results:

- At 44.1 kHz both libraries found the exact tempo on all 5 songs, including the swing song. The half-time song came out as 140 for both. At 22.05 kHz `@audio/beat` picked the half-time reading 70 for that song. 70 is the listed alternative, so this is the expected octave ambiguity and the app handles it with its octave candidates (Requirement 20), not a detector fault.
- `web-audio-beat-detector` threw "does not contain any detectable beats" on every song at 22.05 kHz, after 2.3 to 5.0 s of work. That is a failure mode to guard against only if the app ever feeds it low-rate audio. It also returned the first-beat offset `guess().offset` only, which was wrong for Paper Comet (0.289 s against a true first beat at 0 s) and gives no beat list.
- `@audio/beat` beat times: all beats within 70 ms of the manifest grid (F-measure 1.00) on 4 of 5 songs at both rates. The mean offset of 24 ms at 44.1 kHz and 44 to 50 ms at 22.05 kHz looks like a fixed latency that grows with the analysis hop, so the app should not treat its beat times as sample-accurate. Task 2.27 or 4.x can measure and subtract it if beat phase matters.
- Time: 33 to 207 ms per 17 to 19 s song for `@audio/beat` (clips truncated to 60 s will take at most a few hundred ms), which is short enough that the Web Worker is for responsiveness only.
- Failures: `@audio/beat` none. `web-audio-beat-detector` 5 of 5 at 22.05 kHz, 0 of 5 at 44.1 kHz.

Owner's sample clips. Task text says the sample clips have no audio. That holds for the pose JSON in `public/samples/`, but the owner's video files `clips/a.mp4` and `clips/b.mp4` (not committed) do carry an audio track: each MP4 has a `soun` handler, an `smhd` box and an `mp4a` sample entry beside the `vide` track. Edge decoded both (44.1 kHz stereo, 7.3 s and 9.1 s). Results, unverified because their true tempo is unknown: `a.mp4` (peak 0.08, very quiet) gave 136 BPM, raw confidence 0.087, from `@audio/beat`, and `web-audio-beat-detector` failed with "no detectable beats". `b.mp4` gave 94 BPM, raw confidence 0.062, from `@audio/beat` and 97.7 BPM (`guess()` 98) from `web-audio-beat-detector`. These two clips are short and may be speech or ambient sound over the dance, so they are weak evidence. The owner is still asked for at least 2 real audio-bearing dance clips with a known tempo; if they arrive, their results are added here, and the synthetic songs do not replace a real clip for the judged check.

**Confidence calibration (replaces the provisional `raw / 0.5`).** Measured raw confidence of `@audio/beat`: 0.16 to 0.28 on the 5 songs (0.24 to 0.28 at 22.05 kHz, 0.16 to 0.28 at 44.1 kHz) and 0.06 to 0.09 on the 2 real clips. The earlier click-track figure of 0.43 to 0.49 does not carry over to music, and `raw / 0.5` would have rated every song below the 0.5 Low_Confidence_Threshold (0.32 to 0.57) even where the BPM was exact. The mapping is now `confidence = clamp(raw / AUDIO_CONFIDENCE_FULL, 0, 1)` with `AUDIO_CONFIDENCE_FULL = 0.3`. That gives 0.54 to 0.92 for the songs (all with an exact or listed-alternative tempo, so above 0.5) and 0.21 to 0.29 for the 2 clips (below 0.5, so the panel shows Low_Confidence for them, which is the conservative outcome while their tempo is unverified). Risk: with only 2 real clips and no known tempo the constant is a measured starting value, not a validated one. Task 2.27 puts it in one named constant, and it should be re-checked when the owner's real clips with known tempo arrive.

**Library choice: confirmed, `@audio/beat`, behind the `AudioBeatDetector` interface.** The accuracy is equal at 44.1 kHz, so the decision rests on the other facts: `@audio/beat` returns beat times and a confidence (Requirement 14.2) and `web-audio-beat-detector` does not, it ran without failure at both sample rates and on the quiet clip, and it runs in Node for Vitest. `web-audio-beat-detector` failed 5 of 5 songs at 22.05 kHz and on `a.mp4`. The library is not added to `package.json` in this task. Task 2.27 adds it as a dependency (`npm install --save @audio/beat`).

Notes for `show-me/M1.md` (task 2.38): copy the 44.1 kHz table and the owner's-clips paragraph, label them "synthetic songs (owner-requested)", and say that these songs are easier than recorded music.

**Limits of this spike.** Requirement 21.1 asks for a comparison on the sample clips and at least 2 clips that have audio. The sample pose JSON files have no audio. The design pass had no audio-bearing clip; task 2.26 (above) then ran both libraries on 5 synthetic songs and on the 2 audio tracks of the owner's MP4 clips. What is still missing is at least 2 real dance clips with a known tempo, which the owner is asked for and which will be added to the results above when they arrive. Audio beat detection is cuttable (cut order 4). If it is cut, `design.md` records that no Beat_Detector library was added (Requirement 21.4), and the interface and the file input are not built.

Sources: package metadata from the npm registry (`npm view`), and the `@audio/beat` README on [GitHub](https://github.com/audiojs/beat).

## Stage M1 detailed design: beat alignment

Stage M1 covers Requirements 9, 10, 12 to 23 and the M1 parts of Requirements 2, 3, 5 and 8. It builds in this order, which is also the order of dependency: types, motion estimator, beat grids, tempo-source chain, Working_BPM selection, time scaling, beat-phase term and search, then the panel.

### Data types (`src/tempo/tempoTypes.ts`)

```ts
type TempoSourceName = 'motion estimate' | 'audio' | 'manual' | 'none';

interface TempoEstimate {
  bpm: number;                 // 60..180 for motion and audio estimates
  beatTimes: number[];         // seconds, in Clip time, ascending
  accentPoints: number[];      // seconds, in Clip time, ascending
  source: Exclude<TempoSourceName, 'none'>;
  confidence: number;          // 0..1
}

interface ClipTempo {
  motion: TempoEstimate | null;
  audio: TempoEstimate | null;        // after confidence mapping
  manualBpm: number | null;           // 40..240, from tap or field
  chosenSource: TempoSourceName | 'auto';  // 'auto' follows the chain of Requirement 13
  octaveExponent: number;             // integer k; the x2 and /2 controls change k by +1 and -1
  beatOffsetMs: number;               // -500..500 in steps of 10
}

interface ClipTempoView {              // derived, never stored
  source: TempoSourceName;
  clipBpm: number | null;             // base bpm * 2^k
  beatTimes: number[];                // grid at clipBpm, shifted by beatOffsetMs
  confidence: number | null;
}

interface WorkingTempo {
  bpm: number | null;
  origin: 'auto' | 'override' | 'single-clip' | 'fallback' | 'none';
  scaleA: number;                      // Speed_Scale_A
  scaleB: number;
  totalScaling: number;
  derivedFrom: 'A' | 'B' | 'both' | 'user' | null;
  warning: 'out-of-range' | null;      // carries the computed scales for display
  fallbackReason: 'higher-confidence-clip' | 'override' | null;  // why `bpm` was chosen in the fallback (20.13)
  fallbackClip: 'A' | 'B' | null;      // the Clip whose Clip_BPM was used, when fallbackReason is 'higher-confidence-clip'
  offerBarBoundaryCut: boolean;
}
```

Constants (all in one file so the owner's open tolerances are single-line changes): `SPEED_SCALE_MIN = 0.85`, `SPEED_SCALE_MAX = 1.15`, `LOW_CONFIDENCE_THRESHOLD = 0.5`, `SCALING_TIE_MARGIN = 0.005`, `POSE_TERM_TOLERANCE = 0.10`, `TEMPO_TOLERANCE = 0.03`, `MANUAL_BPM_MIN = 40`, `MANUAL_BPM_MAX = 240`, `MOTION_BPM_MIN = 60`, `MOTION_BPM_MAX = 180`, `BEAT_OFFSET_LIMIT_MS = 500`.

### Motion tempo estimator and Confidence (`src/extract/motionTempo.ts`, Requirement 12)

`estimateMotionTempo(clip: Clip): TempoEstimate | null` implements the FUSED method of Spike 1.

1. **Signal (12.1, 12.5).** For each of the six joints (left and right hip, knee, wrist) compute the pelvis-relative speed between consecutive frames, times 30. Sum over joints. A frame pair where either frame has source `'unfilled'` is excluded: its value is set to the local mean (so it adds no spectrum), and it is not counted in autocorrelation sums. `'interpolated'` and `'detected'` frames count equally.
2. **Prepare.** 3-frame centred moving mean, minus 1-second centred moving mean, divided by standard deviation (value 1 when the deviation is 0, so a still Clip yields a flat score).
3. **Score (12.2).** For BPM from 60 to 180 in 0.5 steps compute ACFenh and COMB, min-max normalise each, multiply. Take local maxima, merge peaks within 6 percent, keep the highest. The result BPM is the highest peak, in 60 to 180.
4. **Beats and accents (12.3).** Beat times are the comb pulse train at the chosen BPM and the best phase, in seconds: `phase + n * 60 / bpm`. Accent_Points are the local maxima of the prepared signal that rise above 1 standard deviation and are at least 0.25 s apart, in seconds. (An Accent_Point may also be a sharp slowdown: the local minima of the speed signal that follow a peak by more than 1 standard deviation within 0.2 s. These are the "sharp slowdown" case of the glossary.)
5. **Confidence (12.4).** `0.5 * stability + 0.5 * margin` as in Spike 1, clamped to 0 to 1. The 5 sub-analyses reuse the same code on the joint subsets and sub-ranges.
6. **Determinism (12.6).** The function has no random input and no time dependence. Sorting uses a stable order with the lower BPM first on equal scores.
7. **Source (12.7).** The returned `source` is `'motion estimate'`.
8. **Too short or too still.** If the Clip has fewer than 90 usable frames (3 seconds), or the signal standard deviation is below 1e-6, the function returns `null`, and the chain of Requirement 13 moves on. This is a design decision: with fewer than 3 seconds there are fewer than 3 beats at the slowest tempo and the estimate is not meaningful.
9. **Not blocking (12.9).** The 6 analyses are `async`-chunked: the estimator yields to the event loop (`await new Promise(r => setTimeout(r))`) between analyses, and the spike measured 8 to 9 ms in total for 220 to 273 frames. Clips of 20 seconds (600 frames) scale as roughly 2.5 times the work, still far below 100 ms per chunk.

The estimator never reads audio and never uses a constant BPM (12.8).

### Beat grids, x2 and /2, offset (`src/tempo/beatGrid.ts`, Requirements 16.6, 17, 18)

- `gridAt(startSeconds, bpm, durationSeconds): number[]` gives a regular grid.
- `applyOctave(beatTimes, k)`: for `k > 0` insert the midpoint between each pair of beats `k` times (and extrapolate one half-interval after the last beat); for `k < 0` keep every `2^|k|`-th beat starting at the first. Because `k` is stored and the view is derived from the base estimate, pressing x2 then /2 returns the original BPM and beat times exactly (17.5). A press that would put `clipBpm` outside 40 to 240 is rejected and leaves `k` unchanged (17.4).
- `applyOffset(beatTimes, offsetMs)` adds `offsetMs / 1000` to every beat time (18.2). Accent_Points are shifted by the same offset.
- **Manual grid (16.6).** When the user sets a manual tempo and no beat times exist for the Clip, `gridAt` starts at the first Accent_Point, or at 0 when none exists. When an estimate with beat times exists, the manual grid starts at that estimate's first beat time, so tapping a corrected BPM keeps the visible phase. (Design decision; Requirement 16.6 states only the no-beats case.)

### Tap tempo and BPM field (`src/tempo/tapTempo.ts`, Requirement 16)

A pure state machine `tap(state, nowMs) -> state`:

- A tap more than 3000 ms after the previous tap resets the sequence to this one tap (16.3).
- With at least 4 taps, `bpm = round(60 / meanInterval, 1 decimal)` (16.2). With fewer than 4 taps no BPM is produced.
- The same machine is used by each Clip and by the pair-level button (16.7).
- `parseBpmField(text): { ok: true, bpm } | { ok: false, message }` rejects text that is not a finite number and values below 40 or above 240. The message names the field and the range "40 to 240" (16.5). A rejected entry leaves the previous value unchanged and the message stays until dismissed or a new action starts (5.6).
- The pair-level x2 and /2 controls multiply or divide the Working_BPM_Override by 2 under the 40 to 240 rule (17.7). A "Reset to automatic" control removes the override (16.8).

### Tempo-source chain and display (`src/tempo/tempoSource.ts`, `src/ui/tempoPanel.ts`, Requirements 9, 13)

`resolveClipTempo(ct: ClipTempo, hasUsableAudio: boolean): ClipTempoView` returns the Tempo_Source and the Clip_BPM.

Order (13.1): motion estimate, then audio, then manual, then none. The rules:

1. If `manualBpm` is set, the source is `manual` (13.6). A manual entry always wins, because the user typed it.
2. Else if `chosenSource` is `'audio'` and an audio estimate exists, the source is `audio` (13.3).
3. Else if the motion estimate exists and `chosenSource` is `'auto'` or `'motion estimate'`: if its confidence is at least 0.5 it is used. If its confidence is below 0.5 and an audio estimate exists, the audio estimate is used (13.4). If its confidence is below 0.5 and no audio estimate exists, the motion estimate is still used, a low-confidence message is shown and the manual controls are highlighted (13.5).
4. Else if an audio estimate exists, the source is `audio`.
5. Else the source is `none` (13.7) and no Beat_Phase_Term is applied.

The default is the motion estimate (13.2). The user can pick the source from a per-Clip selector with the options motion estimate, audio (enabled only when an audio estimate exists) and manual (enabled when a manual value exists). Clearing the manual BPM returns to automatic.

`clipBpm = baseBpm * 2^octaveExponent`, where `baseBpm` is the chosen estimate's BPM or `manualBpm`. For a manual Clip the x2 and /2 controls change the manual value by the same factor.

**Panel (9).** `tempoPanel.ts` shows, for each loaded Clip: Tempo_Source, Clip_BPM (suffix "estimate" for a motion estimate, 9.2), Confidence as a number and a bar, a low-confidence message when below 0.5, a message "no beat term is applied, current cut kept" for source `none` (9.3, 13.8), the controls (tap button, BPM field, x2, /2, Beat_Offset slider with a reset button, source selector), and a file input for a separate audio file when needed (15.1). For the pair it shows Working_BPM, whether it is "selected automatically" or "set by you" (9.1), Speed_Scale_A, Speed_Scale_B, Total_Scaling, the Clip the Working_BPM derives from (20.10) and the warning of 20.3 when present, followed by the fallback explanation of 20.13 (see "Fallback explanation" below). The panel re-renders from one function of `(ClipTempo A, ClipTempo B, override, hasAudio flags)`. Selection is O(candidates squared) with fewer than 10 candidates, so the update is synchronous and well within 200 ms (9.4, 20.11). Cut-point search is the only slow part and is debounced by 100 ms and shown as "updating cut".

All panel controls are native `<button>`, `<input>` and `<select>` elements with labels, so they are keyboard-operable with a visible focus ring (5.1). Failure messages go to one live-region element and persist until dismissed or a new action starts (5.6).

### Working_BPM selection (`src/tempo/workingBpm.ts`, Requirements 10, 13.9, 13.10, 16.7, 16.9, 20, 23.5, 23.8)

`selectWorkingBpm(a: ClipTempoView, b: ClipTempoView, override: number | null): WorkingTempo` is a pure, deterministic function.

**Definitions.**

- A Clip participates when its source is not `none`.
- `values(clip)` for a Clip with source `motion estimate` or `audio` is `{c, 2c, c/2}` restricted to `c` itself plus the alternatives that lie in 60 to 180. For a `manual` Clip it is `{c}` only (Candidate_Set definition). This also applies to the choice of tempo value in Speed_Scale: for a manual Clip the tempo value is Clip_BPM. This is a design interpretation, because the Speed_Scale glossary entry does not exclude manual Clips; it is chosen so that a user-fixed value is never silently halved or doubled.
- `tempoValue(clip, W)` is the element of `values(clip)` that minimises `|ln(W / v)|`.
- `scale(clip, W) = W / tempoValue(clip, W)`.
- `total(W) = |ln(scaleA)| + |ln(scaleB)|`.
- A candidate is *feasible* when both scales lie in `[0.85, 1.15]`.

**Algorithm.**

1. If an override exists:
   - If at least one Clip participates, compute scales for `W = override`. If both scales (a non-participating Clip counts as scale 1) are feasible, return them with `origin: 'override'`, `derivedFrom: 'user'` (16.9).
   - If not feasible, apply the fallback below with `bpm = override`.
   - If no Clip participates, return `bpm = override`, both scales 1, `origin: 'override'`.
2. If exactly one Clip participates (13.9): `bpm` = that Clip's Clip_BPM, both scales 1, `origin: 'single-clip'`, `derivedFrom` that Clip. The panel states that the Working_BPM comes from one Clip only.
3. If no Clip participates and there is no override (13.10): `bpm = null`, `origin: 'none'`.
4. Otherwise build the Candidate_Set as the union of `values(A)` and `values(B)`, removing duplicates that differ by less than 0.05 BPM. Each candidate records its origin set: the Clips whose `values` contain it and whether it equals that Clip's own Clip_BPM (an *exact* candidate) or is an alternative.
5. Compute scales and `total` for each candidate. Keep the feasible ones (20.2).
6. Let `best` be the smallest `total` among feasible candidates. The tie set is the feasible candidates with `total <= best + 0.005` (20.7). Pick from the tie set by this ordered rule:
   1. higher Confidence of the origin Clip (the maximum over the origin set),
   2. an exact candidate before an alternative,
   3. a candidate with Clip A in its origin set before one without,
   4. the lower BPM.
7. If the tie set is empty (no feasible candidate), apply the fallback (20.3): both scales 1, `warning: 'out-of-range'` carrying the computed Speed_Scale values of the nearest candidate and the range, `offerBarBoundaryCut: true`, `origin: 'fallback'`, and `bpm` equal to the override when there is one, otherwise the Clip_BPM of the higher-Confidence Clip (Clip A when equal). The result records `fallbackReason` (`'override'` or `'higher-confidence-clip'`) and `fallbackClip`, so the panel can state which Clip_BPM the Generated_Beat uses and why (20.13). Both fields are `null` outside the fallback.

**Why rule 2 of the tie-break exists.** If both Clips have the same Clip_BPM `c`, then `c`, `2c` and `c/2` (when in range) all have `total = 0`, because each Clip picks the tempo value equal to the candidate. Rule 1 does not separate them, so "exact before alternative" is needed to return `c` as Requirement 23.5 demands. Requirement 20.7 only says that a tie goes to the higher-Confidence Clip; the design adds the lower rules to make the function total and deterministic (20.12).

**Properties this gives** (carried into the Pass 2 Correctness Properties):

- Equal Clip_BPM within 60 to 180 gives `bpm == c` and both scales 1 (23.5).
- Every applied scale is in `[0.85, 1.15]` or exactly 1 in the fallback (10.1, 10.2, 23.8).
- The result depends only on the inputs (20.12), and swapping the order of two identical Clips returns the same BPM.
- Every returned BPM equals a Clip_BPM, an octave alternative of one, or the user override (20.9).

**Applied scales.** When `warning` is set, `scaleA = scaleB = 1` is what the rest of the app uses (10.2). The playback-rate range for clip audio and uploaded tracks uses the same 0.85 to 1.15 range (10.3), applied in Stage M3.

### Time scaling and the existing timeline (`src/blend/timeScale.ts`, `src/blend/blender.ts`, Requirements 8, 20.5, 20.6, 20.8)

**Convention.** `Speed_Scale s` is a playback-speed factor: `s = 1.1` plays the Clip 10 percent faster, so it has fewer output frames.

**`scaleClip(clip: Clip, s: number): Clip`.**

1. If `s === 1`, return the same `Clip` object. All existing behaviour and tests (A-with-A identity, A-with-B blending, the playback mapping) are unchanged when scales are 1.
2. The scaled Clip has `n' = floor((n - 1) / s) + 1` frames at the same 30 frames per second Sample_Rate (20.5).
3. Output frame `k` samples the source at the fractional index `p = k * s`. Let `i0 = floor(p)`, `i1 = min(i0 + 1, n - 1)`, `f = p - i0`. Every joint coordinate (`x`, `y`, `z`) and `hipScreen` is `lerp(frame[i0], frame[i1], f)`. This is linear resampling of the time axis only.
4. **Sources.** Output frame `k` is `'unfilled'` if either neighbouring source frame is `'unfilled'`. It is `'detected'` if both neighbours are `'detected'` and `|p - round(p)| < 0.25` (so the interpolated pose is close to a real pose). Otherwise it is `'interpolated'`. This keeps `boundaryFramesFilled` and the unfilled-frame rule of Requirement 10 of blend-test-page correct.
5. **Hip velocity (20.6).** The Root_Trajectory integrates per-frame hip velocity from the Clip it is given. The scaled Clip's per-frame hip displacement equals the source displacement over `s` source frames, that is `s` times the source velocity per frame, so the hip travels `s` times faster per second. No change to `rootTrajectory.ts` is needed, and the hip travel stays consistent with playback speed by construction. A test in M1 asserts this on a constant-velocity hip.
6. **Beat times and Accent_Points (20.8).** A beat at source time `t` seconds lands on output frame `t * 30 / s`. `toOutputFrames(times, s)` does this mapping. Beat times used for scaled Clips are those of the grid at the Clip's tempo value (for example the x2 grid when the tempo value is `2c`), so that both Clips' grids have an interval of `60 / W` seconds at the Working_BPM.

**Blender change (one optional argument).** The Blender takes Reference_Lengths from the median over Clip A's `'detected'` frames. After resampling, a scaled Clip A has fewer exact frames and slightly shortened interpolated bones, so Reference_Lengths from the scaled Clip could drift by a fraction of a percent. The constructor therefore gets an optional fourth argument `options?: { referenceClip?: Clip }`. When given, Reference_Lengths and the "has detected frames" check use `referenceClip` (the original, unscaled Clip A). When absent, the behaviour is identical to today. The M1 page passes the original Clip A.

**Invariants.**

- *A-with-A identity (8.1).* With both scales 1 the page passes the original Clips, so the Blender output equals today's output within Identity_Tolerance.
- *Constant bone lengths (8.2).* Every non-root joint in every Blend_Frame is placed as parent + direction times Reference_Length. Directions come from the resampled frames, lengths from the original Clip A. Bone lengths therefore equal the Reference_Lengths within Length_Tolerance for any scale, including 0.85 and 1.15.
- *Fit_Constraint.* The Cut_Point_Search and the Blender both run on the scaled Clips. All frame indices are indices into the scaled Clips, so `transitionStart + transitionLength <= scaledA.frames.length` and `bStart + transitionLength <= scaledB.frames.length` hold for every proposed cut. `satisfiesFitConstraint` is unchanged.
- *Finite coordinates.* Linear interpolation of finite values is finite, so `checkFinite` cannot newly fail.

**Output_Timeline and views.** `PlaybackState.length` is set from the Blender's output length, computed on the scaled Clips. `viewFrameIndexA` and `viewFrameIndexB` receive the scaled Clips, so the "Clip A" and "Clip B" panels show the tempo-matched Clips and stay in step with the blend. `setLength` already keeps the frame in range when the length changes.

**Interaction with Transition_Settings.** Transition_Settings are expressed in scaled frames: `transitionStart` and `bStart` index the scaled Clips, and `transitionLength` is a count of output frames (the same 3 to 90 bounds apply). When the Working_BPM, a Clip_BPM or a Speed_Scale changes:

- If the user has not edited the settings by hand, the Cut_Point_Search runs again on the new scaled Clips (20.11, 19, 22.3).
- If the user has edited them, they are re-mapped by source time: `newStart = round(oldStart * oldScaleA / newScaleA)`, `newBStart = round(oldBStart * oldScaleB / newScaleB)`, with `transitionLength` unchanged, then clamped so the Fit_Constraint holds. A one-line note tells the user that the cut was re-mapped.
- Beat times used by the Beat_Phase_Term move with the scale (20.8).

### Beat-phase term and pose-term tolerance (`src/extract/beatPhase.ts`, `src/extract/cutPointSearch.ts`, Requirement 19)

**Refactor of the search, behaviour kept.** `search(...)` in `cutPointSearch.ts` currently scores a pair `(a, b)` with `poseDistance + speedDistance` (the Pose_Terms) and runs the tiered logic (default 30 frames, then shorter lengths, filled boundary frames, search window then whole Clips). M1 changes it to take an `objective(a, b) => number | null` callback. The callback returns the score, or `null` when the pair is not eligible. The tier logic is untouched. `findCutPoint(clipA, clipB)` keeps its signature and calls the search with the pose-only objective, so every existing test and caller sees identical results. `score()` is split into an exported `poseTerms(clipA, clipB, a, b)` that returns `poseDistance + speedDistance`, so the page can display the Pose_Terms (19.7).

**Beat_Phase_Term (19.1, 19.2).** For a Clip with beat frames `F` (sorted, in scaled output frames) and interval `I = 60 * 30 / W` frames (the Working_BPM interval), define

`phase(f) = min_over_beats(|f - beat|) / (I / 2)`, clamped to `[0, 1]`.

`beatPhaseTerm(a, b) = BEAT_WEIGHT * (phaseA(a) + phaseB(b))`.

- It is 0 when `a` is on a beat of A and `b` is on a beat of B, and rises with the distance to the nearest beat of each, up to half an interval (19.2).
- `phaseA` and `phaseB` are precomputed once per Clip as arrays, so the term costs O(1) per pair.
- `BEAT_WEIGHT = BEAT_WEIGHT_RATIO * median(poseTerms over all eligible pairs)`, with `BEAT_WEIGHT_RATIO = 0.5` as the starting value. The Pose_Terms are in metres and metres per second, so a fixed weight would not be portable between Clips. The ratio is tuned during M1 on the three comparison pairs of Requirement 22 and recorded in `show-me/M1.md`.
- The panel also shows the two distances in milliseconds, which are easier to read than a score.

**Search with the tolerance (19.3 to 19.5).**

1. Run the pose-only search. This gives the Current_Cut and its Pose_Terms `P0`.
2. Run the beat-aware search with the objective: eligible only if `poseTerms(a, b) <= P0 * (1 + 0.10)`, score `poseTerms + beatPhaseTerm`. The Current_Cut is always eligible, so a result always exists. The Fit_Constraint, the unfilled-frame rule and the 3 to 90 length bounds come from the unchanged tier logic (19.3). Result: the Beat_Aware_Cut (19.4).
3. Run a third search with the unconstrained objective `poseTerms + beatPhaseTerm`. If its result has a lower beat term than the Beat_Aware_Cut but is rejected only by the pose tolerance, the page shows "Beat term not fully applied because it worsened the pose match." (19.5). If the Beat_Aware_Cut equals the Current_Cut, it is proposed and the message is shown only in this case.
4. The page shows the Beat_Phase_Term, the Pose_Terms, and the distance to the nearest beat in milliseconds for A and B (19.7).

**When it applies.** Only when both Clips have a Tempo_Source other than `none` (19.1). Otherwise the Current_Cut is proposed and the panel says so (9.3, 13.7, 13.8).

**Default proposal and restore (19.6, 22.3, 22.4).** A constant `BEAT_AWARE_DEFAULT: boolean` holds the Requirement 22 outcome. The page has a "Cut style" selector (beat-aware or current) and the restore control of blend-test-page 10.15 resets to the Beat_Aware_Cut when one exists, otherwise to the Current_Cut. The constant is set after the 3-pair judgement in M1: true if the beat-aware cut was judged better on at least 2 of 3 pairs.

**Beat_Offset (18.3).** Changing a Clip's offset shifts its beat frames, recomputes the phase arrays and re-runs steps 2 and 3. Reset restores 0 (18.4).

### Bar-boundary cut offer (`src/extract/beatPhase.ts`, Requirement 20.3, 20.4)

When `WorkingTempo.offerBarBoundaryCut` is true, the panel shows the warning (computed scales and the range 0.85 to 1.15) and a button "Cut on bar boundaries".

- A *bar boundary* of a Clip is every 4th beat of its grid, starting at the first beat (with 4 beats per bar). The first beat is the bar downbeat unless the user shifts it with the Beat_Offset. The motion signal cannot tell downbeat from other beats, so this is a stated assumption, and the offset is the correction.
- On acceptance, `findCutPoint` runs with an objective that is eligible only when `a` is within 0.5 frame of a bar boundary of A and `b` is within 0.5 frame of a bar boundary of B, scored by `poseTerms`. The Fit_Constraint and tier logic apply as for every search (20.4). Bar boundaries are rounded to the nearest frame, an error of at most 1/60 s, inside the Beat_Jump_Tolerance of 30 ms.
- If no pair qualifies (for example the Clips are shorter than 2 bars), the page says so and keeps the previous cut.
- Both Clips still play at Speed_Scale 1 in this mode. The Working_BPM is the fallback BPM of Requirement 20.3.

### Fallback explanation (`src/ui/tempoPanel.ts`, Requirements 20.13, 20.14)

`explainFallback(a: ClipTempoView, b: ClipTempoView, w: WorkingTempo): string | null` is a pure function that returns `null` unless `w.warning === 'out-of-range'`. It does not depend on whether the pair is the sample pair, so the same text appears for any pair that reaches the fallback and the sample pair is just the first case a user sees. The text has four parts, each built from live values:

1. **Why.** "The tempos of these clips cannot be matched within the allowed speed range of 0.85x to 1.15x." For the sample pair the sentence also names the two Clip_BPM values.
2. **Computed scales.** "The closest match needs {scaleA}x for Clip A and {scaleB}x for Clip B." These are the values carried in `warning`.
3. **What happens.** "Both clips play at their original speed." and the Bar_Boundary_Cut offer button (20.4).
4. **Which tempo the beat uses.** When `fallbackReason` is `'higher-confidence-clip'`: "The generated beat plays at {bpm} BPM, the tempo of Clip {fallbackClip}, because that estimate has the higher confidence ({confA} against {confB})." When it is `'override'`: "The generated beat plays at {bpm} BPM, the tempo you set." The panel also shows that the x2, /2, tap and BPM controls can change this.

The text goes into the panel's live region (5.6) and stays until the inputs change so that the fallback no longer applies.

**Show-me note (20.14).** `show-me/M1.md` carries a "Sample pair fallback" section with the same four parts written out for the sample pair, a table with the Clip_BPM and Confidence of both sample Clips as the app showed them, and the owner's decision in the owner's words: "keep the rule". The note says that the selection rule of Requirements 20.1 to 20.7 was not changed because of this result. The numbers in the note come from the running app, not from this document, because the estimator may be tuned during M1 and Clip B's Confidence is close to the threshold.

### Audio detection and the separate-audio-file fallback (`src/audio/audioBeat.ts`, Requirements 14, 15; cuttable cut order 4)

- **Usable_Audio.** After a video Clip loads, the page keeps the `File`. `decodeClipAudio(file)` reads it with `file.arrayBuffer()` (a local read, no network) and `AudioContext.decodeAudioData`. The Clip has Usable_Audio when the result has at least 1 second of samples (glossary). Sample Clips have no `File` and no audio, so they never reach this code (3.2).
- **Detection (14.1, 14.2).** The decoded channels are mixed to mono and passed to the `AudioBeatDetector` interface, `detect(samples, sampleRate) -> { bpm, beatTimes, confidence } | null`, implemented with `beatTrack` from `@audio/beat` inside a module Web Worker so the main thread is not blocked. Audio longer than 60 seconds is truncated to the first 60 seconds. Beat times are in Clip time on the assumption that the audio and video tracks start together.
- **Confidence mapping.** The raw confidence of `@audio/beat` was 0.43 to 0.49 on clean synthetic clicks (Spike 2), so it cannot be compared directly with 0.5. Task 2.26 measured the raw value on 5 synthetic songs (0.16 to 0.28) and on 2 real clips (0.06 and 0.09), so `raw / 0.5` would have put every song below the 0.5 threshold. The design maps `confidence = clamp(raw / AUDIO_CONFIDENCE_FULL, 0, 1)` with `AUDIO_CONFIDENCE_FULL = 0.3` (Spike 2, "Confidence calibration"); the constant is still provisional because only 2 real clips were measured and their true tempo is unknown. The motion and audio confidences are therefore comparable on a 0 to 1 scale only approximately; the panel shows which source each number comes from.
- **No BPM (14.4).** If the detector returns no BPM, the chain falls to the next source and the panel names the Clip.
- **Undecodable track (15.1, 5.2).** If decoding throws, the panel shows a message naming the Clip and the file, and a file input for a separate audio file appears for that Clip. A selected file that decodes is run through the same detector and becomes the audio estimate (15.2). If no file is chosen, or it fails to decode, the Clip stays on the motion estimate (15.3). An unsupported format shows the message of 5.3 naming the file and the formats the browser can decode.
- **Privacy (2.1, 2.2, 2.4).** The audio never leaves memory. The Existing_Network_Test is extended in M1 to load an audio file and run detection while asserting no request carries audio data.
- **Cut order 4.** If this feature is cut, `audioBeat.ts`, the detector dependency, the file inputs and the "audio" option in the source selector are not built, the chain becomes motion, manual, none, and `design.md` records that no Beat_Detector library was added (21.4).

### Show-me check and requirement mapping for M1

| Requirement | Where it is designed |
|---|---|
| 9.1 to 9.4 | Tempo panel, update path |
| 10.1 to 10.3 | Working_BPM selection, applied scales, audio rate range (M3) |
| 12.1 to 12.9 | Motion tempo estimator |
| 13.1 to 13.10 | Tempo-source chain, single-Clip rule in Working_BPM selection |
| 14.1 to 14.4, 15.1 to 15.3 | Audio detection and fallback |
| 16.1 to 16.9 | Tap tempo and BPM field, manual grid, pair-level override |
| 17.1 to 17.7 | Beat grids (exponent), controls |
| 18.1 to 18.4 | Beat grids (offset), search re-run |
| 19.1 to 19.7 | Beat-phase term and pose-term tolerance |
| 20.1 to 20.12 | Working_BPM selection, bar-boundary offer, time scaling |
| 21.1 to 21.4 | Spike 2 and its recorded limits |
| 22.1 to 22.4 | Default proposal constant and 3-pair comparison |
| 23.1 to 23.13 | Spike 1 Provisional_Count, selection properties, Show-me file |
| 8.1 to 8.4 | Time scaling invariants, Blender default unchanged |
| 3.1, 3.3, 3.4 | Sample flow runs the estimator and the selection with no Hand_Count |

The M1 Show_Me_Check (`show-me/M1.md`) records the screenshot or recording, the three-pair comparison of Requirement 22, the Provisional_Count table above with its labels, and the "Sample pair fallback" section described under "Fallback explanation" (the finding that the sample pair falls into the out-of-range fallback, the owner's decision to keep the rule, and the Clip_BPM and Confidence of both Clips).

## Components and Interfaces

The M1 component interfaces are specified in "Stage M1 detailed design" above (estimator, beat grids, tap tempo, tempo-source chain, Working_BPM selection, `scaleClip`, beat-phase term, cut search objective, audio detector interface, tempo panel). The component interfaces of Stages M2 to M5 are written in Pass 2.

## Data Models

The M1 data models are the TypeScript shapes in "Data types (`src/tempo/tempoTypes.ts`)" above. The data models of Stages M2 to M5 (figure style, comparison state, audio source state, recording state) and the consolidated model are written in Pass 2.

## Consistency fixes made in this pass

Two small corrections to Pass 1 text, made while writing Pass 2, are recorded here rather than silently:

1. In "Spike results", the sample-pair finding said a Working_BPM candidate scale of "about 1.41 or 0.71" is needed. That number is confirmed by this pass's Working_BPM table in "Risks and owner decisions" below (66.5 to 94.5 is a ratio of 1.42; 66.5 to 133 against 94.5 needs 0.71 the other way). No change to the numbers, only this cross-reference, because the Risks section depends on them and should not silently repeat a number that could drift.
2. In "Module layout for all stages", the table lists `src/ui/frankensteinFigure.ts` as extending `src/ui/canvasView.ts` and `src/ui/projection.ts`. This pass's Stage M2 design confirms and narrows that: the figure renderer calls `projectPose`, `keepInside` and `viewScale` from those two files unchanged, and adds its own drawing function rather than modifying `drawStickFigure`. No interface listed in Pass 1 needed to change.

No other Pass 1 content changes.

**Revision after the requirements update.** This design was edited to match the updated `requirements.md`: the sample-pair fallback explanation (20.13, 20.14), the equal-power crossfade (30.4), the recording format choice (34.2, 34.4 to 34.7) and the `v1.0.0` Release_Tag (39.2). Decisions 1, 5, 6 and 7 in "Risks and owner decisions" are marked decided. Decisions 2 to 4 are unchanged.

## Stage M2 detailed design: Frankenstein figure and comparison view

Stage M2 covers Requirements 24, 25, 26 and the M2 parts of Requirements 2, 5 and 8.

### Frankenstein figure renderer (`src/ui/frankensteinFigure.ts`, Requirements 24, 25)

**Reuse, not replacement.** The figure is drawn from the same projected joint positions as the Stick_Figure. `drawFrankensteinFigure` calls the existing, unchanged `projectPose` and `keepInside` (`src/ui/projection.ts`) and the existing `viewScale` (`src/ui/canvasView.ts`) to get the same `Record<JointName, Vec2>` that `drawStickFigure` uses, so the Follow_Camera, Drawing_Scale and Keep_Inside_Margin rules are identical by construction (24.6). No new pose data is read (24.1).

```ts
export type LimbSide = 'left' | 'right' | 'center';

export interface PatchStyle {
  fill: string;       // deterministic per Bone, see below
  stitchColor: string;
}

export function drawFrankensteinFigure(
  ctx: CanvasRenderingContext2D,
  pose: PoseFrame,
  area: DrawingArea,
  scale: number,
  unfilled: boolean,
  followCamera: boolean,
  blendWeight?: number,   // present only for the blend view inside the Transition_Window (24.7)
  label?: string,
): void;
```

**Patch panels per limb (24.1 to 24.3).**

1. Project and `keepInside` as above, giving `p: Record<JointName, Vec2>`.
2. For each Bone in `SKELETON_BONES`, classify it as `left`, `right` or `center` from its joint names (existing naming convention already distinguishes `leftKnee`/`rightKnee` etc.; the pelvis-spine-head chain is `center`).
3. Draw each Bone as a filled quadrilateral panel: the two bone endpoints offset perpendicular to the bone direction by a fixed half-width in pixels (proportional to `scale`, consistent with the existing line width scaling), instead of the single stroked line that `drawStickFigure` uses. This is the "limb panel" (24.1).
4. **Mismatched colours/patterns (24.3).** Left-side panels use a fill pattern, right-side panels use a different fill pattern, and centre panels use a third, neutral pattern. The two limb patterns are visually distinct patch "fabrics" (for example a diagonal hatch at two different angles, or two different flat patchwork colours from a small fixed palette), not randomly generated at paint time, so that the figure does not flicker between frames (determinism requirement below).
5. **Seams and stitches (24.2).** At every joint where two Bones meet, after the panels are drawn, a short dashed line ("stitches": 4 to 6 short perpendicular tick marks along a seam line) is drawn across the joint, on top of the panels. Where only one Bone meets a joint (wrist, ankle, head top), a half-seam (a stitched cap) is drawn at the panel's outer edge instead, so every joint shows a seam.
6. **Deterministic styling.** `patchStyleFor(bone: Bone, side: LimbSide): PatchStyle` is a pure function of the Bone's key (`boneKey`, already exported by `projection.ts`) and side — not of frame index, random numbers or blend weight — so the same Bone always gets the same colours across frames and across the three Comparison_View panels. This directly satisfies "deterministic per-limb colours/patterns so it does not flicker."
7. **Blend view patchwork source (24.7).** Inside the Transition_Window, `drawFrankensteinFigure` is called with `blendWeight` from the same Blend_Weight the Blender used for that frame (already available to the page, since it drives the interpolation). `patchStyleFor` is still used for the panel *pattern* (which fabric look), but the *source clip identity* of the panel (whether it is dressed as a Clip A patch or a Clip B patch) is chosen by `blendWeight < 0.5 ? 'A' : 'B'` per Bone, exactly as 24.7 states, and rendered as a one-bit tint difference layered on the deterministic pattern (for example a cooler tint for A, a warmer tint for B) so the mismatch is visible without the two patterns competing. Outside the Transition_Window there is only one source Clip, so this tint is not applied.
8. **Toggle (24.4, 24.5, 24.8).** `Figure_Style_Toggle` is a three-state value `FigureStyle = 'skeleton' | 'frankenstein' | 'stick'`, held in the page view-state alongside `followCamera` and read by the per-view draw call (see "Skeleton figure, depth cue and Follow-camera bounce" below for the cycle, default and label). Switching styles redraws from the already-held playback frame with no recompute of pose data, so the 100 ms redraw bound (24.5) is met by the same reasoning as any single-frame canvas redraw today. The default is `'skeleton'` (24.8, 43.4), stored as a page-level default rather than per-Clip state. The Frankenstein_Figure stays available as the second style (24.8).

**Originality (25).** The design decisions, to be restated in the M2 Show_Me_Check (25.4):

- Rounded head: the head is drawn as a filled circle/ellipse patch (no flat top), distinguishing it from the flat-topped head of the well-known studio character (25.2).
- No neck bolts: nothing is drawn at the neck beyond the seam/stitch treatment shared with every other joint (25.3).
- Generic patchwork, not a specific character: panel patterns are abstract (hatching or a small generic colour palette), there is no green skin tone, no visible scar pattern, and no flat forehead — these are called out explicitly as the avoided cues (25.1).

**Keyboard and messages (5.1, 5.6).** The Figure_Style_Toggle is a native `<button>` whose visible label and accessible name state the current style, with a visible focus ring, consistent with the rest of the panel controls from Stage M1.

**Existing invariants (8).** The renderer reads `pose`/`Clip` data but writes nothing back into it, and it runs after the Blender, Cut_Point_Search and time-scaling pipeline of Stage M1, so it cannot affect the Reference_Length, Fit_Constraint or A-with-A identity invariants of Requirement 8.

### Skeleton figure, depth cue and Follow-camera bounce (Requirement 43)

All of this is drawing only. It changes no Pose_Frame, no Blend_Frame, no Blender output, no Tempo_Estimate, no Working_BPM, no Speed_Scale and no cut result (43.18). The Frankenstein_Figure changes only by the depth cue and the vertical position (43.19, 24.6).

**Skeleton renderer (`src/ui/skeletonFigure.ts`, 43.1 to 43.3, 43.8).**

```ts
export function drawSkeletonFigure(
  ctx: CanvasRenderingContext2D,
  pose: PoseFrame,
  area: DrawingArea,
  scale: number,
  unfilled: boolean,
  followCamera: boolean,
  depth?: DepthCue,     // from the shared helper below; absent means no cue
  label?: string,
): void;
```

Like `drawFrankensteinFigure`, it calls `projectPose` and `keepInside` and draws only from the projected joints. Each part is built from them, with sizes proportional to `scale`:

- **Skull.** An ellipse centred between `neck` and `head`, with two eye-socket ellipses, a nose notch and a separate jaw shape below it.
- **Vertebrae.** About 12 small rounded blocks spaced evenly along `pelvis` to `spine` to `neck`, each rotated to the local spine direction and shrinking toward the neck.
- **Ribcage.** A set of curved rib arcs on each side, hung from `spine` and `neck` and spanning the `leftShoulder` to `rightShoulder` width, plus a sternum line.
- **Pelvis.** A butterfly-shaped bowl between `leftHip` and `rightHip`, joined to the lowest vertebra.
- **Long bones.** Each arm and leg Bone is a narrow shaft with a knob (two small circles) at each end. The width comes from `scale`.
- **Hands and feet.** A short fan of 3 thin finger bones at each `wrist` and a short foot bone with a small heel knob at each `ankle`, oriented along the lower bone's direction.

**Look.** Bone-white fill (about `#ece6d6`) with a dark outline (about `#2b2620`) on the light canvas. Everything is drawn with canvas paths. No image asset, no copied artwork, no studio character. The M2 Show_Me_Check lists these choices (43.3).

**Shared depth helper (`src/ui/projection.ts`, 43.9 to 43.17).** One pure function serves all three renderers, so their depth behaviour cannot drift.

```ts
export interface DepthCue {
  order: Bone[];                       // painter's order, furthest first
  widthMul: Record<string, number>;    // by boneKey, 0.6 (furthest) to 1.0 (nearest)
  darken: Record<string, number>;      // by boneKey, 0 (nearest) to 0.4 (furthest)
}

export function smoothedDepth(frames: PoseFrame[], sources: FrameSource[], i: number, joint: JointName): number;
export function computeDepthCue(
  frames: PoseFrame[], sources: FrameSource[], i: number, previous?: DepthCue,
): DepthCue;
```

- **Smoothed_Depth.** World z of the joint minus the pelvis z, averaged over the 5 frames centred on `i` of the same view. `unfilled` frames are left out of the average, and the remaining frames are averaged (43.17). The result is clamped to plus or minus 0.5 m (43.16).
- **Bone depth.** The mean Smoothed_Depth of the Bone's two joints. `t = (depth + 0.5) / 1.0`, so `t = 0` is nearest if a smaller z is nearer.
- **Order.** Sort Bones by depth, largest first, so nearer Bones are drawn last and on top. Ties keep the order of `SKELETON_BONES` (stable sort, 43.9).
- **Width and darkening.** `widthMul = 1.0 - 0.4 * t` and `darken = 0.4 * t`, both linear. When `previous` is given, `widthMul` moves by at most 0.1 from the previous frame's value (43.16). A scrub or a jump passes no `previous`, so the result stays a pure function of the frame index.
- **x and y.** The helper reads only z. No joint x or y changes (43.14). It has no random input and no clock input (43.15).
- **Sign of world z.** The convention that a smaller world z is nearer the camera is taken from the requirements (glossary, Depth_Cue). The MediaPipe world z sign is checked against `public/samples/b.json` during implementation: take a frame where the dancer reaches an arm toward the camera and confirm that its z is smaller than the pelvis z. If it is the other way round, only the sign in the `t` formula changes, and the result is recorded in `show-me/M2.md`.
- **Use by the renderers.** Each renderer draws Bones in `order`, multiplies its Bone width by `widthMul`, and mixes the Bone colour toward black by `darken`. The Skeleton_Figure applies the cue per limb Bone and to the vertebrae and ribs of its trunk Bone, and the Frankenstein_Figure and Stick_Figure apply it per Bone.

**Follow-camera vertical offset (43.10 to 43.13, 43.18).** `figureAnchor` keeps the horizontal centre. With Follow_Camera on, the vertical anchor becomes `area.heightPx * (0.5 + hipBounce)`, where `hipBounce = hipScreen.y - medianHipY`, with `hipScreen.y` normalised and scaled the same way as with Follow_Camera off (normalised y times the Drawing_Area height). `medianHipY` is the median of `hipScreen.y` over the non-`unfilled` frames of the view, computed once when the Clips, Transition_Settings or Speed_Scale values change, with one value for each of the A, B and blend views (43.13). `keepInside` still runs after the offset, so every joint stays inside the Keep_Inside_Margin (43.11). With Follow_Camera off nothing changes (43.12). The existing `figureAnchor` signature gains an optional `hipBounce = 0` argument, so existing callers and tests keep their results.

**Three-state toggle (`src/ui/blendPage.ts`, 24.4, 43.4 to 43.7).** The page holds `figureStyle: FigureStyle`, initially `'skeleton'`. The toggle button cycles `skeleton`, `frankenstein`, `stick`, then `skeleton`. Its label reads "Figure: Skeleton", "Figure: Frankenstein" or "Figure: Stick figure". Pressing it sets one value and redraws the A, B and blend views and every Comparison_View panel from their current frames. Playback state, position, Transition_Settings and Audio_Source are not touched (43.7).

### Comparison view (`src/ui/comparisonView.ts`, Requirement 26, cuttable cut order 3)

**Plain_Interpolation, defined precisely.** `Plain_Interpolation` is the output of the existing, unmodified `Blender` (`src/blend/blender.ts`) called with:

- Clip A and Clip B **unscaled** (`Speed_Scale` 1 for both — the inputs as loaded, before `scaleClip` from Stage M1 is applied), and
- the `Current_Cut` `TransitionSettings` (the pose-only proposal from `findCutPoint`/`poseTerms`, with no Beat_Phase_Term — see Stage M1, "Beat-phase term and pose-term tolerance").

This matches the glossary definition exactly ("the output produced by the Blender with the Current_Cut Transition_Settings and no tempo scaling") and reuses the Stage M1 split of `cutPointSearch.ts` (the pose-only objective is already exposed as `findCutPoint`'s existing behaviour, unchanged by M1). No new blending code is needed for this view; it is a specific set of arguments to the existing Blender.

`Hard_Cut` is not a Blender call: it is Clip A's frames `[0, transitionStart)` of the Current_Cut followed directly by Clip B's frames `[bStart, end)`, with no interpolation, drawn with the Stage M1/M2 figure renderer like any other Clip frame sequence.

The beat-aware blend view is the Blender run on the Stage M1 scaled Clips with the `Beat_Aware_Cut` Transition_Settings (or the Current_Cut, labelled accordingly per 26.8, when no Tempo_Source applies).

```ts
export interface ComparisonViews {
  hardCut: PoseFrame[];        // length = (transitionStart) + (clipB.frames.length - bStart)
  plainInterpolation: Clip;    // Blender output, unscaled inputs, Current_Cut
  beatAwareBlend: Clip;        // Blender output, scaled inputs, Beat_Aware_Cut (or Current_Cut)
}

export function buildComparisonViews(
  clipA: Clip, clipB: Clip,
  currentCut: TransitionSettings,
  beatAwareCut: TransitionSettings | null,   // null when no Tempo_Source applies (26.8)
  scaled: { a: Clip; b: Clip; cut: TransitionSettings } | null,
): ComparisonViews;
```

**One Master_Control driving three views in sync (26.3 to 26.7).** The three views are built once (pure data, Requirement 26.1/26.2 handled by three labelled `<canvas>` elements side by side). A single `PlaybackState` (the existing `src/ui/playback.ts`, unmodified) is created with `length = max(hardCut.length, plainInterpolation.frames.length, beatAwareBlend.frames.length)` (26.6). On each animation tick, the same `state.frame` indexes all three views:

- For a view shorter than `length`, the drawn frame is `Math.min(state.frame, view.length - 1)` — i.e. it holds its last frame once exhausted (26.6), exactly the existing `viewFrameIndexA`-style clamp pattern, reused rather than reinvented.
- Play, pause and scrub call the existing `play`, `pause`, `scrub` functions on the one shared state; all three canvases re-render from that one `state.frame`, so the cross-view frame difference is 0 by construction, comfortably inside the "at most 1 frame" bound (26.5).
- When `state.frame` reaches `length - 1`, `advance` already pauses (existing `playback.ts` behaviour), satisfying 26.7 with no new code.

**No Tempo_Source case (26.8).** When `beatAwareCut` is `null`, `buildComparisonViews` uses `currentCut` for the third view too, and the page labels that panel "Beat-aware blend (no beat term — current cut)".

**Cut order 3.** If cut, `comparisonView.ts` and its page wiring are not built; the single blend view from Stage M1 is the only view shown, and `design.md`'s Stage M2 requirement-mapping table below records the cut.

### Show-me check and requirement mapping for M2

| Requirement | Where it is designed |
|---|---|
| 24.1 to 24.8 | Frankenstein figure renderer |
| 25.1 to 25.4 | Originality decisions, recorded in show-me/M2.md |
| 26.1 to 26.8 | Comparison view, Plain_Interpolation definition, shared PlaybackState |
| 43.1 to 43.19 | Skeleton figure, shared depth helper, Follow-camera vertical offset, three-state toggle |
| 2, 5, 8 (M2 parts) | No new network calls, keyboard-operable toggle, renderer is read-only over Clip data |

## Stage M3 detailed design: audio crossfade

Stage M3 covers Requirements 27 to 32 and the M3 parts of Requirements 2, 5, 9, 10.

### Audio source choice (`src/audio/audioSource.ts`, Requirement 27)

```ts
export type AudioSourceName = 'clip audio' | 'uploaded track' | 'generated beat';

export interface AudioSourceState {
  active: AudioSourceName;
  available: AudioSourceName[];   // 'clip audio' / 'uploaded track' present only when Requirement 30 is not cut and Usable_Audio exists
}

export function selectAudioSource(
  state: AudioSourceState, requested: AudioSourceName, clipAHasAudio: boolean, clipBHasAudio: boolean,
): { state: AudioSourceState; rejected: boolean; message?: string };
```

One source is active at a time (27.2). The default is `'generated beat'` for the sample pair and for any pair where a Clip lacks Usable_Audio (27.3). When Requirement 30 (clip/uploaded audio crossfade) is cut, `available` never contains `'clip audio'` or `'uploaded track'`, so the selector UI only offers the Generated_Beat (27.4). Switching source stops the previous Web Audio graph node(s) and starts the new one at the same transport position, inside the 200 ms bound (27.5) — both the generated-beat scheduler and the crossfade player expose a `seekTo(seconds)` that the source switch calls before starting. The active source is displayed as plain text next to the selector (27.6). Choosing `'clip audio'` when either Clip lacks Usable_Audio is rejected with a message naming the Clip, and the previous source stays active (27.7).

### Generated drum loop (`src/audio/generatedBeat.ts`, `src/audio/beatSchedule.ts`, Requirements 28, 29, 31)

**Synthesis, oscillators and noise only (28.1, 28.2, 28.6).**

- **Kick:** one `OscillatorNode` (sine), frequency envelope 150 Hz → 50 Hz over 80 ms, amplitude envelope 1 → 0 over 150 ms (both via `AudioParam.exponentialRampToValueAtTime`), routed through a `GainNode`.
- **Clap:** a short burst of white noise from an `AudioBufferSourceNode` fed by a buffer of `Math.random()` samples generated once at startup (not loaded from a file — satisfies "no audio samples" 28.2/28.6), band-passed with a `BiquadFilterNode` (bandpass, ~1200 Hz), amplitude envelope with 3 quick decaying repeats 10 ms apart to mimic a hand clap's comb-like transient.
- **Hi-hat:** a shorter white-noise burst (same buffer, different envelope: 1 → 0 over 30 ms) through a highpass `BiquadFilterNode` (~7000 Hz).

No `<audio>` element, no fetched or bundled sample file is used anywhere in this module (28.6); the only "file" involved is the single procedurally generated noise buffer created at runtime in memory.

**Lookahead scheduler (28.3, 28.7, 28.8, 31).** A standard Web Audio lookahead-scheduler pattern (the same approach documented for browser drum machines): a `setInterval` (or `AudioWorklet` message) tick every 25 ms checks `audioContext.currentTime` and schedules any beat whose event time falls within the next 100 ms window, calling `oscillator.start(when)` / `bufferSource.start(when)` with sample-accurate `when` values rather than relying on the timer's own accuracy. This keeps the Generated_Beat's actual timing accurate to the Web Audio clock regardless of main-thread jitter, which is what makes the Backing_Beat_Tolerance (1 percent, 28.3) and the Beat_Jump_Tolerance (30 ms, Requirement 32) achievable.

```ts
export interface BeatEvent {
  timeSeconds: number;          // on the Output_Timeline, already through Speed_Scale and Beat_Offset (28.7)
  kind: 'kick' | 'clap' | 'hihat' | 'accent-kick';
}

export function buildBeatSchedule(
  workingBpm: number,
  clipABeatTimesOutput: number[],   // beat times of Clip A, already mapped to output time by Stage M1's toOutputFrames/scale math
  clipBBeatTimesOutput: number[],
  transitionWindow: { startSeconds: number; endSeconds: number },
  totalLengthSeconds: number,
  accentPoints?: { a: number[]; b: number[] },  // Requirement 29, cuttable cut order 2
): BeatEvent[];

export function startGeneratedBeat(
  ctx: AudioContext, schedule: BeatEvent[], startAtSeconds: number,
): { stop(): void; seekTo(seconds: number): void };
```

`buildBeatSchedule` places a regular kick/clap/hi-hat pattern (kick on every beat, clap on beats 2 and 4 of a 4-beat bar, hi-hat on every half-beat) at the Working_BPM interval across the whole Output_Timeline — before, inside and after the Transition_Window — with **no tempo ramp inside the window** (31.2): the function computes one constant `beatIntervalSeconds = 60 / workingBpm` and lays down a single regular grid from the first beat of Clip A at or after time 0 (28.7) to the end of the timeline, independent of the Transition_Window boundaries. This directly realises Requirement 31.1 to 31.3 — the window is not special-cased in the schedule, it is special-cased only in *which* Accent_Points apply (29.1: Clip A's accents before the window, Clip B's after).

**Accents on movement accents (29, cuttable cut order 2).** When `accentPoints` is supplied and accent placement is enabled, `buildBeatSchedule` adds an `'accent-kick'` event at each Accent_Point of Clip A that falls before the Transition_Window and each Accent_Point of Clip B that falls after it (29.1), snapped to within 50 ms of the true Accent_Point time by construction (the event time *is* the Accent_Point time, mapped through the same `toOutputFrames`/scale function Stage M1 already uses for beat times — so the 50 ms bound (29.2) is met exactly, not approximately). A toggle control (29.3) is a plain boolean passed into `buildBeatSchedule`; when off, or when the feature is cut, only the regular grid plays (29.4).

**No Working_BPM (28.9).** `startGeneratedBeat` is never called when `workingBpm` is `null`; the page shows the message asking the user to set a tempo via the Stage M1 manual controls.

**Pause/resume in phase (28.8).** `stop()` cancels all not-yet-started scheduled nodes and clears the scheduler tick (within the 100 ms bound, since the tick granularity is 25 ms). `seekTo` is used by both pause/resume and by source switching; it discards the old `BeatEvent[]` playback head and recomputes which upcoming events to schedule from the new transport position, so resuming after a pause re-enters the same regular grid in phase rather than restarting the grid at 0.

**Changing Working_BPM mid-playback (31.4).** The page rebuilds `BeatEvent[]` with `buildBeatSchedule` at the new `workingBpm` and calls `seekTo(currentPositionSeconds)` on the running scheduler; because the grid is anchored to Clip A's first beat at/after time 0 rather than to a phase accumulator, the next event after the seek point is already at the new tempo, in phase with the playback position, with no audible double-trigger (the old schedule's not-yet-fired events are cancelled first).

**Display (31.5).** The tempo panel (Stage M1) is extended with one line showing the Working_BPM "generated beat plays at," reusing the existing `WorkingTempo.bpm` value — no new state.

**Verification approach without code.** `buildBeatSchedule` is a pure function of numbers and arrays (no `AudioContext`), so its timing (interval spacing, window-boundary accent split, absence of any ramp term) is checked by inspecting the returned `BeatEvent[]` array directly — no real-time playback needed. `startGeneratedBeat`'s *scheduling accuracy* is checked by running the oscillator/buffer graph inside an `OfflineAudioContext`, rendering to a buffer, and locating the envelope attacks (e.g. first sample where the rendered amplitude crosses a threshold) to confirm they land at the scheduled `when` times within sub-millisecond resolution — this is the standard way to test Web Audio timing deterministically, since `OfflineAudioContext` renders faster than real time and is time-exact. No audio sample asset is loaded in either check, which also doubles as evidence for 28.2/28.6.

### Clip audio and uploaded-track crossfade (`src/audio/crossfade.ts`, Requirement 30, cuttable cut order 4)

**Tempo matching via `playbackRate` (30.3).** Each `HTMLMediaElement`/`AudioBufferSourceNode` playing Clip A's or Clip B's audio has its `playbackRate` (or `AudioBufferSourceNode.playbackRate` param) set to `Speed_Scale_A` / `Speed_Scale_B` from Stage M1's `WorkingTempo`, so both audio tracks reach the Working_BPM at the cut — the same scale already computed for the visual time-scaling, reused rather than recomputed (consistency with Requirement 20).

**Equal-power crossfade (30.4).** Requirement 30.4 asks for an equal-power crossfade: `gainA` is 1 and `gainB` is 0 at the start of the Transition_Window, `gainA` is 0 and `gainB` is 1 at the end, and `gainA² + gainB²` stays between 0.9 and 1.1 at every frame. The two audio tracks are uncorrelated, so their power adds, and a constant combined power keeps the perceived loudness steady through the cut. A linear ramp (`gainA = 1 - t`) would fall to a combined power of 0.5 at the midpoint, a dip of about 3 dB, so it is not used. For a normalised crossfade position `t` in `[0, 1]` across the Transition_Window:

`gainA(t) = cos(t * π / 2)`, `gainB(t) = sin(t * π / 2)`.

Because `cos² + sin² ≡ 1`, the combined power is exactly 1 (within floating-point rounding) at every `t`, which is inside the 0.9 to 1.1 band with a wide margin. The owner decided to relax the earlier wording of 30.4, which bounded the sum `gainA + gainB`. The equal-power law could not meet that bound, because its sum peaks at √2 ≈ 1.41 at the midpoint. The requirement now bounds the power, and the design uses the cos/sin law.

```ts
export function crossfadeGains(tNormalized: number): { gainA: number; gainB: number } {
  const t = Math.min(1, Math.max(0, tNormalized));
  return { gainA: Math.cos(t * Math.PI / 2), gainB: Math.sin(t * Math.PI / 2) };
}
```

Each `GainNode.gain.value` (or `.linearRampToValueAtTime`) is driven by `crossfadeGains(t)` recomputed every animation frame from `(playbackPositionSeconds - windowStartSeconds) / windowDurationSeconds` (30.1). The same function and the same `playbackRate` values serve the uploaded-track case (30.2), which only changes where the two `AudioBufferSourceNode`s get their buffers from (decoded clip `File`s vs. two user-selected files).

**Out-of-range fallback (30.5).** When `WorkingTempo.warning === 'out-of-range'` (Stage M1), both `playbackRate`s are forced to 1, mirroring the visual Speed_Scale fallback exactly (reuses the same `WorkingTempo` value, no separate flag).

### No beat-jump at the cut (Requirement 32)

For the Generated_Beat (32.1): because `buildBeatSchedule` lays one regular grid at `beatIntervalSeconds = 60 / workingBpm` across the entire timeline with no window-boundary special case (see above), the gap between the last scheduled beat before the Transition_Window ends and the first after it is, by construction, as close to `beatIntervalSeconds` as the grid's own rounding — well inside the 30 ms Beat_Jump_Tolerance. The automated check (32.3) is exactly this: call `buildBeatSchedule` for the sample pair, find the scheduled kick events immediately before and after `transitionWindow.endSeconds`, and assert `|gap - beatIntervalSeconds| <= 0.03`. This needs no `AudioContext` — it is a pure array check, consistent with "pure scheduler test" in the ask.

For clip/uploaded audio (32.2): the crossfade keeps both tracks' own beat grids (from their respective Tempo_Estimates, each already scaled by its own `playbackRate` and shifted by its own `Beat_Offset`) running simultaneously through the window; Requirement 32.2's bound is a property of the Stage M1 Working_BPM selection (both Clips land within the Speed_Scale_Range of the same Working_BPM) rather than new crossfade code, so no additional scheduling logic is needed here beyond what Stage M1 and the `playbackRate` wiring above already provide. The M3 Show_Me_Check (32.4) adds the listening judgement for both sources, which is a manual check, not automatable.

### Show-me check and requirement mapping for M3

| Requirement | Where it is designed |
|---|---|
| 27.1 to 27.7 | Audio source selector |
| 28.1 to 28.9 | Generated beat synthesis, lookahead scheduler |
| 29.1 to 29.4 | Accent placement (cuttable 2) |
| 30.1 to 30.5 | Crossfade, playbackRate tempo matching (cuttable 4) |
| 31.1 to 31.5 | Constant-tempo grid through the cut, display |
| 32.1 to 32.4 | Beat-jump check, pure scheduler test, listening judgement |

## Stage M4 detailed design: share video

Stage M4 covers Requirements 33 to 36 (all cuttable cut order 1) and the M4 parts of Requirement 2.

### Recorder (`src/share/recorder.ts`)

**Capture graph.** `canvas.captureStream(30)` (the blend view's canvas, 30 fps to match the Sample_Rate) gives a `MediaStream` with one video track. Audio is captured by routing the active `AudioSourceName`'s final mix into one `MediaStreamAudioDestinationNode` (fed by the same `GainNode`s/oscillators already built for Stage M3, or by a single `GainNode` carrying the Generated_Beat), whose `.stream` gives one audio track. `new MediaStream([...videoStream.getVideoTracks(), ...destStream.getAudioTracks()])` is passed to `MediaRecorder`, giving the single combined-track Recording required by 36.1.

```ts
export interface RecorderHandle {
  start(): void;
  cancel(): void;             // discards (33.7)
  onProgress(cb: (elapsedMs: number, maxMs: number) => void): void;
  onComplete(cb: (blob: Blob, mimeType: string) => void): void;
  onError(cb: (message: string) => void): void;
}

export function createRecorder(
  canvas: HTMLCanvasElement, audioDestination: MediaStreamAudioDestinationNode, mimeType: string,
): RecorderHandle;
```

**Playback drive and length cap (33.2, 33.3).** Pressing record restarts the Output_Timeline's `PlaybackState` at frame 0 and calls `play()`; a `setTimeout` at `Math.min(outputLengthSeconds, 20) * 1000` calls `mediaRecorder.stop()`. Progress (33.4) is the elapsed `audioContext.currentTime` delta since start, shown as `elapsedMs / maxMs` against the lesser of the Output_Timeline length and 20 s.

**Controls disabled while recording (33.9).** A single boolean `recording` in page state disables the Transition_Settings controls (the existing sliders/drag handles from blend-test-page and the Stage M1 tempo panel's cut-affecting controls) and the recording-format picker of Requirement 34.4, until the recording ends; this is a read of existing control state, not new control logic.

**Cancel and failure (33.7, 33.8, 5.4).** `cancel()` calls `mediaRecorder.stop()` with a flag that discards the completed blob instead of emitting it. `mediaRecorder.onerror` is wired to the Requirement 5.4 message channel with the browser-reported `event.error.message`, and playback is left running/usable (not torn down) because the recorder is a tap off the existing canvas/audio graph, not an owner of it.

### Format choice and report (Requirement 34)

```ts
export type Container = 'WebM' | 'MP4';

export interface RecordingFormat {
  container: Container;
  extension: 'webm' | 'mp4';
  mimeType: string;          // the first supported candidate for this container
}

const CANDIDATES: Record<Container, { extension: 'webm' | 'mp4'; mimeTypes: string[] }> = {
  WebM: { extension: 'webm', mimeTypes: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] },
  MP4:  { extension: 'mp4',  mimeTypes: ['video/mp4;codecs=h264,aac', 'video/mp4'] },
};

// 34.2: WebM first when present, then MP4. Empty array means nothing can be recorded (35.2).
export function supportedRecordingFormats(
  isTypeSupported: (t: string) => boolean = (t) => MediaRecorder.isTypeSupported(t),
): RecordingFormat[];

export interface FormatChoice {
  formats: RecordingFormat[];
  showPicker: boolean;       // true only when both WebM and MP4 are supported (34.4)
  selected: RecordingFormat | null;   // WebM when available, otherwise the only format (34.4, 34.6)
  note: string | null;       // the MP4 note of 34.5, only when showPicker is true
}

export function formatChoice(formats: RecordingFormat[], userPick?: Container): FormatChoice;
```

`supportedRecordingFormats` queries `MediaRecorder.isTypeSupported` for each candidate (34.2). `formatChoice` is a pure function of the supported list and the user's pick.

- **Both supported (34.4, 34.5).** The page shows a "Recording format" control, a native radio group (WebM, MP4) that is keyboard-operable with a visible focus ring (5.1). WebM is selected by default. Under the control the page shows the note "MP4 is the better choice for uploading to TikTok or playing on an iPhone." The control is disabled while a Recording is in progress, so the produced format cannot change mid-run.
- **One supported (34.6).** No picker is shown. The page uses that format and displays a line such as "Recording format: WebM (the only format this browser can record)".
- **None supported (35.2).** `selected` is `null` and the record control is hidden (see Requirement 35 below).

The `mimeType` of the selected format is passed to `createRecorder`.

**Format report (34.1, 34.3, 34.7).** When `onComplete` fires, the page takes the container that the browser actually produced from the `mimeType` that `MediaRecorder` reports (`recorder.mimeType`, the same string passed to `onComplete`), maps it to `'WebM'` or `'MP4'`, and displays it ("Recorded as WebM"). The download file name takes its extension from that produced container, e.g. `mashup.mp4` or `mashup.webm`. Requirement 34.7 says the produced format matches the chosen format. If the two differ (a browser that accepts a type in `isTypeSupported` and then records another), the page shows both, "You chose MP4; the browser produced WebM", and names the file by what was produced. The check is a single string comparison and needs no extra state.

**Rationale for the defaults.** WebM is the default because owner decision Open Question 10 asks for both options with WebM first, and WebM plays in the browser tab in Chrome, Edge and Firefox. The note about MP4 stays visible because MP4 is the format that TikTok and the iPhone handle best. Safari records MP4 only, so on Safari the picker is not shown and MP4 is used under the single-format rule.

### Hidden control when unsupported (Requirement 35)

```ts
export function recordingSupportStatus(
  hasMediaRecorder = typeof MediaRecorder !== 'undefined',
  hasCaptureStream = typeof HTMLCanvasElement.prototype.captureStream === 'function',
  getFormats = supportedRecordingFormats,
): { supported: true; formats: RecordingFormat[] } | { supported: false; message: string };
```

If `MediaRecorder` or `captureStream` is missing, the record control is not rendered at all and a message explains that recording is not supported in this browser (35.1). If both exist but `supportedRecordingFormats()` returns an empty list (neither WebM nor MP4 is supported), the control is likewise hidden with a message naming the missing formats "WebM and MP4" (35.2). This check runs once at page load/mount, alongside the existing feature-detection pattern already used for MediaPipe/WASM loading in `modelCheck.ts`.

### Recording contains video and audio (Requirement 36)

The combined-track `MediaStream` construction above guarantees one video and one audio track are fed into `MediaRecorder` (36.1) by construction, but Requirement 36.3 asks for a post-hoc verification, which the design performs after `onComplete` fires, for whichever container the browser produced (WebM or MP4). Browsers offer no direct way to list the tracks of a finished `Blob`, so the check uses proxies: (a) load the `Blob` into a hidden `<video>` element and check `video.videoWidth > 0` (a decodable video track) and that `video.duration` is within 0.5 s of the capped length (36.2); (b) call `AudioContext.decodeAudioData` on the same bytes and check that it yields a non-empty buffer (an audio track exists). If either check fails, the message of 36.3 names the missing track and the download link is withheld. If the browser cannot decode the produced container for the check, the page shows that the check could not run, instead of reporting a missing track. The M4 Show_Me_Check (36.4) additionally records a manual play-through in a clean browser profile, which is the only way to confirm *audible, in-sync* playback rather than just track presence.

### Show-me check and requirement mapping for M4

| Requirement | Where it is designed |
|---|---|
| 33.1 to 33.9 | Recorder capture graph, length cap, progress, cancel, error |
| 34.1 to 34.7 | Format choice (picker only when both formats are supported, WebM default, MP4 note), single-format case, produced-format report |
| 35.1 to 35.2 | Support detection, hidden control and message |
| 36.1 to 36.4 | Combined-track construction, post-hoc verification, show-me play-through |

## Stage M5 detailed design: packaging

Stage M5 covers Requirements 37 to 41, all Must, plus Requirement 7 and 42 (tracked here because they gate the final submission check even though they are "All stages" requirements).

### README (Requirement 37)

The README is a plain markdown file at the repository root (not inside `.kiro`) containing, in this order: setup steps `npm install`, `npm run fetch-model`, `npm start` (37.1); a short paragraph on how Kiro was used (spec-driven workflow, this `design.md`, the spike process) (37.2); the working GitHub Pages URL of the Judged_App (37.3, filled in once Stage M5 runs the check below); an MIT licence statement (37.4); and a privacy statement that no video, audio or landmark data leaves the device (37.5), phrased consistently with Requirement 2's language so the two documents do not drift.

### Clean-browser check of the Pages URL (Requirement 38)

A manual checklist step, recorded in `show-me/M5.md`: open the deployed URL in a fresh browser profile (no extensions, no cached service worker), confirm the page loads (38.1, 38.2), press the Sample_Button and confirm the sample pair loads, the blend plays and the Generated_Beat is audible (38.3), and confirm the model file, WASM files and sample clip JSON all load with same-origin requests (checked via the browser's network panel, same method blend-test-page Requirement 17.11 already uses) (38.4). No new code; this reuses the existing deploy pipeline and the existing same-origin hosting of `public/mediapipe` and `public/samples`.

### Merge flow under the release approach (Requirement 39)

As stated in Pass 1's "Release approach": stage branches merge into `dev` by pull request throughout M1 to M4. Stage M5 is where `dev` merges into `main` by pull request (39.1) — but, consistent with the release approach, **this merge happens only on the owner's explicit go-ahead**, not automatically "when M5's checklist is done," because merging to `main` redeploys the Judged_App immediately. The Release_Tag is created on that merge commit (39.2), no later than Friday 4 December 2026, 2:00 PM PT (39.3), and `main` receives no further commits after that point (39.4). Open Question 12 (the tag's exact name) is answered: the owner chose `v1.0.0`, and Requirement 39.2 names it.

### Closing task 8 of the existing spec (Requirement 40)

Once the Requirement 38 clean-browser check passes, task 8 of `.kiro/specs/posecraft-blend-test-page/tasks.md` (the "page works" checkpoint) is marked done (40.1). This is a one-line edit to that file's checkbox only — no other task, requirement number or requirement text in blend-test-page changes (40.2), and Stage 2 of blend-test-page (Requirements 11 to 15, task 9, the optional property-based tests) stays optional and is not required for this closure (40.3).

### Submission materials (Requirement 41)

The M5 Show_Me_Check (`show-me/M5.md`) is the single place that lists: the public app URL, the public repository URL, the Release_Tag name, the location of the written description and Kiro write-up (likely `PRODUCT-BRIEF.md`/`KICKOFF.md` plus this `design.md`), and the location of the demo video (41.3). The MIT licence in the GitHub About panel (41.1) and the `.kiro` root check (41.2) are both already true per Pass 1's "Preconditions already met" and Requirement 7; Stage M5 only re-confirms them in the Show_Me_Check rather than doing new work.

### Show-me check and requirement mapping for M5

| Requirement | Where it is designed |
|---|---|
| 37.1 to 37.5 | README content and order |
| 38.1 to 38.4 | Clean-browser checklist |
| 39.1 to 39.4 | Merge-to-main-on-go-ahead, tag timing |
| 40.1 to 40.3 | Single checkbox edit in blend-test-page tasks.md |
| 41.1 to 41.3 | Submission materials list in show-me/M5.md |

## Cross-cutting design (Requirements 1 to 11, 42)

Most of Requirements 1 to 11 are either already met by the existing blend-test-page app (Requirement 1, 6, 7, 8) or are design rules already threaded through Stages M1 to M4 above (keyboard operation and messages, Requirement 5, is satisfied per-control in each stage's own section; tempo-source display, Requirement 9, and scaling limits, Requirement 10, are designed in Stage M1). This section covers the two that need dedicated new design: the privacy/network check (Requirement 2) and the tracking rule (Requirement 42), plus the show-me file mechanics (Requirement 11) that apply uniformly.

### Privacy: extending the Existing_Network_Test (Requirement 2)

The existing network test (referenced as `Existing_Network_Test`, blend-test-page Requirement 2.2) already asserts that no request made while loading/processing video carries video or landmark data — the design extends its fixture, not its assertion style: the same request-interception approach (a test double or spy on `fetch`/`XMLHttpRequest`/`WebSocket`/`sendBeacon`, as already used, per Spike 2's own network-call check methodology in Pass 1) is run through four additional scenarios introduced by this spec: (a) selecting a local audio file for Requirement 15's separate-audio-file flow, (b) decoding a Clip's own audio track for Requirement 14, (c) starting the Generated_Beat, and (d) completing a Recording (Requirement 33) and triggering its download link. Each scenario asserts the same zero-matching-request property as the existing test (2.4). No audio or landmark data has any new path to the network in any of the new modules in Stages M1 to M4 — they are all either pure functions, Web Audio nodes, or local-file/local-Blob I/O — so this is a test-coverage extension of an existing property, not new application logic.

### Tracking rule and its automation (Requirement 42)

The repository-wide default is "tracked," with exactly the six exclusion patterns Requirement 42.2 lists already present in `.gitignore` (per Pass 1, no new module writes outside `src/`, `public/`, `.kiro/`, or the repository root files already covered). The automated check (42.6) is a small script (not a new application module — it belongs with the project's existing scripts in `scripts/`, alongside `fetchModel.mjs` and `exportSamples.mjs`) that:

1. Runs `git check-ignore -v clips` and `git check-ignore -v clips/<any file present>`, asserting both report ignored (42.3).
2. Runs `git check-ignore -v` on `.kiro`, `.kiro/specs/posecraft-mashup-video/requirements.md`, `PRODUCT-BRIEF.md`, `KICKOFF.md`, `notebooks`, `public/samples/a.json`, `README.md`, `.github/workflows/deploy.yml`, asserting none report ignored (42.4).
3. Runs `git ls-files clips`, asserting empty output (42.5).

This script is run once after each stage's work is committed (42.6, a process step, not a CI gate — consistent with the Show_Me_Check being a per-stage, owner-reviewed checkpoint rather than an automatic pass/fail gate per Requirement 11.3). A large demo-video flag (42.7) is a manual step in the Show_Me_Check process: before committing a recording under `show-me/`, its file size is checked against the 50 MB Large_Asset_Threshold, and the owner is asked before it is committed if it exceeds that.

### Show-me check files (Requirement 11)

Each of `show-me/M1.md` through `show-me/M5.md` (already referenced throughout this design per stage) follows one fixed shape: a link to a screenshot or short recording, a plain-English "what was built" paragraph, and a plain-English "what was decided" paragraph covering any owner decision or open question resolved during that stage (11.2). No stage is marked done in `tasks.md` (written after this design is approved) on the basis of its automated checks passing alone; the owner must have seen the matching file first (11.3). No recording under `show-me/` contains copyrighted music or a user's private footage (11.4) — in practice this means the M1 to M4 recordings use the sample pair or clips the owner has separately confirmed ownership of, consistent with Requirement 4.3.

## Components and Interfaces

The M1 component interfaces are specified in "Stage M1 detailed design" (Pass 1). The M2 interfaces (`drawFrankensteinFigure`, `patchStyleFor`, `buildComparisonViews`) are specified in "Stage M2 detailed design" above. The M3 interfaces (`selectAudioSource`, `buildBeatSchedule`, `startGeneratedBeat`, `crossfadeGains`) are specified in "Stage M3 detailed design" above. The M4 interfaces (`createRecorder`, `supportedRecordingFormats`, `formatChoice`, `recordingSupportStatus`) are specified in "Stage M4 detailed design" above. Stage M5 has no new runtime interfaces; it is process and documentation, specified in "Stage M5 detailed design" above.

## Data Models

The M1 data models are the TypeScript shapes in Pass 1's "Data types (`src/tempo/tempoTypes.ts`)". This pass adds:

- **M2:** `LimbSide`, `PatchStyle` (`src/ui/frankensteinFigure.ts`); `ComparisonViews` (`src/ui/comparisonView.ts`). Both are pure, DOM-free data shapes consumed by drawing code, following the same pattern as `DrawingArea`/`BoneLengths` in `src/ui/projection.ts`.
- **M3:** `AudioSourceName`, `AudioSourceState` (`src/audio/audioSource.ts`); `BeatEvent` (`src/audio/beatSchedule.ts`). `BeatEvent[]` is the one consolidated schedule type that both the Generated_Beat player and the beat-jump check consume, keeping the "pure data in, Web Audio nodes only at the edge" split used throughout.
- **M4:** `RecorderHandle` (`src/share/recorder.ts`); `Container`, `RecordingFormat` and `FormatChoice` (`src/share/recorder.ts`; `formatChoice` is a pure function of the supported list and the user's pick). These wrap browser objects (`MediaRecorder`, `MediaStream`) rather than being pure data, consistent with Stage M4 being the one stage that is inherently about a browser API surface rather than pure logic.
- **M5:** No new data model; Stage M5 produces markdown files, not runtime state.

No consolidated cross-stage data model is needed beyond this: M1's `WorkingTempo`/`ClipTempoView` and the scaled `Clip`s are the shared state that M2's comparison view, M3's crossfade/beat schedule, and M4's recorder all read, and each later stage's own module owns only the state specific to it.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

This feature mixes a substantial pure-logic core (tempo estimation, Working_BPM selection, time scaling, beat-phase scoring, drum scheduling, crossfade gains) with DOM/canvas rendering, Web Audio playback, and browser-API-dependent recording. Property-based testing applies to the pure-logic core; the UI, audio-device, and `MediaRecorder` surfaces are covered by example-based and integration tests instead, per the Testing Strategy below.

### Reflection on redundant candidates

Before listing the final properties, redundant candidates from the prework are consolidated:

- The 12.2 (BPM range) and 12.4 (Confidence range) bounds are both simple output-range invariants of the same function; they are kept as two clauses of one property ("Property 1") rather than two properties, since they share one generator and one call.
- The 12.6 determinism property and the 12.8 "no invented tempo" discussion collapse into one property: determinism is the only independently testable consequence of 12.8, so no separate property is written for 12.8.
- The 20.12 (general determinism) and 23.5 (identity case) properties are kept separate: identity is not implied by determinism alone (a deterministic function could still fail to return the identity BPM on equal inputs), so both are genuine, non-redundant properties.
- The 19.2 "zero at exact beat" and "rises with distance" clauses are kept as one property with two assertions, since both check the same `phase`/`beatPhaseTerm` formula at different points of its domain, not two different behaviours.
- The 32.1 sample-pair check is not written as its own property because it is a specific instance of the universal "no ramp inside the window" property (28.7/31); writing both would test the same code path twice at different generality. The sample-pair check is kept only as the example-based integration test Requirement 32.3 explicitly asks for (see Testing Strategy).
- The 8.1 (A-with-A identity) and 8.2 (Bone_Length preservation) properties from blend-test-page are restated once, scoped to scales in `[0.85, 1.15]` in addition to 1, rather than as four separate properties (one per boundary scale), since the underlying claim ("holds for every scale in the Speed_Scale_Range, including the boundary case 1") is a single universally quantified statement.

### Correctness Properties

### Property 1: Motion tempo estimate stays in range

*For any* Clip with at least 90 usable frames and a non-degenerate Joint_Speed_Signal, if `estimateMotionTempo` returns a Tempo_Estimate, its `bpm` lies in `[60, 180]` and its `confidence` lies in `[0, 1]`.

**Validates: Requirements 12.2, 12.4**

### Property 2: Motion tempo estimate is deterministic

*For any* Clip, calling `estimateMotionTempo` twice on structurally identical input (same frames and sources, including a deep copy) returns a bit-identical Tempo_Estimate (same `bpm`, `beatTimes`, `accentPoints`, `confidence`).

**Validates: Requirements 12.6, 12.8**

### Property 3: Tempo-source chain follows the stated priority order

*For any* combination of a present-or-absent motion estimate (with any confidence in `[0, 1]`), a present-or-absent audio estimate, a present-or-absent manual BPM, and a `hasUsableAudio` flag, `resolveClipTempo` selects `manual` whenever a manual BPM is set; otherwise selects `audio` whenever the chosen source is `'audio'` and an audio estimate exists; otherwise selects the motion estimate when its confidence is at least `LOW_CONFIDENCE_THRESHOLD`, or falls through to audio when below threshold and audio exists; otherwise selects audio when only audio exists; otherwise selects `none`.

**Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.7**

### Property 4: Tap tempo matches the mean-interval formula

*For any* sequence of at least 4 tap timestamps where every consecutive gap is under 3000 ms, the resulting Clip_BPM equals `60 / meanIntervalSeconds` rounded to one decimal place.

**Validates: Requirements 16.2**

### Property 5: x2 then /2 is the identity (and vice versa)

*For any* ClipTempo state and any octave exponent `k` such that both `k+1` and `k` keep `clipBpm` inside `[40, 240]`, applying the x2 control and then the /2 control (or /2 then x2) returns the Clip_BPM and beat times to their exact original values.

**Validates: Requirements 17.5**

### Property 6: Beat offset shifts every beat time uniformly

*For any* array of beat times and any Beat_Offset in `[-500, 500]` ms, every shifted beat time equals the corresponding original beat time plus `offsetMs / 1000`, with the array order preserved.

**Validates: Requirements 18.2**

### Property 7: Beat-phase term is zero on-beat and non-decreasing with distance

*For any* beat grid and Working_BPM interval, the Beat_Phase_Term for a candidate frame is 0 when the frame falls exactly on a beat of both Clips, and for any two candidate frames at distances `d1 < d2` from their respective nearest beats (both within half an interval), the frame at `d2` has a Beat_Phase_Term at least as large as the frame at `d1`.

**Validates: Requirements 19.2**

### Property 8: Beat-aware cut never worsens pose terms beyond tolerance

*For any* pair of Clips for which `findCutPoint` returns a Current_Cut, if the beat-aware search returns a Beat_Aware_Cut (rather than falling back to the Current_Cut), its Pose_Terms are no more than `POSE_TERM_TOLERANCE` (10 percent) above the Pose_Terms of the Current_Cut.

**Validates: Requirements 19.4**

### Property 9: Working_BPM selection is optimal and scale-bounded

*For any* pair of ClipTempoViews with Clip_BPM values in `[40, 240]` and no override, `selectWorkingBpm` either returns scales for both Clips inside `[0.85, 1.15]` with the smallest Total_Scaling among all feasible candidates in the Candidate_Set, or returns the fallback with both scales equal to 1 when no candidate is feasible.

**Validates: Requirements 20.2, 20.3, 10.1, 10.2, 23.8**

### Property 10: Working_BPM selection is deterministic, and equal tempos select themselves

*For any* pair of ClipTempoViews, calling `selectWorkingBpm` twice on identical input returns the identical WorkingTempo; and when both Clip_BPM values are equal to some `c` in `[60, 180]`, the returned Working_BPM equals `c` with both Speed_Scale values equal to 1.

**Validates: Requirements 20.12, 23.5**

### Property 11: Scaled hip velocity is consistent with playback speed

*For any* Clip with constant per-frame hip displacement `v` and any Speed_Scale `s`, the hip displacement per output frame of `scaleClip(clip, s)` equals `v * s`.

**Validates: Requirements 20.6**

### Property 12: Time scaling preserves identity and bone lengths

*For any* Clip pair blended through the Blender, and for any Speed_Scale `s` in `[0.85, 1.15]` applied to both Clips via `scaleClip`: when `s` is 1 for both, the Blender's output equals the unscaled output within Identity_Tolerance (blend-test-page Requirement 13.1); for any `s` in range, every Bone's length in every Blend_Frame stays within Length_Tolerance of its Reference_Length (blend-test-page Requirement 12.1).

**Validates: Requirements 8.1, 8.2, 20.5**

### Property 13: Generated-beat schedule holds one constant tempo with no window ramp

*For any* Working_BPM and any Transition_Window placement within the Output_Timeline, every pair of consecutive regular-grid events in the schedule returned by `buildBeatSchedule` (including the pair straddling the Transition_Window boundaries) differs by exactly `60 / workingBpm` seconds, within floating-point rounding.

**Validates: Requirements 28.3, 28.7, 31.1, 31.2, 31.3**

### Property 14: Accent kicks land exactly on their mapped Accent_Point

*For any* array of Accent_Points and any Transition_Window placement, when accent placement is enabled, every scheduled `'accent-kick'` event time equals the corresponding Accent_Point mapped to output time through the same scale function used for beat times (and is therefore within the 50 ms bound by construction).

**Validates: Requirements 29.1, 29.2**

### Property 15: Crossfade gains are equal-power, bounded by the endpoints and monotonic

*For any* normalised crossfade position `t` in `[0, 1]`, `crossfadeGains(t)` returns `gainA` and `gainB` with `gainA² + gainB²` between 0.9 and 1.1 (equal to 1 within floating-point rounding for the cos/sin law), and `gainA` non-increasing and `gainB` non-decreasing as `t` increases. At `t = 0` the gains are 1 and 0, and at `t = 1` they are 0 and 1.

**Validates: Requirements 30.4**

### Property 16: Depth cue order, width range and determinism

*For any* sequence of Pose_Frames (with any mix of `unfilled` frames) and any frame index, `computeDepthCue` returns an order in which Bones are drawn furthest first: the mean Smoothed_Depth of the Bones never increases from the first drawn Bone to the last (ties in `SKELETON_BONES` order), as Requirement 43.9 states, every `widthMul` lies in `[0.6, 1.0]`, every `darken` lies in `[0, 0.4]`, every Smoothed_Depth lies in `[-0.5, 0.5]`, and calling it twice on the same input returns identical results. For any two consecutive frames, no Bone's `widthMul` changes by more than 0.1 when the previous cue is passed in.

**Validates: Requirements 43.9, 43.15, 43.16, 43.17**

### Property 17: Depth cue leaves x and y unchanged

*For any* Pose_Frame, projecting it and keeping it inside the area gives the same x and y for every joint whether or not a depth cue is applied.

**Validates: Requirements 43.14**

### Property 18: Every drawn point lies inside the area in all three styles

*For any* Pose_Frame, Drawing_Area, Follow_Camera setting and Figure_Style, every point that the renderer draws (recorded through a stub canvas context) lies inside the Drawing_Area under the Keep_Inside_Margin.

**Validates: Requirements 43.8, 43.11, 24.6**

### Property 19: Follow-camera vertical offset is zero for a constant hip height

*For any* Clip whose Hip_Screen_Position y is the same value in every non-`unfilled` frame, the Hip_Bounce is 0 in every frame, so the pelvis is drawn at 50 percent of the Drawing_Area height. For any Clip, the vertical pelvis position equals 50 percent of the height plus the Hip_Bounce times the height, before `keepInside` moves it.

**Validates: Requirements 43.10, 43.13**

**Property Test Configuration.** Each property above is implemented as a single property-based test using **fast-check** (the library already used by blend-test-page, kept for consistency rather than introducing a second PBT library), configured for a minimum of 100 iterations (`fc.assert(fc.property(...), { numRuns: 100 })` or greater). Each test file carries a comment tag in the format:

**Feature: posecraft-mashup-video, Property {number}: {property title}**

Generators reuse blend-test-page's existing `test/poseGenerator.ts` Pose_Generator and Clip/ClipPair arbitraries wherever a property needs a `Clip` (Properties 1, 2, 8, 11, 12), extended with new arbitraries local to this spec for tempo-domain values (`ClipTempoView`, beat-time arrays, tap sequences, `BeatEvent` inputs) rather than duplicating the existing generator. Per the Pass 1 spike finding, no test pins Clip B's Confidence to a specific number; generators for Confidence always range over `[0, 1]`.




## Error Handling

| Condition | Detection | User-visible message (Requirement 5) | Recovery |
|---|---|---|---|
| Audio track of a Clip cannot be decoded | `decodeAudioData` rejects | "Could not decode the audio in {file name} for Clip {A/B}." (5.2) | Offer separate-audio-file input (15.1); fall back to motion estimate if none supplied or it also fails (15.3) |
| Selected file has an unsupported format | File read/decode throws, or MIME/extension check fails before read | "{file name} is not a supported format. Supported formats: {list}." (5.3) | User selects a different file; previous state kept |
| `MediaRecorder` fails during recording | `mediarecorder.onerror` | Browser-reported `event.error.message`, prefixed "Recording failed: " (5.4) | Playback stays usable; recording state cleared; user may retry |
| Web Audio API fails to start | `AudioContext` construction throws, or `resume()` rejects | Browser-reported error message, prefixed "Audio could not start: " (5.5) | Generated_Beat/crossfade/recorder treated as unavailable until retried |
| Beat_Detector returns no BPM | `detect()` resolves `null` | "No beat detected in the audio of Clip {A/B}; using the next available tempo source." (14.4) | Falls through to next Tempo_Source in the chain |
| No Working_BPM exists but Generated_Beat requested | `workingBpm === null` | "Set a tempo for at least one Clip before the beat can play." (28.9) | Generated_Beat not started; manual tempo controls highlighted |
| BPM entered outside 40–240, or not a number | `parseBpmField` validation | "{field name}: enter a number from 40 to 240." (16.5) | Previous Clip_BPM kept |
| x2/x2 or /2 result outside 40–240 | Range check before applying | "Cannot {double/halve}: result would be outside 40 to 240 BPM." (17.4) | Previous Clip_BPM kept, exponent unchanged |
| No feasible Working_BPM candidate (out-of-range fallback) | `selectWorkingBpm` finds no feasible candidate | "Clips could not be matched within 0.85x–1.15x (computed {scaleA}x / {scaleB}x). Playing both at original speed; a bar-boundary cut is offered." (20.3), followed by the four-part explanation of 20.13, which names the Clip_BPM that the generated beat uses and why | Scales forced to 1; Bar_Boundary_Cut offered |
| No Clip pair qualifies for a Bar_Boundary_Cut | Fewer than 2 bars of beats in either Clip | "Not enough beats to cut on a bar boundary; keeping the current cut." | Previous Transition_Settings kept |
| User selects "clip audio" but a Clip lacks Usable_Audio | `selectAudioSource` check | "Clip {A/B} has no usable audio; staying on {previous source}." (27.7) | Previous Audio_Source stays active |
| Browser lacks `MediaRecorder` or `captureStream` | Feature probe at load (35.1) | "Recording is not supported in this browser." | Record control hidden |
| Browser supports neither WebM nor MP4 recording | `supportedRecordingFormats()` returns an empty list (35.2) | "Recording is not supported: this browser offers neither WebM nor MP4." | Record control hidden |
| Completed Recording missing a video or audio track | Post-hoc check after `onComplete` (36.3) | "The recording is missing {video/audio}; try again." | Download link withheld; user can retry |
| `git check-ignore`/`git ls-files` tracking check fails (42) | Script run after each stage | Console/CI output naming the failing path; not a user-facing app message | Fix `.gitignore` or untrack the file before continuing |

## Testing Strategy

**Required acceptance checks versus optional property tests, consistent with blend-test-page's practice.** Following the pattern already established in `posecraft-blend-test-page/tasks.md` (property-based tests are optional `*` sub-tasks of a checkpoint task, run after the page works end-to-end), this spec's eventual `tasks.md` is expected to place:

- **Required for each stage's checkpoint:** the stage's own show-me check (Requirement 11), the example-based/integration/smoke tests in the table below, and the error-handling messages in the Error Handling table above, since these directly gate what the owner reviews.
- **Optional, sub-tasks of each stage's checkpoint:** the 26 property-based tests listed under Correctness Properties (Properties 1 to 19) and under "Final release changes" (Properties 20 to 26), each tagged with its Feature/Property comment, each using fast-check at a minimum of 100 iterations, mirroring blend-test-page's own `9.1`–`9.n` optional sub-task structure.

**Example-based and integration tests (required), by stage:**

| Stage | Test | Kind |
|---|---|---|
| M1 | `@audio/beat` wrapper detects BPM on 2+ real audio-bearing clips (once added, cut order 4) | Integration |
| M1 | Low-confidence Clip (confidence just below 0.5, per the spike's own B result) shows the low-confidence message and offers manual controls | Example |
| M1 | `selectWorkingBpm` on the sample pair's actual Clip_BPM values reproduces the documented out-of-range fallback | Example (regression guard on the spike finding) |
| M1 | Tempo accuracy against Hand_Count or Provisional_Count on the sample pair (Requirement 23.1–23.4, 23.7–23.13) | Example, owner-reviewed |
| M2 | Frankenstein figure renders a rounded head, no neck bolts, visible seams at every joint, on one fixed sample frame (visual/manual plus a structural assertion that seam-drawing code ran for every Bone) | Example / snapshot-style |
| M2 | Comparison view's three panels stay within 1 frame of each other across play, pause, scrub, and end-of-timeline, on the sample pair | Integration |
| M3 | `OfflineAudioContext` render of one kick/clap/hi-hat cycle confirms envelope attacks land at scheduled times within sub-millisecond resolution, and confirms no external sample file is loaded | Integration |
| M3 | Beat-jump check on the sample pair's actual schedule (Requirement 32.3) | Integration (example, per prework) |
| M3 | Listening judgement of the cut for Generated_Beat and clip audio (32.4) | Manual, show-me |
| M4 | Recorded blob from a short sample-pair run has a video track, an audio track, and a duration within 0.5 s of the capped length | Integration |
| M4 | `supportedRecordingFormats` and `formatChoice` across `isTypeSupported` stubs: both formats gives a picker with WebM selected and the MP4 note; one format gives no picker and that format named; none hides the record control | Example |
| M4 | Produced-format report: the displayed container and file extension follow the `mimeType` that the recorder reports, and a mismatch with the chosen format shows both | Example |
| M5 | Clean-browser-profile load of the deployed URL; Sample_Button flow; same-origin asset check | Manual, show-me |
| Cross-cutting | Existing_Network_Test extended with the four new scenarios (audio file select, audio decode, Generated_Beat start, Recording completion/download) | Integration |
| Cross-cutting | Tracking-rule script (`git check-ignore`/`git ls-files` queries of 42.3–42.5) | Integration/smoke, run after each stage |

**Show-me checks (Requirement 11).** One file per stage (`show-me/M1.md` through `show-me/M5.md`) is required before that stage is marked done, independent of whether its tests pass, per Requirement 11.3.

## Steering and hooks

No steering file or hook is created in this design pass (out of scope per the task bound); the following are proposed for the owner's approval before Stage M1 implementation begins:

1. **Steering file restating hard constraints** (`.kiro/steering/posecraft-mashup-constraints.md`, always-included). Purpose: keep "no network request carries video/audio/landmark data," "no copyrighted music," "no invented tempo," and the Speed_Scale_Range bound in front of every implementation turn, since these are the constraints most likely to be silently violated by an unrelated refactor (for example adding a convenience `fetch` for a CDN font, or hard-coding a demo BPM). This is cheaper than re-deriving the constraint from `requirements.md` every session.
2. **Post-file-save hook: type check on save** (trigger `PostFileSave`, matcher `\.ts$`, command running `tsc --noEmit` or the project's existing type-check script if one exists). Purpose: this spec adds five new source folders (`src/tempo`, `src/audio`, `src/share`, plus extensions to `src/extract`/`src/blend`/`src/ui`) with a fair amount of cross-module typing (the `TempoEstimate`/`ClipTempoView`/`WorkingTempo` chain); catching a type error immediately after each save is cheaper than discovering it at a batch build.
3. **Post-file-save hook: tracking check after edits near `clips/` or `.kiro`** (trigger `PostFileSave`, matcher for paths under `clips/`, `.kiro/`, or `.gitignore` itself, command running the Requirement 42 script). Purpose: Requirement 42 is the one requirement whose violation (accidentally tracking the owner's private clips, or accidentally ignoring `.kiro`) is both easy to cause with an unrelated edit and hard to notice until a `git status` review; checking it right after any edit near those paths catches it at the point of the mistake rather than at the end of a stage.
4. **Not proposed:** a hook that runs the full property-based test suite on every save. These tests are optional per the Testing Strategy above and some (Properties 8, 12) are relatively expensive (they exercise `cutPointSearch`/`Blender` through the Pose_Generator); running them on every keystroke-adjacent save would slow iteration more than it would catch regressions early. Running them at stage-checkpoint time, as blend-test-page already does, is kept instead.

## Risks and owner decisions

### Decision 1: the sample pair cannot be tempo-matched (DECIDED: keep the rule, plus the narration)

Spike 1 (Pass 1) found Clip A at 66.5 BPM (with a second peak at its double, ~133 BPM) and Clip B at 94.5 BPM. Every pairing of these values needs a scale of about 1.41x or 0.71x, outside the Speed_Scale_Range of 0.85x to 1.15x. Per Requirement 20.3, the Mashup_App falls back to Speed_Scale 1 for both Clips, offers a Bar_Boundary_Cut, and sets the Working_BPM to the Clip_BPM of the higher-Confidence Clip, Clip A at 66.5 BPM (Confidence 0.76 versus 0.53 in the spike). The sample pair is the one-click demo, so this is the first impression of the feature.

**Owner's decision: keep the rule.** The selection rule of Requirements 20.1 to 20.7 is unchanged. The fallback is explained, not hidden (Requirements 20.13 and 20.14). This corresponds to options A and D of the earlier analysis.

What the design does as a result:

- The tempo panel shows the fallback explanation of 20.13 for the sample pair (see "Fallback explanation" in Stage M1). It states that the tempos cannot be matched within 0.85x to 1.15x, shows the warning and the Bar_Boundary_Cut offer, and names the Clip_BPM that the Generated_Beat uses and why.
- `show-me/M1.md` records the same explanation, the Clip_BPM and Confidence of both sample Clips, and the owner's decision "keep the rule" (20.14).
- No sample clip is replaced, and the Working_BPM selection gets no octave tie-break rule.

**Options not taken.**

- *B, prefer the octave closest to the other Clip.* It would not fix this pair, because 133 against 94.5 is still a ratio of about 1.41, and it changes the Requirement 20 algorithm.
- *C, replace or re-export a sample clip.* It needs new footage and was not chosen. It stays possible later without a requirement change.

**Remaining risk.** A Generated_Beat at 66.5 BPM may sound slow next to Clip B's dancer. The x2 and /2 controls, the pair-level tap tempo and the BPM_Field let the user change it, and the explanation tells the user so.

### Decision 2: audio confidence calibration is provisional

Spike 2 found `@audio/beat`'s raw confidence sits at 0.43–0.49 even on clean synthetic click tracks, so the design's original `confidence = clamp(raw / 0.5, 0, 1)` mapping (Stage M1, "Audio detection") was a starting calibration. Task 2.26 has since measured 0.16 to 0.28 on 5 synthetic songs and 0.06 to 0.09 on 2 real clips and replaced it with `raw / 0.3` (Spike 2, "Confidence calibration"). It remains provisional until real clips with a known tempo are measured. **Risk:** if real clips' raw confidence values cluster well below or above the synthetic-click range, this mapping could make every audio estimate read as uniformly low- or high-confidence regardless of actual quality. **Owner decision needed:** none required to proceed — Requirement 21.1 already schedules the empirical comparison on 2+ real audio clips as the first task of the M1 audio work, and this design directs that the calibration constant be revisited then, with the result recorded in `design.md`. Flagged here so it is not mistaken for a finished calibration.

### Decision 3: octave reading of Clip A

Clip A's motion estimate (66.5 BPM) and its near-double (~133 BPM, via three different scoring methods in Spike 1) are both plausible readings of the same dance, and the estimator has no way to know which one a human would call "the beat." **Risk:** whichever the estimator picks by default shapes both the Working_BPM fallback (Decision 1) and the Show_Me_Check's Provisional_Count framing. **Owner decision needed:** confirmed already, implicitly, by Open Question 14's answer (use the motion estimate as the ideal beat) — no new decision is required here beyond what Decision 1 already surfaces; this entry exists so the two risks (which BPM a Clip reports, and what the pair does with two such BPMs) are not conflated when reading Decision 1, which the owner has decided (keep the rule).

### Decision 4: manual-Clip tempo-value interpretation

The design chose, as a stated interpretation (Stage M1, "Working_BPM selection"), that a `manual` Clip's `values()` set is `{c}` only — no octave alternatives — so a user-typed BPM is never silently halved or doubled by the selection algorithm. The alternative (`manual` Clips also get octave alternatives, like motion/audio estimates) would let a manual entry participate more flexibly in the search for a feasible Working_BPM, at the cost of the algorithm "second-guessing" a value the user explicitly fixed. **Owner decision needed:** none required to proceed; this design's choice is recorded as the one to revisit only if real usage shows users expect their manual entry to be octave-flexible.

### Decision 5: crossfade law (DECIDED: equal-power, requirement relaxed)

The earlier wording of Requirement 30.4 bounded `gainA + gainB` between 0.9 and 1.1, which only a linear law meets. The owner chose "relax the requirement". Requirement 30.4 now asks for an equal-power crossfade with `gainA² + gainB²` between 0.9 and 1.1. The design uses `gainA = cos(t·π/2)` and `gainB = sin(t·π/2)`, whose combined power is exactly 1 at every frame. Correctness Property 15 and its Validates line follow the new wording.

### Decision 6: recording format choice (DECIDED: user choice, WebM default)

The owner's answer to Open Question 10 is to provide both options. Requirement 34 now says: when the browser can record both formats, the user chooses the format before recording with WebM as the default, and the page notes that MP4 is the better choice for TikTok upload and iPhone playback. When only one format is available, that format is used and named. After recording, the page reports the produced container. The design implements this in "Format choice and report". The earlier MP4-first `FORMAT_PREFERENCE` list is removed. Safari records MP4 only, so Safari users get MP4 without a picker.

### Decision 7: Release_Tag name (DECIDED: `v1.0.0`)

The owner's answer to Open Question 12 is `v1.0.0`. Requirement 39.2 names the Release_Tag `v1.0.0`. The tag is created on the merge commit of `dev` into `main`, and that merge still happens only on the owner's go-ahead (see "Release approach").


## Final release changes (Requirements 44 to 50, Dec 3)

This section designs the five owner-chosen release items (Spooky beat, centred recording, Record from here, GPU extraction, trimming) plus smooth playback and fuller hands and feet. It was written against the current code in `src/audio`, `src/share`, `src/extract`, `src/ui` and `src/blend`. All items ship in one release after the owner checks the live site (Requirement 39.5). Everything here is drawing, audio or loading behaviour. No Pose_Frame, Blender output, Tempo_Estimate, Working_BPM, Speed_Scale or Cut_Point_Search result changes (43.18, 49.14, 50.9).

Constants (each a single named export so the open owner tolerances stay one-line edits): `ANALYSIS_LENGTH_SECONDS = 15`, `MIN_CLIP_SECONDS = 3`, `MAX_RECORDING_SECONDS = 20`, `MIN_RECORDING_SECONDS = 1`, `DRAW_BUDGET_MS = 8`, `DRAW_BUDGET_STREAK = 30`, `CAPTURE_RATES = [60, 30, 25, 20, 15]`, `BEAT_PEAK_LIMIT = 10^(-1/20) ≈ 0.891`, GPU_Tolerance values from Open Question 21.

### Build order and file ownership

Each group owns its files. No two parallel tasks edit the same file. `blendPage.ts`, `main.ts`, `index.html` and `styles.css` are shared by several items, so all their edits go into one final wiring task.

| Group | Owns (new or edited) | Items |
|---|---|---|
| G1 audio | `src/audio/spookySchedule.ts` (new), `src/audio/spookyVoices.ts` (new), `src/audio/generatedBeat.ts`, `src/ui/audioPanel.ts`, `src/audio/audioBeat.ts` (trimmed slice) | 44 |
| G2 share | `src/share/recordWindow.ts` (new), `src/share/captureRate.ts` (new), `src/share/recorder.ts`, `src/ui/sharePanel.ts` | 45, 46, 49.11, 49.12 |
| G3 extract | `src/extract/trimWindow.ts` (new), `src/extract/delegateCompare.ts` (new), `src/extract/poseExtractor.ts`, `scripts/compareDelegates.mjs` (new) | 47, 48 |
| G4 draw | `src/blend/interpolatePose.ts` (new), `src/ui/playback.ts`, `src/ui/drawBudget.ts` (new), `src/ui/projection.ts` (fractional depth cue), `src/ui/skeletonFigure.ts` | 49, 50 |
| G5 wiring (last, one task) | `src/ui/blendPage.ts`, `src/main.ts`, `index.html`, `src/styles.css` | all |

Within a group, the pure file comes first and its test runs before the browser-facing file is edited. Test files are per group (`test/spooky*.test.ts`, `test/recordWindow.test.ts`, `test/trimWindow.test.ts`, `test/interpolatePose.test.ts`, and so on), so test files do not collide either.

```mermaid
flowchart LR
    P1[Pure parts in parallel: spookySchedule, recordWindow, captureRate, trimWindow, delegateCompare, interpolatePose, playback, drawBudget, hands and feet] --> P2
    P2[Browser parts in parallel: spookyVoices + generatedBeat + audioPanel, recorder + sharePanel, poseExtractor, projection] --> W[G5 wiring: blendPage, main, index.html, styles]
    W --> S[Show-me, GPU comparison run, trimmed-clip timing, owner live check, release]
```

### Requirement 44: Spooky beat (G1)

**Style state (44.1, 44.2, 44.15, 44.17).** `type BeatStyle = 'spooky' | 'classic'` lives in `audioPanel.ts`. The panel markup gains `<select id="sel-beat-style">` (options Spooky, Classic; Spooky selected on load) with a label, so it is keyboard-operable with a visible focus ring. `#audio-beat-line` shows "Beat style: Spooky". `#audio-beat-note` reads "A generated spooky drum loop with a drone, made in your browser. It is not a song or a full mix." for Spooky and keeps today's text for Classic. On change during playback the panel calls `handle.stop()`, rebuilds the schedule for the new style and calls `startGeneratedBeat(..., host.frameSeconds(), { style })`. This is one synchronous stop and start inside the 200 ms bound, in phase because the schedule is a function of output time.

**One shared grid (44.9, 44.10).** `buildBeatSchedule` in `beatSchedule.ts` is not changed. Both styles use its kick, clap and hi-hat events, so those times are identical by construction. Only the voices differ.

**Layer events (`spookySchedule.ts`, pure).** `buildSpookyLayer(workingBpm, gridEvents, totalLengthSeconds)` returns `LayerEvent[]`:

```ts
type LayerEvent =
  | { timeSeconds: number; kind: 'chord'; chord: 0 | 1 | 2 | 3; durationSeconds: number }
  | { timeSeconds: number; kind: 'bell'; chord: 0 | 1 | 2 | 3 };
```

- `first` is the time of the first `kick` in the grid. `bar = 4 * 60 / workingBpm`.
- Bar `n` starts at `first + n * bar`. A `chord` event is emitted at every even bar: chord index `floor(n / 2) % 4`, `durationSeconds = 2 * bar`. A `bell` event is emitted at every bar with `n % 4 === 0`, with the chord current at that bar. Events at or after `totalLengthSeconds` are dropped.
- Drone_Chord_Pattern (Open Question 19), root as a MIDI note and a minor triad `[0, 3, 7]` above it, except Em which is also minor: A minor root 45, D minor root 50, A minor root 45, E minor root 52. Frequency is `440 * 2^((midi - 69) / 12)`. All drone and bell pitches are chord tones (44.11).
- The function has no random input, so event times and pitches are identical on every run (44.16). `buildStyledSchedule(style, ...)` returns the grid for Classic and the grid plus layer, sorted by time, for Spooky.

**Voice recipes (`spookyVoices.ts`).** Each voice takes `(ctx, when, rig, ...)` and uses only oscillators and noise.

| Voice | Recipe (values proposed, Open Question 20) |
|---|---|
| Kick (44.4) | Sine oscillator. `frequency` 120 Hz at `when`, exponential ramp to 45 Hz by `when + 0.15`. Gain 0.95 at `when`, exponential ramp to 0.001 by `when + 0.5`. Oscillator stops at `when + 0.55`. The `accent-kick` uses the same recipe at gain 1.0. |
| Clap (44.5) | Seeded noise buffer, band-pass 1500 Hz, Q 1.2. Same three quick repeats and tail as the Classic clap envelope. Dry level 0.8, plus a send of 0.5 into the reverb. A second voice of the same recipe at `when + 30 / workingBpm` (half a beat) at 40 percent of the first level, also sent to the reverb. |
| Hi-hat (44.6) | Seeded noise through a high-pass at 8000 Hz (20 ms tick, level 0.25) mixed with the same noise through a band-pass at 3200 Hz, Q 10 (12 ms click, level 0.08). Dry only, no reverb send, no repeat. |
| Drone (44.7) | Per chord: a sawtooth on the root and one on the root detuned +7 cents, through a low-pass at 400 Hz; a sine one octave below the root; and sines on the third and fifth, each at 0.35 of the root level. Chord gain 0.22. At a chord event the new voices ramp in over 0.25 s while the previous chord ramps out over 0.25 s, and every oscillator is stopped at `when + durationSeconds + 0.3`. A chord is started once and holds, so there is no retrigger inside its 2 bars and no gap at the change. |
| Bell (44.8) | Two sine oscillators at the chord root MIDI + 24 (for A minor, 440 Hz). Oscillator 2 is detuned +12 cents. One 5 Hz sine LFO with gain 20 feeds the `detune` AudioParam of both oscillators (pitch wobble of plus or minus 20 cents). Gain 0 to 0.3 in 5 ms, exponential decay to 0.001 by `when + 3`. Sent to the reverb at 0.6. |

**Seeded noise (44.16).** `mulberry32(seed)` fills the buffers. The clap and hi-hat noise buffer uses seed `0x5eed00ff`, 0.5 s long. Classic keeps `Math.random()` and its sound (44.3).

**Reverb with ConvolverNode (44.5).** `createReverbImpulse(ctx)` builds a stereo `AudioBuffer` of `1.5 * sampleRate` frames. Channel 0 uses seed `0x5eed0001`, channel 1 seed `0x5eed0002`. Sample `i` is `noise * (1 - i / N)^2.5`, so the tail decays to zero at 1.5 s. A `ConvolverNode` with `normalize = true` loads it. No impulse file is read.

**Rig and master limiter (44.12, 44.13, 44.14).** `createSpookyRig(ctx, destination)` builds, per bus: `input` gain (dry voices) and `reverbSend` gain, both into the `ConvolverNode` path and the dry path, then a `DynamicsCompressorNode` (threshold -6 dB, knee 0, ratio 20, attack 0.003, release 0.1), then a `WaveShaperNode` whose curve is `0.891 * tanh(x)`, then the existing bus `GainNode`, then `destination`. The shaper keeps the output strictly below 0.891, which is -1 dBFS, so the Beat_Peak_Limit holds whatever the voices sum to. `startGeneratedBeat` uses the page master gain as `destination`, so volume, mute and the recording tap (`openRecordingTap`) apply to both styles. `dropBus` ramps the final bus gain to 0 in 10 ms and disconnects it, which silences drone, reverb tail and repeat together (44.14, well inside 100 ms). `rig.dispose()` also stops live drone and bell oscillators.

**Scheduler change (`generatedBeat.ts`).** `GeneratedBeatOptions` gains `style?: BeatStyle` (default `'classic'`, so existing calls and tests are unchanged). `scheduleDrum` takes a voice set chosen by style. For Spooky, `chord` and `bell` events pass through the same lookahead loop. On `place()` (start and `seekTo`) the player also starts the chord that is current at the position (binary search for the last `chord` event at or before it, remaining duration only), so a seek into the middle of a chord is not silent. `renderBeatSchedule` gains a `style` argument for offline rendering.

**Timing tests (32.3, 44.10).** (1) Pure: for each style, `buildStyledSchedule` on the sample pair's schedule inputs gives kick, clap and hi-hat events equal to the Classic ones, and the beat-jump check of Requirement 32.1 passes for both. (2) Offline: the existing `OfflineAudioContext` render harness renders four bars per style and finds the kick attack by threshold. It must be within 1 ms of the scheduled time. (3) Peak: a 16-bar offline Spooky render at the Working_BPM that `estimateMotionTempo` returns for the sample clip files has a peak at or below 0.891. The BPM is read from the estimator in the test. No BPM literal is written, per the no-invented-tempo rule. (4) The drone, reverb tail and repeat are silent 100 ms after `stop()` in an offline render that stops mid-bar.

### Requirements 45 and 46: Record window (G2, wiring)

**Pure functions (`recordWindow.ts`).**

```ts
export interface RecordWindow {
  startSeconds: number;
  endSeconds: number;
  beforeCutSeconds: number;      // seconds of the window before the Transition_Start (>= 0)
  afterTransitionSeconds: number; // seconds of the window after the Transition_Window end (>= 0)
}
export function centredRecordWindow(
  outputSeconds: number, transitionStartSeconds: number, transitionEndSeconds: number,
  maxSeconds = MAX_RECORDING_SECONDS,
): RecordWindow;
export function fromHereRecordWindow(
  outputSeconds: number, positionSeconds: number,
  maxSeconds = MAX_RECORDING_SECONDS, minSeconds = MIN_RECORDING_SECONDS,
): { window: RecordWindow; tooShort: boolean };
export function recordWindowGradient(w: RecordWindow, outputSeconds: number): string;
```

- Centred (45.1, 45.2): if `outputSeconds <= max`, the window is `[0, outputSeconds]`. Otherwise `start = max(0, transitionStart - max / 2)` and `end = min(start + max, outputSeconds)`. A cut near the start therefore gives a shorter Clip A share (45.7), and a cut near the end gives a shorter Clip B share (45.8). The owner's rule is followed as written. Open Question 22 records the alternative.
- Record from here (46.2, 46.4): `start = position`, `end = min(position + max, outputSeconds)`, `tooShort = (end - start) < minSeconds`.
- The page snaps `start` to the nearest frame (`Math.round(start * 30) / 30`), which keeps 45.6 within one frame.
- `recordWindowGradient` returns a CSS gradient layer (a band along the bottom of the track) for the scrub bar. It is pure string building, tested on a sample.

**Display (45.3, 45.4, 46.3).** `mountSharePanel` host gains `transitionStartSeconds()`, `transitionEndSeconds()`, `positionSeconds()` and `onWindowChange(w: RecordWindow | null)`. `refresh()` computes both windows and writes `#share-window-readout`: "Record window 12.0 s to 32.0 s (20.0 s): 10.0 s before the cut, 10.0 s after the transition". While Record_From_Here is the relevant control it shows the from-here window instead, and the readout is updated at the playback position. `refresh()` is a few arithmetic operations. The page calls it on every setting, scale or trim change and, while no recording runs and playback is playing, at most every 100 ms from the animation tick, so the 200 ms bound holds. `onWindowChange` lets the wiring task paint `recordWindowGradient` on the scrub bar next to the existing `transitionWindowGradient` (two background layers in one `scrubEl.style.background`).

**Record from here control (46.1, 46.4 to 46.6).** The share markup gains `<button id="btn-record-here">Record from here</button> ` next to Record. It is disabled, with a note stating the 1-second minimum, when `tooShort`. While recording, `setBusy` disables Record, Record from here, the format picker and the cut controls (33.9, 46.6). Progress, download, cancel, errors, format report and checks are the existing code paths, shared through one `startRecording(window, container)` function that both buttons call.

**Recorder seeks playback (45.5, 33.2).** `RecorderOptions` gains `window?: { startSeconds: number; endSeconds: number }`. When given, `lengthMs = (end - start) * 1000` and `maxMs = min(lengthMs, MAX_RECORDING_MS)`, and the verification length is the same value (36.2). `restartPlayback` becomes `(startSeconds: number) => void`. `start()` still starts the `MediaRecorder` first and then calls `restartPlayback(window.startSeconds)`. The page implementation (`restartForRecording`) does `audioPanel.pause(); playback = play(scrub(playback, Math.round(startSeconds * 30))); audioPanel.play(startSeconds)`. The audio panel seeks the generated beat or clip audio to that position, so the sound is in phase (28.8). Without `window`, the old behaviour (start at 0, `outputLengthSeconds`) is kept, so existing recorder tests are unchanged.

### Requirement 47: GPU delegate with CPU fallback (G3, wiring)

`createPoseLandmarker(onDelegate?)` in `poseExtractor.ts` keeps its return type `Promise<PoseLandmarker>`, so existing callers still compile.

```ts
export type Delegate = 'GPU' | 'CPU';
export interface DelegateInfo { delegate: Delegate; fallbackCause: string | null }

export async function createPoseLandmarker(onDelegate?: (i: DelegateInfo) => void): Promise<PoseLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
  const make = (delegate: Delegate) => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_PATH, delegate }, runningMode: 'VIDEO', numPoses: 1 });
  try {
    const lm = await make('GPU');
    onDelegate?.({ delegate: 'GPU', fallbackCause: null });
    return lm;
  } catch (e) {
    const cause = e instanceof Error && e.message ? e.message : String(e);
    const lm = await make('CPU');            // a CPU failure rejects as before (Requirement 4.6)
    onDelegate?.({ delegate: 'CPU', fallbackCause: cause });
    return lm;
  }
}
```

- The GPU delegate uses the same locally served model and WASM files, so no new file and no request that carries video or landmark data (47.7, 2).
- A GPU delegate can initialise and still fail on the first frame. `main.ts` handles that: if extraction throws before the first frame is done (`processed === 0`) and the delegate was GPU, it closes the landmarker, creates a CPU landmarker (`createPoseLandmarker` with a `forceCpu` option) and continues, with the same fallback message and the browser's error text (47.2).
- **Message (47.3).** The slot status line gets a prefix for the whole extraction: `Clip A (GPU): 12 / 300 frames processed` or `Clip A (CPU, GPU unavailable: <cause>): 12 / 300 frames processed`. The delegate is shown as soon as extraction starts, and the fallback text replaces it as soon as the fallback happens.
- **Comparison (47.4, 47.5).** `delegateCompare.ts` is pure: `compareLandmarkSets(gpu, cpu)` returns mean 2D difference, 95th-percentile 2D difference and mean world difference over frames where both delegates detected a pose, and `withinGpuTolerance(result)` checks 0.01, 0.03 and 0.03 m. `scripts/compareDelegates.mjs` runs both delegates on one owner clip in headless Edge (the clip stays uncommitted), prints the comparison and the extraction time of each delegate for `show-me/M1.md`. The BPM comparison calls `estimateMotionTempo` on both outputs and checks the 3 percent Tempo_Tolerance.
- **Samples (47.6).** `loadSample` and `public/samples/*.json` are not touched.

### Requirement 48: Trim long clips (G3, wiring)

**Pure window (`trimWindow.ts`).**

```ts
export interface TrimInfo {
  startSeconds: number; endSeconds: number; sourceSeconds: number; trimmed: boolean;
}
export function trimWindow(role: 'A' | 'B', sourceSeconds: number,
  analysis = ANALYSIS_LENGTH_SECONDS, min = MIN_CLIP_SECONDS): TrimInfo | { rejected: string };
```

- `sourceSeconds < min` returns `{ rejected }` (48.7). The wiring task shows "Clip A: <file> is 2.1 s long. The minimum is 3 s." and keeps the previous Clip (`beginSlot` clears the slot first today. The wiring task checks the length before `beginSlot` so the previous Clip is kept).
- Clip A with `sourceSeconds > analysis`: `[source - analysis, source]`. Clip B with `sourceSeconds > analysis`: `[0, analysis]`. Otherwise `[0, source]`, `trimmed = false` (48.1 to 48.3).

**Where the trim happens (48.4).** `Pose_Extractor.extract(video, onProgress, range?)` gains `range?: { startSeconds: number; endSeconds: number }`. With a range, `total = floor((end - start) * SAMPLE_RATE)` and each tick seeks to `start + i / SAMPLE_RATE`, so only the needed seconds are seeked and run through MediaPipe. That is at most 450 frames, inside the 15 * 30 + 1 bound. MediaPipe timestamps use `i / SAMPLE_RATE` (not the source time), so they stay strictly increasing from 0 for each landmarker. Without a range the behaviour is unchanged. Time 0 of the Trimmed_Clip is `startSeconds` of the source.

**Playback offset of the original video (48.5).** The page draws figures, so no video element plays. The only original-video playback is audio. `ClipFiles` is extended in the wiring task with `trims: Record<ClipSlot, TrimInfo | null>`. `audioPanel.setClipFile(id, file, offsetSeconds = 0)` decodes the whole file as before and starts the buffer source at `offsetSeconds` (`AudioBufferSourceNode.start(when, offset)`). `audioBeat.ts` runs the Beat_Detector on the samples from `offset * sampleRate` to `end * sampleRate` only, so beat times are already in Trimmed_Clip time. Sample Clips have no trim.

**UI note (48.6).** `index.html` gets `<div id="trim-note-a">` and `<div id="trim-note-b">` next to the status lines. `main.ts` writes the note right after `loadVideo` resolves, before extraction starts: "Clip A trimmed: using 41.2 s to 56.2 s of a 56.2 s video" or "Clip A: whole video used (9.1 s, not trimmed)". Sample slots write "Sample clip, not trimmed" (48.9).

**Interaction with the Fit_Constraint and tempo.** Each Trimmed_Clip is an ordinary `Clip` of 90 to 450 frames. The Fit_Constraint, the 3 to 90 transition bounds, `clipTooShortErrors` and `findCutPoint` read only `clip.frames.length`, so nothing changes. The 3-second minimum equals the 90 usable frames the motion estimator needs, so an accepted video can always get a tempo estimate or an honest `none`. The scaled Output_Timeline of a trimmed pair is at most 2 * 15 / 0.85 = 35.3 s (48.10). The recording window of Requirement 45 then centres 20 s on the cut inside it. Speed_Scale selection, `scaleClip` and the Working_BPM rule run on the trimmed clips unchanged.

### Requirement 49: In-between frames at the refresh rate (G4, wiring)

**Pure pose interpolation (`src/blend/interpolatePose.ts`).**

```ts
export function interpolatePose(a: PoseFrame, b: PoseFrame, t: number): PoseFrame;
export function poseAt(
  frames: PoseFrame[], sources: FrameSource[], position: number, breakIndex?: number,
): { pose: PoseFrame; unfilled: boolean };
```

`interpolatePose` clamps `t` to `[0, 1]` and returns `a` at `t = 0` and `b` at `t = 1` (49.7). Otherwise:

1. The root (`pelvis`) joint and `hipScreen` are linearly interpolated (49.5).
2. The skeleton is rebuilt from the root in the Blender's bone order (parents before children). For each Bone, `dA = boneDirection(a, bone)`, `dB = boneDirection(b, bone)`, `axis = chooseRotationAxis(dA, dB, null)`, `d = rotateDirection(dA, dB, t, axis)`. No previous axis is carried, so the function is stateless and deterministic (49.17).
3. If `dA` and `dB` are opposite within 1 degree (angle at least `π - π/180`), `d` is the direction of the nearer neighbour (`t < 0.5 ? dA : dB`, the lower frame on a tie). Opposite directions are therefore never averaged (49.2, 49.3). A zero-length direction uses the other frame's direction.
4. The Bone length is `(1 - t) * lenA + t * lenB`. `child = parent + d * length`. For Blend_Frames both lengths are the Reference_Length, so the result keeps the Reference_Length. For the raw A and B views it follows the two frames, which is continuous at both ends and removes length steps (49.4).

`poseAt` converts a fractional position to `i0 = floor(position)`, `i1 = min(i0 + 1, n - 1)`, `t = position - i0`. If either neighbour is `'unfilled'`, it returns the nearer neighbour without interpolation and `unfilled = true` (49.8). With `breakIndex` (the Hard_Cut view, set to the first Clip B frame), `i1 === breakIndex` holds frame `i0`, so the picture changes by a cut and never blends across the switch (49.18).

**Where it plugs in.** Every view draws `poseAt(...)` of its own frame array: the A view and B view use the clip, the blend view interpolates between consecutive Blend_Frames (no re-blending), and the three Comparison_View panels use their arrays, with `breakIndex` for the Hard_Cut panel. `blendPage.draw()` and `drawCompare()` replace `playback.frame` with the fractional position. The Skeleton, Frankenstein and Stick renderers take a `PoseFrame` already, so they are not changed by this item. `computeDepthCue` gains `computeDepthCueAt(frames, sources, position, previous)`, which lerps the Smoothed_Depth of frames `i0` and `i1` before ordering and sizing, so widths and darkening do not step at a frame boundary (49.9). Hip_Bounce is `poseAt(...).pose.hipScreen.y - medianHipY`; `medianHipY` still comes from the Pose_Frames only. The wiring task applies the same lerp-of-two-evaluations pattern to the facing cue, after reading `computeFacing`'s signature.

**Fractional playback time (`playback.ts`, 49.6, 49.10, 49.13).** `PlaybackState` keeps its integer `frame` and `carryMs`. New pure exports:

- `playbackPosition(s)`: `s.frame + (s.playing ? s.carryMs / MS_PER_FRAME : 0)`, clamped to `[0, length - 1]`. Paused or scrubbed state has `carryMs = 0`, so it is an exact integer and shows the exact Pose_Frame (49.6).
- `nearestFrame(s)`: `round(playbackPosition(s))`. The Frame_Readout and the scrub bar value use it (49.10).
- `followClock(s, seconds)`: replaces `followAudioClock` from `blendPage.ts`. `position = seconds * 30`, `frame = floor(position + 1e-6)`, `carryMs = (position - frame) * MS_PER_FRAME`. At the last frame it stops, as `advance` does.
- `viewPositionA(position, clipA)` and `viewPositionB(position, clipB, settings)`: the fractional versions of `viewFrameIndexA` and `viewFrameIndexB` (same clamps). The integer functions stay.
- `pause()` snaps `frame` to `nearestFrame` so a paused picture is an exact Pose_Frame. For existing states with `carryMs = 0` it is unchanged.

**Audio clock drives it (49.13).** While sound plays, `tick` already reads `audioPanel.clockSeconds()` and now calls `followClock`, so the fractional position comes from the audio clock. Without sound, `advance` carries the fraction from the wall clock. The recorder, generated beat and clip audio take their positions from the same state, so picture and sound stay within one 30 fps frame. While playing, the animation tick draws every refresh (the state is a new object every tick), and while paused it draws only when `dirty`.

**Recording at 60 fps (49.11, 49.12).** `CAPTURE_FPS` becomes the result of `chooseCaptureRate(tryRate, CAPTURE_RATES)` in `captureRate.ts`: it returns the first candidate for which `tryRate(rate)` succeeds (`canvas.captureStream(rate)` does not throw and yields a video track, whose tracks are stopped again), or `null`. The share panel probes once at mount and when the canvas is ready, shows "Recording at 60 frames per second" in `#share-fps` before recording starts, and passes `captureFps` to `createRecorder`. The recorded canvas is the blend view, drawn from the Interpolated_Pose each refresh.

**Draw budget (49.15, 49.16).** `drawBudget.ts` is a small pure class: `record(durationMs): boolean` counts consecutive callbacks above `DRAW_BUDGET_MS` and returns true (degraded) once the count reaches `DRAW_BUDGET_STREAK`; any callback within budget resets the count, and `reset()` clears degraded mode on a new pair. `tick` times `draw()` with `performance.now()`. When degraded, the views other than the blend view are drawn at the integer Sample_Rate frame (`Math.floor(position)`, redrawn only when it changes), the blend view stays interpolated, and `#draw-budget-note` says so.

### Requirement 50: Fuller hands and feet (G4, wiring)

`skeletonFigure.ts` already draws a palm with four stroked fingers and a foot with three toe strokes. The change replaces both with bone-shaped parts inside the existing `drawHand` and `drawFoot` functions. Nothing else in the file changes, and the Frankenstein and Stick renderers are not touched (50.7).

- **Hand_Figure (50.1).** Origin at the wrist, direction `u` from elbow to wrist (the existing orientation), normal `n`. A palm block of length `0.05 * scale`. Five digits fanned at fixed angles `[-0.95 (thumb), -0.42, -0.14, 0.14, 0.42]` rad from `u`, the thumb starting at the side of the palm. Each finger has a metacarpal and three phalanges (the thumb a metacarpal and two phalanges), segment lengths from a fixed table (for example index `[0.020, 0.016, 0.011, 0.009]` times `scale`), each drawn with `shaft(...)` and a `circle(...)` knuckle knob at each joint. Each joint bends by a fixed relaxed curl (0.10 rad per joint, toward the palm side), so the hand looks natural and never changes between runs (50.10).
- **Foot_Figure (50.2).** Origin at the ankle, direction from heel to toe. Three arch bones (metatarsals) between the heel and the toe point as slim shafts with knob ends, and five toes, each of two phalanges with knob ends, big toe thickest, fanned by small fixed angles. The existing heel and toe bones and knobs stay.
- **Orientation (50.3).** Both use the already-projected wrist, elbow, ankle, heel and toe points of the pose being drawn, and so follow Interpolated_Poses automatically.
- **Keep inside (50.5).** The existing `keepInside` reserves `0.13 * scale + 4` px around each wrist and `0.07 * scale + 4` around each toe. The new shapes are limited to a reach of `0.125 * scale` from the wrist and `0.065 * scale` from the toe point, so `keepInside` is not edited. The stub-canvas test (Property 18) covers it.
- **Depth cue (50.6).** The hand is drawn inside the forearm Bone's step, so it already uses that style. The Foot_Figure is drawn in the Toe Bone's step using the style of the shin Bone, the Bone that ends at the ankle, so both shapes take their depth from the wrist or ankle joint.
- **Note (50.4).** `#figure-note` (wiring task) shows "Fingers and toes are drawn, not tracked. They do not move on their own." while the Skeleton figure is selected.
- **Cut order 7 (50.11).** If cut, only the `drawHand` and `drawFoot` edits are reverted.

### Test plan per requirement

| Requirement | Test | Kind |
|---|---|---|
| 44.1, 44.2, 44.15, 44.17 | Beat_Style select defaults to Spooky, has a label, shows the active style, restarts in phase on change (fake DOM and fake context) | Example |
| 44.3 | Classic schedule and `scheduleDrum` output unchanged (existing tests still pass, offline render hash of one bar equals the stored value) | Example |
| 44.4 to 44.8, 44.11 | Offline render of each voice: kick start and end frequency, clap repeat at half a beat and 40 percent, drone chord frequencies are chord tones, bell pitch is root + 24 semitones | Integration |
| 44.9, 44.10, 44.16 | Property 24, plus the beat-jump check of 32.3 for both styles | Property, example |
| 44.12 | Accent kick uses the Spooky kick; volume and mute change the master gain for both styles | Example |
| 44.13 | 16-bar Spooky offline render peak at or below 0.891, BPM read from the estimator on the sample file | Integration |
| 44.14 | Offline render stopped mid-bar is silent 100 ms later | Integration |
| 44.18 | Owner listening judgement in `show-me/M3.md` | Manual |
| 45.1 to 45.8, 46.2, 46.4 | Property 20, plus examples: cut near start, cut near end, output of exactly 20 s | Property, example |
| 45.3, 45.4, 46.3 | Readout text and `recordWindowGradient` on fixed inputs; readout updates after a settings change | Example |
| 45.5, 33.2 | Recorder with a fake `MediaRecorder` and fake clock: `restartPlayback` is called with the window start after `start()`, the stop timer equals the window length | Example |
| 46.1, 46.5, 46.6 | Record from here button state (disabled when too short, all record controls disabled while recording) | Example |
| 47.1 to 47.3, 47.7 | `createPoseLandmarker` with a stubbed `PoseLandmarker.createFromOptions`: GPU first, CPU after a GPU rejection with the cause passed on, CPU rejection propagates; a no-`fetch` assertion in the Existing_Network_Test | Example |
| 47.4, 47.5 | `compareLandmarkSets` on synthetic offsets (pure example); `scripts/compareDelegates.mjs` run on an owner clip, result in `show-me/M1.md` | Example, manual |
| 47.6 | Sample flow test unchanged | Example |
| 48.1 to 48.4, 48.10 | Property 23 | Property |
| 48.5 | `extract` with a range on a fake video: seeks start at `range.start`, count equals the frame bound; `setClipFile` offset reaches `start(when, offset)` | Example |
| 48.6 to 48.9 | Trim note text for trimmed, untrimmed and sample slots; rejection of a 2-second video keeps the previous Clip | Example |
| 48.11 | Extraction time with and without trimming on one long owner video, in `show-me/M1.md` | Manual |
| 49.1, 49.5, 49.6, 49.8, 49.18 | `poseAt` examples: root and hip lerp, paused exact frame, unfilled neighbour, Hard_Cut break | Example |
| 49.2, 49.3, 49.4, 49.7, 49.17 | Properties 21 and 22 | Property |
| 49.9, 49.10, 49.13 | Property 25, plus depth-cue continuity example across a frame boundary | Property, example |
| 49.11, 49.12 | Property 26; recorder passes the chosen rate to `captureStream` | Property, example |
| 49.15, 49.16 | `DrawBudget` example: 29 slow callbacks do not degrade, the 30th does, one fast callback resets | Example |
| 50.1 to 50.3, 50.5, 50.6 | Stub-canvas test: five digits per hand, five toes per foot, every point inside the area (Property 18 extended), widths follow the depth cue | Example |
| 50.4, 50.7 | Note text shown for Skeleton only; Frankenstein and Stick draw calls unchanged | Example |
| 50.9, 50.10 | Same frame drawn twice gives the same recorded path calls; pose data not mutated | Example |
| 2 | Existing_Network_Test run once with a Spooky beat started and once with a recording made from a window | Integration |

### Correctness Properties for the final release changes

The pure parts of this release have clear input and output behaviour, so they get property tests. Voices, canvas drawing, the GPU delegate and `MediaRecorder` use the example and integration tests above. These properties continue the numbering of the Correctness Properties section above, and the tag format and 100-iteration minimum are the same.

### Property 20: Record window bounds and centring

*For any* output length greater than 0 and any Transition_Start and Transition_Window end inside it, the centred Record_Window has `0 <= start < end <= outputSeconds` and a length of at most 20 seconds. When the output is not longer than 20 seconds it is the whole timeline. When the output is longer than 20 seconds and the Transition_Start is at least 10 seconds from both ends, it holds 10 seconds before the Transition_Start and 20 seconds in total, within one frame (1/30 s). *For any* position, the from-here window starts at the position and ends at the smaller of position + 20 and the output length, and is marked too short exactly when it is under 1 second.

**Validates: Requirements 45.1, 45.2, 45.6, 45.7, 45.8, 46.2, 46.4**

### Property 21: Interpolation returns the exact neighbours and keeps bone lengths

*For any* two Pose_Frames, `interpolatePose` at `t = 0` equals the first frame and at `t = 1` equals the second within Identity_Tolerance. *For any* two frames and any `t` in `[0, 1]`, the length of every Bone in the result equals `(1 - t)` times its length in the first frame plus `t` times its length in the second, within Length_Tolerance, so frames with equal Reference_Lengths keep that length at every `t`.

**Validates: Requirements 49.2, 49.4, 49.7**

### Property 22: Interpolation never averages opposite directions

*For any* two Pose_Frames and any `t` in `[0, 1]`, every Bone direction in the result is a unit vector. When the two directions of a Bone are not opposite within 1 degree, the result lies on the shorter arc between them (the angle from the first plus the angle to the second equals the angle between the two, within floating-point tolerance). When they are opposite within 1 degree, the result equals the direction of the nearer frame (the first on a tie), never a vector near zero. Calling the function twice on the same input gives identical output.

**Validates: Requirements 49.2, 49.3, 49.17**

### Property 23: Trim window bounds

*For any* source length of at least 3 seconds, the window of Clip A ends at the source length and the window of Clip B starts at 0. Each window lies inside `[0, source]`, is at most 15 seconds long, and is the whole source when the source is at most 15 seconds. The number of frames extracted from it at 30 frames per second is at most 15 * 30 + 1. *For any* source shorter than 3 seconds, the result is a rejection.

**Validates: Requirements 48.1, 48.2, 48.3, 48.4, 48.7**

### Property 24: Spooky schedule uses the Classic grid and a fixed chord layer

*For any* Working_BPM, Clip beat times and timeline length, the kick, clap and hi-hat events of the Spooky schedule equal those of the Classic schedule exactly. Chord events are spaced `2 * 4 * 60 / bpm` seconds apart, the chord index cycles A minor, D minor, A minor, E minor, bell events fall on every fourth bar start, every pitch is a chord tone of its chord, and building the schedule twice gives identical output.

**Validates: Requirements 44.7, 44.8, 44.9, 44.10, 44.11, 44.16**

### Property 25: Fractional playback position agrees with the frame readout

*For any* valid playback state, `playbackPosition` lies in `[0, length - 1]`, `floor(playbackPosition) == frame` unless the state is at the last frame, and `nearestFrame` is within 0.5 of the position. *For any* state that is paused or just scrubbed, the position is an exact integer. *For any* audio-clock time inside the timeline, `followClock` gives a position equal to `seconds * 30` within 1e-6.

**Validates: Requirements 49.6, 49.10, 49.13**

### Property 26: Capture rate choice

*For any* subset of the candidate rates 60, 30, 25, 20 and 15 that the browser accepts, `chooseCaptureRate` returns the first accepted candidate in that order, and returns null when the subset is empty.

**Validates: Requirements 49.11, 49.12**

**Property count.** The design now has 26 correctness properties: Properties 1 to 19 above and Properties 20 to 26 here. Each is one fast-check test with at least 100 runs and the tag **Feature: posecraft-mashup-video, Property {number}: {property title}**. Generators for Properties 21 and 22 reuse `test/poseGenerator.ts` and add a case that builds frames with opposite Bone directions on purpose.
