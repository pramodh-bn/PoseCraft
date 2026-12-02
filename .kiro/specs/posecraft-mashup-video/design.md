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
- Requirement 39.1 describes the merge `dev` into `main` by pull request. That merge, and the Release_Tag of Requirement 39.2, happen only on the owner's go-ahead and before the official close, Friday 4 December 2026, 2:00 PM PT.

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
3. **The sample pair cannot be tempo-matched inside 0.85x to 1.15x.** With A at 66.5 (or 133) and B at 94.5, the candidates are 66.5, 133 and 94.5. Every pairing needs a scale of about 1.41 or 0.71, which is outside the Speed_Scale_Range. The Requirement 20.3 fallback therefore applies to the sample pair: both Clips play at Speed_Scale 1, a warning is shown and a Bar_Boundary_Cut is offered. The Working_BPM falls back to the Clip_BPM of the higher-Confidence Clip, which is A at 66.5 BPM. A generated beat at 66.5 BPM would sound slow against a dancer who may really be dancing at 133. This is raised as an owner decision for Pass 2 (risks and owner decisions). No requirement is changed here.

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

**Limits of this spike.** Requirement 21.1 asks for a comparison on the sample clips and at least 2 clips that have audio. The sample clips have no audio (pose JSON only). No audio-bearing clip was available to this pass, and neither package may be added to the project yet, so the comparison above rests on package inspection and the synthetic run. The empirical comparison on at least 2 real clips with audio is the first task of the M1 audio work, and `design.md` is updated with its numbers. Audio beat detection is cuttable (cut order 4). If it is cut, `design.md` records that no Beat_Detector library was added (Requirement 21.4), and the interface and the file input are not built.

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

**Panel (9).** `tempoPanel.ts` shows, for each loaded Clip: Tempo_Source, Clip_BPM (suffix "estimate" for a motion estimate, 9.2), Confidence as a number and a bar, a low-confidence message when below 0.5, a message "no beat term is applied, current cut kept" for source `none` (9.3, 13.8), the controls (tap button, BPM field, x2, /2, Beat_Offset slider with a reset button, source selector), and a file input for a separate audio file when needed (15.1). For the pair it shows Working_BPM, whether it is "selected automatically" or "set by you" (9.1), Speed_Scale_A, Speed_Scale_B, Total_Scaling, the Clip the Working_BPM derives from (20.10) and the warning of 20.3 when present. The panel re-renders from one function of `(ClipTempo A, ClipTempo B, override, hasAudio flags)`. Selection is O(candidates squared) with fewer than 10 candidates, so the update is synchronous and well within 200 ms (9.4, 20.11). Cut-point search is the only slow part and is debounced by 100 ms and shown as "updating cut".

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
7. If the tie set is empty (no feasible candidate), apply the fallback (20.3): both scales 1, `warning: 'out-of-range'` carrying the computed Speed_Scale values of the nearest candidate and the range, `offerBarBoundaryCut: true`, `origin: 'fallback'`, and `bpm` equal to the override when there is one, otherwise the Clip_BPM of the higher-Confidence Clip (Clip A when equal).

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

### Audio detection and the separate-audio-file fallback (`src/audio/audioBeat.ts`, Requirements 14, 15; cuttable cut order 4)

- **Usable_Audio.** After a video Clip loads, the page keeps the `File`. `decodeClipAudio(file)` reads it with `file.arrayBuffer()` (a local read, no network) and `AudioContext.decodeAudioData`. The Clip has Usable_Audio when the result has at least 1 second of samples (glossary). Sample Clips have no `File` and no audio, so they never reach this code (3.2).
- **Detection (14.1, 14.2).** The decoded channels are mixed to mono and passed to the `AudioBeatDetector` interface, `detect(samples, sampleRate) -> { bpm, beatTimes, confidence } | null`, implemented with `beatTrack` from `@audio/beat` inside a module Web Worker so the main thread is not blocked. Audio longer than 60 seconds is truncated to the first 60 seconds. Beat times are in Clip time on the assumption that the audio and video tracks start together.
- **Confidence mapping.** The raw confidence of `@audio/beat` was 0.43 to 0.49 on clean synthetic clicks (Spike 2), so it cannot be compared directly with 0.5. The design maps `confidence = clamp(raw / 0.5, 0, 1)` as a starting calibration, to be checked on real clips in the M1 audio task and recorded. The motion and audio confidences are therefore comparable on a 0 to 1 scale only approximately; the panel shows which source each number comes from.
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

The M1 Show_Me_Check (`show-me/M1.md`) records the screenshot or recording, the three-pair comparison of Requirement 22, the Provisional_Count table above with its labels, and the finding that the sample pair falls into the out-of-range fallback.

## Components and Interfaces

The M1 component interfaces are specified in "Stage M1 detailed design" above (estimator, beat grids, tap tempo, tempo-source chain, Working_BPM selection, `scaleClip`, beat-phase term, cut search objective, audio detector interface, tempo panel). The component interfaces of Stages M2 to M5 are written in Pass 2.

## Data Models

The M1 data models are the TypeScript shapes in "Data types (`src/tempo/tempoTypes.ts`)" above. The data models of Stages M2 to M5 (figure style, comparison state, audio source state, recording state) and the consolidated model are written in Pass 2.

## Pass 2 pending

The following sections are not written yet and are the scope of Pass 2:

- Stage M2 detailed design: the Frankenstein_Figure drawing and the Figure_Style_Toggle, the originality decisions, and the three-way Comparison_View with the Master_Control.
- Stage M3 detailed design: audio source options, the Generated_Beat synthesis and scheduling at the Working_BPM, accent placement, the clip audio and uploaded-track Crossfade, and the no-beat-jump check.
- Stage M4 detailed design: the Recorder, format selection, the 20-second limit and the unsupported-browser path.
- Stage M5 detailed design: README, GitHub Pages check, merge and tag, closing task 8 of the earlier spec, submission materials.
- Cross-cutting design: network-request test extension, no-copyrighted-music rule, `.gitignore` and tracking check (Requirement 42), the Deploy_Workflow stability rule.
- Data Models section.
- Correctness Properties (after the prework analysis of the acceptance criteria), including the selection properties named above.
- Error Handling section.
- Testing Strategy section, including property-based test configuration and the rule not to pin Clip B's Confidence.
- Steering files and hooks.
- Risks and owner decisions, including: the sample pair falling outside the 0.85x to 1.15x range with a generated beat at 66.5 BPM, the octave reading of Clip A, the audio confidence calibration, the manual-Clip tempo-value interpretation, and the tie-break order added to Requirement 20.7.
