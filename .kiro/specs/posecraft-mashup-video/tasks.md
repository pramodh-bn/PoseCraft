# Implementation Plan: PoseCraft Mashup Video

## Overview

The plan follows the stage order of the design: shared setup, then M1 (beat alignment), M2 (Frankenstein figure and comparison view), M3 (audio crossfade), M4 (share video) and M5 (packaging). The language is TypeScript with Vite, Vitest and fast-check, as in the existing project.

Rules that apply to every stage:

- Each stage works on its own branch, created from the current `dev`: `feature/mashup-m1-beat-alignment`, `feature/mashup-m2-frankenstein-figure`, `feature/mashup-m3-audio-crossfade`, `feature/mashup-m4-share-video`, `feature/mashup-m5-packaging`. The one-off setup work uses `feature/mashup-setup`.
- Each stage ends with a show-me file `show-me/Mn.md` (a screenshot or short recording plus a plain-English note on what was built and decided), then a pull request into `dev`, then an owner review checkpoint. A pull request is opened but never merged by the agent. The owner merges after reviewing the show-me check. A stage is not done because tests pass (Requirement 11.3).
- `main` is not touched until the owner decides to ship. Merging to `main` redeploys the Judged_App, so the merge and the `v1.0.0` tag sit behind explicit owner go-ahead steps in task 6.
- Show-me files live in `.kiro/specs/posecraft-mashup-video/show-me/`.
- Cut order, if time runs short: Cut-1 share video (Stage M4), Cut-2 accent placement (Requirement 29), Cut-3 comparison view (Requirement 26), Cut-4 audio beat detection and clip-audio crossfade (Requirements 14, 15, 30 and the clip-audio parts of 27). These tasks are marked in their text and stay non-optional unless the requirements mark them optional. Never cut: motion tempo estimate, manual tempo, generated beat, Frankenstein figure.
- Existing blend-test-page invariants (A-with-A identity, constant bone lengths) are required regression checks (Requirement 8). The blend-test-page `test/` folder holds no tests yet, so these checks are written as part of this plan.
- Property tests the design marks as optional carry `*`. Example, integration and acceptance checks from the design's Testing Strategy are not optional.
- No task adds a network call that carries video, audio or landmark data (Requirement 2). No task adds copyrighted music (Requirement 4).

## Tasks

- [x] 1. Shared setup: branch, tracking check, steering, hooks, network-test harness
  - [x] 1.1 Create the setup branch from `dev`
    - Create `feature/mashup-setup` from the current `dev`
    - _Requirements: 7.1, 42.1_

  - [x] 1.2 Add the tracking-rule check and type-check scripts
    - Add `scripts/checkTracking.mjs` that runs `git check-ignore -v` on `clips` and a file inside `clips`, and asserts both are ignored
    - Run `git check-ignore -v` on `.kiro`, `.kiro/specs/posecraft-mashup-video/requirements.md`, `PRODUCT-BRIEF.md`, `KICKOFF.md`, `notebooks`, `public/samples/a.json`, `README.md` and `.github/workflows/deploy.yml`, and assert that none is ignored
    - Run `git ls-files clips` and assert empty output
    - Add npm scripts `check-tracking` (`node scripts/checkTracking.mjs`) and `typecheck` (`tsc --noEmit`)
    - Make no change to `.gitignore` unless the check shows it deviates from the list in Requirement 42.2
    - _Requirements: 7.2, 7.4, 42.2, 42.3, 42.4, 42.5, 42.6_

  - [x] 1.3 Create the steering file (approved by the owner on Dec 2)
    - Create `.kiro/steering/posecraft-mashup-constraints.md` (always included) as proposed in the design's "Steering and hooks" section. The owner approved it on Dec 2 ("Approve all three")
    - State the hard constraints: no network request carries video, audio or landmark data, no copyrighted music, no invented tempo, and the Speed_Scale_Range of 0.85 to 1.15
    - Create nothing beyond what the owner approved
    - _Requirements: 2.1, 4.1, 10.1, 12.8_

  - [x] 1.4 Create the hooks (approved by the owner on Dec 2)
    - Create the hooks described in the design's "Steering and hooks" section. The owner approved them on Dec 2 ("Approve all three")
    - Hook 1: `PostFileSave` on `\.ts$` running `npm run typecheck`
    - Hook 2: `PostFileSave` on paths under `clips/`, `.kiro/` and `.gitignore` running `npm run check-tracking`
    - Do not add a hook that runs the property tests on save
    - _Requirements: 7.2, 42.6_

  - [x] 1.5 Build the no-network test harness (Existing_Network_Test)
    - The repository has no existing network test under `test/`. Check `scripts/` and the blend-test-page tasks first, and reuse a test if one exists
    - Otherwise create `test/noNetwork.ts`: a helper that installs spies on `fetch`, `XMLHttpRequest`, `WebSocket` and `navigator.sendBeacon`, records every call, and flags any body that is a Blob, ArrayBuffer, typed array, or landmark JSON
    - Add `test/noNetwork.test.ts` with a baseline scenario for the existing video load and landmark extraction paths, and a source scan asserting that `src/tempo`, `src/audio` and `src/share` contain no `fetch(`, `XMLHttpRequest`, `WebSocket` or `sendBeacon`
    - Later stages add scenarios to this file
    - _Requirements: 2.1, 2.3, 2.4_

  - [ ]* 1.6 Write tempo-domain test generators
    - Create `test/tempoGenerators.ts` with fast-check arbitraries for `ClipTempoView`, beat-time arrays, tap sequences and `BeatEvent` inputs
    - Create a small Clip arbitrary in `test/clipGenerator.ts` if `test/poseGenerator.ts` from blend-test-page task 9.1 does not exist yet, and reuse that file when it does
    - Confidence arbitraries always range over 0 to 1, and no test pins Clip B's Confidence to one number
    - _Requirements: 12.4, 13.1, 16.2_

  - [x] 1.7 Run checks and open the setup pull request
    - Run `npm test`, `npm run typecheck` and `npm run check-tracking`
    - Open a pull request from `feature/mashup-setup` into `dev`. Do not merge it and do not touch `main`
    - _Requirements: 42.6_

  - [x] 1.8 Checkpoint - the owner reviews and merges the setup pull request
    - Ask the owner to review the setup pull request and merge it into `dev` before M1 starts. Ensure all tests pass, ask the user if questions arise.

- [x] 2. Stage M1: beat alignment
  - [x] 2.1 Create the M1 branch from `dev`
    - Create `feature/mashup-m1-beat-alignment` from the current `dev`
    - _Requirements: 8.4_

  - [x] 2.2 Define tempo types and constants
    - Create `src/tempo/tempoTypes.ts` with `TempoSourceName`, `TempoEstimate`, `ClipTempo`, `ClipTempoView`, `WorkingTempo` (including `fallbackReason` and `fallbackClip`)
    - Put every tolerance in this file: `SPEED_SCALE_MIN`, `SPEED_SCALE_MAX`, `LOW_CONFIDENCE_THRESHOLD`, `SCALING_TIE_MARGIN`, `POSE_TERM_TOLERANCE`, `TEMPO_TOLERANCE`, `MANUAL_BPM_MIN`, `MANUAL_BPM_MAX`, `MOTION_BPM_MIN`, `MOTION_BPM_MAX`, `BEAT_OFFSET_LIMIT_MS`
    - _Requirements: 9.1, 10.1, 12.4, 13.1, 16.5, 18.1, 19.4, 20.7, 23.2_

  - [x] 2.3 Implement the motion tempo estimator (never cut)
    - Create `src/extract/motionTempo.ts` with `estimateMotionTempo(clip)` using the FUSED method (ACFenh times COMB) from Spike 1
    - Build the Joint_Speed_Signal from the hip, knee and wrist joints relative to the pelvis, skip Unfilled_Frames, and return BPM in 60 to 180, beat times, Accent_Points (peaks and sharp slowdowns), Confidence (`0.5 * stability + 0.5 * margin`) and source `'motion estimate'`
    - Return `null` for Clips under 90 usable frames or a flat signal
    - Make the function deterministic and yield to the event loop between the six analyses so no chunk blocks input for 100 ms
    - Use no audio and no constant BPM
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9_

  - [x] 2.4 Write example tests for the motion tempo estimator
    - Run the estimator on `public/samples/a.json` and `public/samples/b.json`: BPM in 60 to 180, Confidence in 0 to 1, beat times ascending, repeat call gives an identical result
    - Check that Unfilled_Frames are ignored, that a short or flat Clip returns `null`, and that analysis time stays under 100 ms for a 600-frame Clip
    - Do not pin Clip B's Confidence to an exact value
    - _Requirements: 12.2, 12.3, 12.4, 12.5, 12.6, 12.9_

  - [ ]* 2.5 Write property test for motion tempo range
    - **Property 1: Motion tempo estimate stays in range**
    - **Validates: Requirements 12.2, 12.4**

  - [ ]* 2.6 Write property test for estimator determinism
    - **Property 2: Motion tempo estimate is deterministic**
    - **Validates: Requirements 12.6, 12.8**

  - [x] 2.7 Implement beat grids, x2 and /2, and beat offset
    - Create `src/tempo/beatGrid.ts` with `gridAt`, `applyOctave` (derived from a stored exponent so x2 then /2 is exact) and `applyOffset` (shifts beat times and Accent_Points)
    - Reject an octave step that would put the BPM outside 40 to 240, and keep the previous value
    - A manual grid starts at the estimate's first beat when one exists, else at the first Accent_Point, else at 0
    - _Requirements: 16.6, 17.1, 17.2, 17.3, 17.4, 17.5, 18.1, 18.2, 18.4_

  - [ ]* 2.8 Write property test for x2 and /2
    - **Property 5: x2 then /2 is the identity (and vice versa)**
    - **Validates: Requirements 17.5**

  - [ ]* 2.9 Write property test for beat offset
    - **Property 6: Beat offset shifts every beat time uniformly**
    - **Validates: Requirements 18.2**

  - [x] 2.10 Implement tap tempo and the BPM field (manual tempo, never cut)
    - Create `src/tempo/tapTempo.ts` with the pure `tap(state, nowMs)` machine (reset after 3000 ms, BPM from 4 taps rounded to one decimal) and `parseBpmField(text)` (rejects non-numbers and values outside 40 to 240 with a message that names the field and the range)
    - The same machine serves each Clip and the pair-level button
    - Provide the pair-level x2 and /2 on the Working_BPM_Override under the 40 to 240 rule, and a reset-to-automatic helper
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5, 16.7, 16.8, 17.4, 17.7_

  - [ ]* 2.11 Write property test for tap tempo
    - **Property 4: Tap tempo matches the mean-interval formula**
    - **Validates: Requirements 16.2**

  - [x] 2.12 Implement the tempo-source chain
    - Create `src/tempo/tempoSource.ts` with `resolveClipTempo(clipTempo, hasUsableAudio)` following the priority in design "Tempo-source chain": manual wins, then chosen audio, then motion (with low-confidence fall-through to audio), then audio, then none
    - Compute `clipBpm = baseBpm * 2^octaveExponent` and the beat times with offset
    - A source of `none` means no Beat_Phase_Term and the Current_Cut is kept
    - _Requirements: 9.1, 9.2, 9.3, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8_

  - [ ]* 2.13 Write property test for the tempo-source chain
    - **Property 3: Tempo-source chain follows the stated priority order**
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.7**

  - [x] 2.14 Implement Working_BPM selection
    - Create `src/tempo/workingBpm.ts` with `selectWorkingBpm(a, b, override)`
    - Build the Candidate_Set (no Octave_Alternatives for a manual Clip), compute Speed_Scale and Total_Scaling, keep feasible candidates, apply the tie rules (higher Confidence, exact before alternative, Clip A, lower BPM)
    - Implement the single-Clip rule, the no-Clip rule, the override rule and the out-of-range fallback with `fallbackReason`, `fallbackClip`, both scales 1 and `offerBarBoundaryCut`
    - Use only Clip_BPM values, their Octave_Alternatives and the user override
    - _Requirements: 10.1, 10.2, 13.9, 13.10, 16.7, 16.9, 20.1, 20.2, 20.3, 20.7, 20.9, 20.10, 20.12_

  - [x] 2.15 Write example tests for Working_BPM selection, including the sample-pair fallback
    - Regression guard: with the sample pair's estimator output, the selection reproduces the documented out-of-range fallback (both scales 1, warning with the computed scales, Bar_Boundary_Cut offered, Working_BPM equal to the higher-Confidence Clip's Clip_BPM)
    - Cover the tie-break order, the single-Clip rule, the no-Clip rule, an override inside and outside the range, and a manual Clip without alternatives
    - Cover that equal Clip_BPM values give that BPM with both scales 1
    - _Requirements: 13.9, 13.10, 16.9, 20.2, 20.3, 20.7, 20.13, 23.5_

  - [ ]* 2.16 Write property test for Working_BPM optimality and scale bounds
    - **Property 9: Working_BPM selection is optimal and scale-bounded**
    - **Validates: Requirements 20.2, 20.3, 10.1, 10.2, 23.8**

  - [ ]* 2.17 Write property test for determinism and the identity case
    - **Property 10: Working_BPM selection is deterministic, and equal tempos select themselves**
    - **Validates: Requirements 20.12, 23.5**

  - [x] 2.18 Implement time scaling and the Blender reference option
    - Create `src/blend/timeScale.ts` with `scaleClip(clip, s)` (same object when `s === 1`, linear resampling at 30 frames per second, frame `source` rules from the design) and `toOutputFrames(times, s)`
    - Add the optional `options?: { referenceClip?: Clip }` argument to the Blender constructor in `src/blend/blender.ts` so Reference_Lengths come from the original Clip A. Behaviour without the option stays identical
    - _Requirements: 8.1, 8.2, 20.5, 20.6, 20.8_

  - [x] 2.19 Write regression tests for the existing blend invariants
    - A-with-A identity: one Clip as both A and B, matching cut points, both Speed_Scale values 1, Blend_Frames equal Clip A frames within Identity_Tolerance
    - Constant bone lengths: every Bone in every Blend_Frame within Length_Tolerance of its Reference_Length at scales 1, 0.85 and 1.15, using the sample pair
    - Check that all coordinates stay finite and that the Fit_Constraint holds on the scaled Clips
    - These tests stay in the suite for every later stage
    - _Requirements: 8.1, 8.2, 8.3, 20.5_

  - [ ]* 2.20 Write property test for scaled hip velocity
    - **Property 11: Scaled hip velocity is consistent with playback speed**
    - **Validates: Requirements 20.6**

  - [ ]* 2.21 Write property test for scaling identity and bone lengths
    - **Property 12: Time scaling preserves identity and bone lengths**
    - **Validates: Requirements 8.1, 8.2, 20.5**

  - [x] 2.22 Add the Beat_Phase_Term and the beat-aware search
    - First record the current `findCutPoint` output on the sample pair as a regression expectation
    - Refactor `src/extract/cutPointSearch.ts` so the search takes an `objective(a, b) => number | null` callback. Keep the tier logic, the exports and the `findCutPoint` signature unchanged. Export `poseTerms`
    - Create `src/extract/beatPhase.ts` with the phase arrays, `beatPhaseTerm` (weight set as a ratio of the median Pose_Terms, starting at 0.5) and the beat-aware search: eligible only when Pose_Terms are within `POSE_TERM_TOLERANCE` of the Current_Cut, with the "beat term not applied" result when the Current_Cut is returned
    - Apply the term only when both Clips have a Tempo_Source other than `none`. Keep the Fit_Constraint and unfilled-frame rule
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.7, 8.3_

  - [x] 2.23 Add the bar-boundary cut
    - Add bar boundaries (every 4th beat from the first beat) and the bar-boundary objective to `src/extract/beatPhase.ts`, with the Fit_Constraint
    - Report "not enough beats" and keep the previous cut when no pair qualifies
    - _Requirements: 20.3, 20.4_

  - [ ]* 2.24 Write property test for the Beat_Phase_Term
    - **Property 7: Beat-phase term is zero on-beat and non-decreasing with distance**
    - **Validates: Requirements 19.2**

  - [ ]* 2.25 Write property test for the pose-term tolerance
    - **Property 8: Beat-aware cut never worsens pose terms beyond tolerance**
    - **Validates: Requirements 19.4**

  - [x] 2.41 Generate original test songs (owner-requested, Cut-4; 2.26 depends on this task)
    - The owner asked for this in these words: "for M1 can you make up some songs I know you can do it"
    - Write `scripts/makeTestSongs.mjs`, a dependency-free Node script that synthesises at least 4 short original songs, 15 to 30 seconds each, as 44.1 kHz mono or stereo 16-bit WAV files
    - Use oscillators and noise only: kick, snare or clap, hi-hat, a bass line, and a simple melody over a chord progression that the script defines. Use no samples, no recordings, no vocals and no existing melodies
    - Give each song a known tempo chosen to span the Standard_Tempo_Range list, for example 92, 105, 128 and 140 BPM with a half-time feel
    - Include one song with a tempo-ambiguous pattern (for example a strong half-time feel) and one with swing or syncopation, so the detectors are tested beyond a metronome
    - Write the songs to `test-assets/songs/` together with `test-assets/songs/manifest.json`, which gives for each song its true BPM, its beat times and the generator settings (seed, patterns, chords, swing amount)
    - Add the npm script `make-songs` (`node scripts/makeTestSongs.mjs`)
    - Commit the generated files (owner rule: track everything except `clips/`). State the size of each file and the total in the pull request. If the total exceeds 5 MB, lower the sample rate until it fits and record the rate in the manifest
    - State in the script header and in `show-me/M1.md` that these are synthetic songs whose true tempo is known exactly. They are a precise check of tempo accuracy but an easier test than recorded music, and they do NOT replace a real audio-bearing dance clip for the judged check
    - Add a Vitest check that the script's output is deterministic, that each file is a valid WAV of 15 to 30 seconds, and that the manifest beat times match the manifest BPM
    - _Requirements: 4.1, 21.1, 42.1_

  - [x] 2.26 Compare the beat-detection libraries on audio input (Cut-4, the first audio sub-task, depends on 2.41)
    - The design owes this comparison (Requirement 21.1). Use the synthetic songs from task 2.41 as the audio inputs, plus the sample clips (note in the record that the sample clips have no audio, so they give no audio result). Record the songs as "synthetic songs (owner-requested)"
    - Still ask the owner for real audio-bearing dance clips the owner owns (at least 2), without blocking on the answer. Do not commit those clips. If they arrive, add their results to the record, and say that the synthetic songs do not replace a real clip for the judged check
    - Install `web-audio-beat-detector` and `@audio/beat` in a temporary folder outside the project, run both on the songs (and on any real clips), and compare BPM, beat times, time taken and failures
    - Report each detector's BPM error against the true BPM in `test-assets/songs/manifest.json`, per song, and note that the true tempo is exact, so this is a precise but easier test than recorded music
    - Check the raw confidence range of `@audio/beat` on real clips and set the mapping constant that replaces the provisional `raw / 0.5`
    - Record the library chosen, the results and the reason in `design.md` under Spike 2, and remove the temporary folder
    - If Cut-4 is applied instead, record in `design.md` that no Beat_Detector library was added
    - _Requirements: 14.1, 21.1, 21.2, 21.4, 4.1, 42.1_

  - [x] 2.27 Implement audio decoding and beat detection (Cut-4)
    - Add the chosen library as a dependency
    - Create `src/audio/audioBeat.ts` with `decodeClipAudio(file)` (local read, Usable_Audio means at least 1 second), the `AudioBeatDetector` interface, a module Web Worker implementation (truncating to 60 seconds), the confidence mapping from 2.26, and the separate-audio-file fallback logic
    - On no BPM, fall through to the next source and name the Clip. On decode failure, return a message naming the Clip and the file. On an unsupported format, return a message naming the file and the supported formats
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 15.1, 15.2, 15.3, 5.2, 5.3, 2.2_

  - [x] 2.28 Write tests for the audio detector wrapper (Cut-4)
    - Vitest: synthetic click tracks at 90, 120 and 133 BPM give a BPM within 3 percent, beat times and a mapped Confidence in 0 to 1
    - Cover the no-BPM fall-through and the decode-failure message
    - Run the detector once on the 2 real audio clips from 2.26 outside the repository, and note the result for `show-me/M1.md`
    - _Requirements: 14.1, 14.2, 14.4, 15.1, 15.3, 5.2_

  - [x] 2.29 Build the tempo panel
    - Create `src/ui/tempoPanel.ts`, rendered from one function of both ClipTempo states, the override and the audio flags
    - Per Clip: Tempo_Source, Clip_BPM (labelled "estimate" for a motion estimate), Confidence, tap button, BPM field, x2, /2, Beat_Offset slider with reset, source selector, low-confidence message, "no beat term, current cut kept" message
    - Per pair: Working_BPM, automatic or user-set, Speed_Scale_A and B, Total_Scaling, the Clip it derives from, pair-level tap, BPM field, x2, /2 and reset-to-automatic, and the out-of-range warning
    - Add `explainFallback(a, b, w)` with the four parts of the design (why, computed scales, what happens, which tempo the beat uses and why)
    - Use native controls with labels and visible focus. Show failures in one live region until dismissed or a new action starts. Update within 200 ms
    - _Requirements: 5.1, 5.6, 9.1, 9.2, 9.3, 9.4, 13.5, 13.8, 16.1, 16.8, 17.1, 18.1, 18.4, 20.10, 20.11, 20.13_

  - [x] 2.30 Write example tests for the tempo panel texts
    - A Clip with Confidence just below 0.5 shows the low-confidence message and highlights the manual controls
    - `explainFallback` for the sample pair names the Clip_BPM values, the computed scales, "both clips play at their original speed", the Bar_Boundary_Cut offer, and the Clip_BPM the beat uses with the reason (higher Confidence or override). It returns `null` when no warning applies
    - A `none` source shows the "no beat term" message. Controls have accessible names
    - _Requirements: 5.1, 9.3, 13.5, 13.8, 20.13_

  - [x] 2.31 Wire tempo state and scaled Clips into the page
    - In `src/ui/blendPage.ts` and `src/main.ts`, run the estimator when a Clip is built (without blocking input), hold `ClipTempo` per Clip and the override, run `selectWorkingBpm`, and build scaled Clips with `scaleClip`
    - Pass the scaled Clips to the Blender with the original Clip A as `referenceClip`, set `PlaybackState.length` from the scaled output, and feed the scaled Clips to the A and B views
    - Mount the tempo panel. Re-map hand-edited Transition_Settings by source time when a scale changes, and tell the user
    - _Requirements: 3.4, 9.4, 12.1, 20.5, 20.8, 20.11_

  - [x] 2.32 Wire the beat-aware cut into the page
    - Run the search when the tempo, Working_BPM, override or Beat_Offset changes (debounced 100 ms, shown as "updating cut")
    - Show the Beat_Phase_Term, the Pose_Terms, the distance to the nearest beat in milliseconds, and the "beat term not applied" message
    - Add the `BEAT_AWARE_DEFAULT` constant, a cut-style selector, the restore control behaviour (Beat_Aware_Cut when it exists, else Current_Cut), and the bar-boundary button with its "not enough beats" message
    - _Requirements: 18.3, 19.1, 19.5, 19.6, 19.7, 20.4, 22.3, 22.4_

  - [x] 2.33 Wire the sample flow and the audio inputs
    - Make the Sample_Button load the pair, run the estimator on both Clips, select the Working_BPM, propose the Beat_Aware_Cut and show the Working_BPM, each Clip_BPM and Confidence with no Hand_Count. Keep the blend-test-page sample flow working and set the Generated_Beat as the Audio_Source flag for later stages
    - Keep the `File` of each video, decode its audio, run the detector, show the separate-audio-file input when decoding fails, and add the audio option to the source selector (Cut-4)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 13.3, 13.4, 14.1, 15.1, 15.2, 15.3_

  - [x] 2.34 Extend the network test with the M1 scenarios
    - Add scenarios to `test/noNetwork.test.ts`: select a local audio file, decode a Clip's audio track, run beat detection, and run the tempo flow on the sample pair. Assert no request carries audio or landmark data
    - Keep the existing scenarios passing
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [x] 2.35 Build the cut comparison helper
    - Add `scripts/compareCuts.mjs` (or a test helper) that takes two pose JSON files and prints, for the Current_Cut and the Beat_Aware_Cut, the Transition_Settings, the Beat_Phase_Term and the Pose_Terms
    - _Requirements: 22.1, 22.2_

  - [x] 2.36 Compare the cuts on 3 Clip pairs and set the default (done-when rule)
    - Run the helper on 3 pairs: the sample pair and 2 more pairs. Use `npm run export-samples` on the owner's clips to make the pose files, and ask the owner for the pairs. Do not commit the owner's clips
    - Ask the owner to judge, for each pair, which cut looks and sounds better, and record the settings, both terms and the judgement for each pair for `show-me/M1.md`
    - Done when: if the Beat_Aware_Cut is judged better on at least 2 of 3 pairs, set `BEAT_AWARE_DEFAULT` to true. Otherwise set it to false and keep the Beat_Aware_Cut as an option
    - Tune the beat-term weight ratio on these pairs and record the final value
    - _Requirements: 22.1, 22.2, 22.3, 22.4_

  - [x] 2.37 Write the tempo accuracy test with Hand_Count and Provisional_Count handling
    - Create `test/handCounts.ts` with a `null` Hand_Count per sample Clip and an automated test that runs the estimator on both sample files
    - When a Hand_Count exists, assert the BPM is within `TEMPO_TOLERANCE` (3 percent) of it. Report an exact double or half as an Octave_Error and not a pass, and state whether x2 or /2 corrects it
    - When no Hand_Count exists, the test reports "no Hand_Count supplied" and does not fail, and the Provisional_Count comparison is printed as "agrees with provisional guess (not independent)" and never counted as a pass of the independent check
    - Keep the BPM of a Provisional_Count only in `show-me/M1.md`, never in the requirements
    - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.6, 23.7, 23.11, 23.12, 23.13_

  - [x] 2.38 Write show-me/M1.md
    - Add a screenshot or short recording of the sample pair (no copyrighted music, no private footage) and a plain-English note on what was built and decided
    - Include the Provisional_Count table from the design, labelled provisional and "not independent", with the evidence, the statement that a count from the same motion analysis is not an independent check, the owner's delegation verbatim ("hand counts you guess the standard counts"), and the estimate next to its nearest Standard_Tempo_Range. Record that no Hand_Count has been supplied while that is true, and ask the owner for tap counts
    - Include the "Sample pair fallback" section: the explanation text as the running app shows it, the Clip_BPM and Confidence of both Clips taken from the app, and the owner's decision "keep the rule"
    - Include the 3-pair comparison from 2.36 and the final `BEAT_AWARE_DEFAULT` value
    - Include the audio-library result from 2.26
    - Make no request for a stage to be marked done because tests pass
    - _Requirements: 11.1, 11.2, 11.4, 20.13, 20.14, 22.2, 23.1, 23.6, 23.9, 23.10, 23.11, 23.12, 21.2_

  - [x] 2.39 Run all checks and open the M1 pull request
    - Run `npm test`, `npm run build`, `npm run typecheck` and `npm run check-tracking`
    - Open a pull request from `feature/mashup-m1-beat-alignment` into `dev`. Do not merge it and do not touch `main`
    - _Requirements: 8.3, 11.3, 42.6_

  - [x] 2.40 Checkpoint - the owner reviews the M1 show-me check
    - Ask the owner to read `show-me/M1.md`, answer the open items (hand counts, the 3-pair judgement, the audio clips), and merge the M1 pull request into `dev` before M2 starts. Ensure all tests pass, ask the user if questions arise.

- [x] 3. Stage M2: Frankenstein figure and comparison view
  - [x] 3.1 Create the M2 branch from `dev`
    - Create `feature/mashup-m2-frankenstein-figure` from the current `dev`, after the M1 pull request is merged
    - _Requirements: 8.4_

  - [x] 3.2 Implement the Frankenstein figure renderer (never cut)
    - Create `src/ui/frankensteinFigure.ts` with `patchStyleFor` (deterministic per Bone and side) and `drawFrankensteinFigure`
    - Reuse `projectPose`, `keepInside` and `viewScale` unchanged so the Follow_Camera, Drawing_Scale and Keep_Inside_Margin rules match the Stick_Figure
    - Draw limb panels with different patterns for left and right, a seam and a row of stitches at every joint (a stitched cap at end joints), a rounded head, and no neck bolts. Use an abstract patchwork palette with no reference to any studio's character
    - Inside the Transition_Window, tint each Bone as Clip A when the Blend_Weight is below 0.5 and as Clip B otherwise
    - _Requirements: 24.1, 24.2, 24.3, 24.6, 24.7, 25.1, 25.2, 25.3_

  - [x] 3.3 Write example tests for the figure
    - With a mock canvas context on a fixed sample frame, assert that seam and stitch drawing ran for every Bone and joint, the head is a rounded shape, nothing is drawn as a neck bolt, and left and right panels use different styles
    - Assert `patchStyleFor` returns the same style for the same Bone on every call
    - Assert drawing does not change the pose data
    - _Requirements: 24.1, 24.2, 24.3, 25.2, 25.3_

  - [x] 3.4 Add the Figure_Style_Toggle
    - Wire the toggle into `src/ui/canvasView.ts` and `src/ui/blendPage.ts` as a native button with an accessible name and a visible focus ring
    - Default to the Frankenstein figure. Redraw all views at the current playback position within 100 ms
    - Pass the Blend_Weight to the blend view inside the Transition_Window
    - _Requirements: 5.1, 24.4, 24.5, 24.7, 24.8_

  - [x] 3.5 Implement the comparison view builder (Cut-3)
    - Create `src/ui/comparisonView.ts` with `buildComparisonViews`: the Hard_Cut frames, the Plain_Interpolation (existing Blender, unscaled Clips, Current_Cut) and the beat-aware blend (scaled Clips, Beat_Aware_Cut, or the Current_Cut when no Tempo_Source applies)
    - Drive all three views from one `PlaybackState` whose length is the longest view, hold the last frame of shorter views, and pause at the end
    - _Requirements: 26.1, 26.3, 26.4, 26.6, 26.7, 26.8_

  - [x] 3.6 Write integration tests for the comparison view (Cut-3)
    - On the sample pair, check that the three views stay within 1 frame of each other across play, pause, scrub and the end of the timeline, that shorter views hold their last frame, and that all views pause at the end
    - Check that the Plain_Interpolation equals the Blender output with unscaled Clips and the Current_Cut, and that the third view is labelled "no beat term" when a Tempo_Source is `none`
    - _Requirements: 26.1, 26.4, 26.5, 26.6, 26.7, 26.8_

  - [x] 3.7 Wire the comparison view into the page (Cut-3)
    - Add three labelled canvases, the Master_Control (play, pause, scrub) as native keyboard-operable controls, and the view labels. Use the figure style toggle on all three
    - _Requirements: 5.1, 26.1, 26.2, 26.3, 26.8_

  - [x] 3.8 Re-run the blend regression checks with the new renderer
    - Confirm the tests of 2.19 (A-with-A identity, constant bone lengths) still pass, and that the renderer and the comparison view write nothing back into the Clip data
    - _Requirements: 8.1, 8.2, 8.3_

  - [x] 3.9 Write show-me/M2.md
    - Add a screenshot or short recording of the Frankenstein figure (blend view, and the comparison view if built) and a plain-English note on what was built and decided
    - State the design decisions that make the figure original: rounded head, no neck bolts, generic patchwork palette and no character cues
    - If Cut-3 was applied, record that the comparison view was cut
    - _Requirements: 11.1, 11.2, 11.4, 25.4_

  - [x] 3.10 Run all checks and open the M2 pull request
    - Run `npm test`, `npm run build`, `npm run typecheck` and `npm run check-tracking`
    - Open a pull request from `feature/mashup-m2-frankenstein-figure` into `dev`. Do not merge it and do not touch `main`
    - _Requirements: 11.3, 42.6_

  - [x] 3.11 Checkpoint - the owner reviews the M2 show-me check
    - Ask the owner to read `show-me/M2.md` and merge the M2 pull request into `dev` before M3 starts. Ensure all tests pass, ask the user if questions arise.

- [x] 4. Stage M3: audio crossfade
  - [x] 4.1 Create the M3 branch from `dev`
    - Create `feature/mashup-m3-audio-crossfade` from the current `dev`, after the M2 pull request is merged
    - _Requirements: 8.4_

  - [x] 4.2 Implement the audio source selection
    - Create `src/audio/audioSource.ts` with `AudioSourceName`, `AudioSourceState` and `selectAudioSource`
    - One source at a time. Default to the generated beat for the sample pair and for any pair where a Clip lacks Usable_Audio. Reject "clip audio" with a message naming the Clip when a Clip has no Usable_Audio, and keep the previous source
    - Offer only the generated beat when Cut-4 is applied
    - _Requirements: 27.1, 27.2, 27.3, 27.4, 27.7_

  - [x] 4.3 Implement the beat schedule (never cut)
    - Create `src/audio/beatSchedule.ts` with `BeatEvent` and `buildBeatSchedule` for the regular grid: kick on every beat, clap on beats 2 and 4, hi-hat on half-beats
    - Use one constant interval of `60 / workingBpm` through the whole Output_Timeline with no special case in the Transition_Window. Start the first kick on Clip A's first beat at or after time 0, mapped through Speed_Scale_A and shifted by the Beat_Offset
    - _Requirements: 28.3, 28.4, 28.7, 31.1, 31.2, 31.3_

  - [x] 4.4 Add accent kicks to the schedule (Cut-2)
    - Extend `buildBeatSchedule` with the `accentPoints` argument: add an `'accent-kick'` at each Accent_Point of Clip A before the Transition_Window and each of Clip B after it, mapped through the Speed_Scale of the Clip, within 50 ms of the Accent_Point
    - With accent placement off, or if Cut-2 is applied, only the regular loop plays
    - _Requirements: 29.1, 29.2, 29.3, 29.4_

  - [ ]* 4.5 Write property test for the constant-tempo schedule
    - **Property 13: Generated-beat schedule holds one constant tempo with no window ramp**
    - **Validates: Requirements 28.3, 28.7, 31.1, 31.2, 31.3**

  - [ ]* 4.6 Write property test for accent placement
    - **Property 14: Accent kicks land exactly on their mapped Accent_Point**
    - **Validates: Requirements 29.1, 29.2**

  - [x] 4.7 Implement the generated drum synth and player (never cut)
    - Create `src/audio/generatedBeat.ts` with a kick (sine with pitch and gain envelopes), a clap (band-passed noise bursts) and a hi-hat (high-passed noise burst). Build the noise buffer in memory at runtime
    - Add `startGeneratedBeat(ctx, schedule, startAtSeconds)` with a 25 ms lookahead scheduler, `stop()` within 100 ms and `seekTo(seconds)`. Resume in phase after a pause and pick up a new Working_BPM at the next beat
    - Load no audio file and no sample. Report a Web Audio start failure with the browser's message
    - _Requirements: 28.1, 28.2, 28.6, 28.8, 31.4, 5.5, 4.2_

  - [x] 4.8 Write the OfflineAudioContext timing test
    - Render one kick, clap and hi-hat cycle in an `OfflineAudioContext` and check that each attack lands at its scheduled time within 1 ms. Node has no `OfflineAudioContext`, so run the render in headless Chrome or Edge with puppeteer-core as `scripts/exportSamples.mjs` does, and skip with a visible message when no browser is found
    - Check that no network request or audio file load happens during the render
    - _Requirements: 28.1, 28.2, 28.3, 28.6_

  - [x] 4.9 Implement the clip-audio and uploaded-track crossfade (Cut-4)
    - Create `src/audio/crossfade.ts` with `crossfadeGains(t)` (`cos` and `sin` equal-power law) and a player that plays the audio of Clip A, crossfades across the Transition_Window and plays Clip B, with `playbackRate` set to Speed_Scale_A and Speed_Scale_B
    - Use one uploaded file per Clip for the uploaded-track option, as drafted in Requirement 30.2
    - Force both rates to 1 when the Working_BPM selection carries the out-of-range warning
    - _Requirements: 10.3, 30.1, 30.2, 30.3, 30.4, 30.5, 32.2_

  - [ ]* 4.10 Write property test for the equal-power crossfade
    - **Property 15: Crossfade gains are equal-power, bounded by the endpoints and monotonic**
    - **Validates: Requirements 30.4**

  - [x] 4.11 Write example tests for the crossfade (Cut-4)
    - Endpoints: gains 1 and 0 at the start, 0 and 1 at the end, and `gainAÂ² + gainBÂ²` within 0.9 to 1.1 at every frame of a sample Transition_Window
    - Rates equal the Speed_Scale values in range and equal 1 under the out-of-range warning
    - _Requirements: 10.3, 30.3, 30.4, 30.5_

  - [x] 4.12 Write the beat-jump test on the sample pair
    - Call `buildBeatSchedule` with the sample pair's actual Working_BPM, beat times and Transition_Window, find the kick events just before and after the end of the window, and assert the gap equals the beat interval within 30 ms. Use the values the running app produces for the sample pair, including its fallback case
    - _Requirements: 32.1, 32.3_

  - [x] 4.13 Wire the audio panel into the page
    - Add the source selector (clip audio and uploaded track hidden if Cut-4 is applied), the active-source text, the accent toggle (Cut-2), the two upload inputs (Cut-4), and the line "generated beat plays at {Working_BPM} BPM"
    - Start, stop and seek the beat with play, pause and scrub of the shared `PlaybackState`. Switch sources within 200 ms at the current position
    - Start no beat and show the "set a tempo" message when there is no Working_BPM. Describe the beat as a basic drum loop, never as music production
    - Show Web Audio failure messages in the live region. Use native keyboard-operable controls
    - _Requirements: 5.1, 5.5, 27.1, 27.2, 27.5, 27.6, 28.5, 28.9, 29.3, 30.2, 31.5_

  - [x] 4.14 Extend the network test with the M3 scenarios
    - Add scenarios: start the Generated_Beat, play with an uploaded track, and switch sources. Assert no request carries audio data
    - _Requirements: 2.1, 2.3, 2.4_

  - [x] 4.15 Write show-me/M3.md
    - Add a screenshot or short recording of the sample pair with the generated beat (no copyrighted music) and a plain-English note on what was built and decided
    - Ask the owner to listen to the cut with the generated beat and, if Cut-4 was built, with clip audio, and record the listening judgement for both
    - The synthetic songs in `test-assets/songs/` (task 2.41) are a convenient "uploaded track" input for this check
    - Record which cuttable items (Cut-2, Cut-4) were built or cut
    - _Requirements: 11.1, 11.2, 11.4, 32.4_

  - [x] 4.16 Run all checks and open the M3 pull request
    - Run `npm test`, `npm run build`, `npm run typecheck` and `npm run check-tracking`
    - Open a pull request from `feature/mashup-m3-audio-crossfade` into `dev`. Do not merge it and do not touch `main`
    - _Requirements: 11.3, 42.6_

  - [x] 4.17 Checkpoint - the owner reviews the M3 show-me check
    - Ask the owner to listen, read `show-me/M3.md` and merge the M3 pull request into `dev` before M4 starts. Ensure all tests pass, ask the user if questions arise.

- [x] 5. Stage M4: share video (Cut-1: the whole stage is cuttable)
  - [x] 5.1 Create the M4 branch from `dev`
    - Create `feature/mashup-m4-share-video` from the current `dev`, after the M3 pull request is merged
    - If Cut-1 is applied, skip this stage and record the cut in `design.md` and in the M5 show-me check
    - _Requirements: 8.4_

  - [x] 5.2 Implement format detection and the format report (Cut-1)
    - Create `src/share/recorder.ts` with `supportedRecordingFormats` (WebM first, then MP4, via `MediaRecorder.isTypeSupported`), `formatChoice` (picker only when both are supported, WebM default, the MP4 note), `recordingSupportStatus`, and a pure `describeProducedFormat(chosen, mimeType)` that returns the produced container, the file extension and, on a mismatch, both formats
    - _Requirements: 34.1, 34.2, 34.3, 34.4, 34.5, 34.6, 34.7, 35.1, 35.2_

  - [x] 5.3 Write example tests for the formats (Cut-1)
    - With `isTypeSupported` stubs: both formats gives a picker with WebM selected and the MP4 note, one format gives no picker and that format named, none hides the record control
    - Check that a missing `MediaRecorder` or `captureStream` hides the control with the message
    - Check `describeProducedFormat` follows the produced `mimeType`, names the file by the produced extension, and shows both formats on a mismatch
    - _Requirements: 34.2, 34.4, 34.5, 34.6, 34.7, 35.1, 35.2_

  - [x] 5.4 Implement the recorder (Cut-1)
    - Extend `src/share/recorder.ts` with `createRecorder(canvas, audioDestination, mimeType)`: capture the blend canvas at 30 frames per second, tap the active audio into a `MediaStreamAudioDestinationNode`, and record one video and one audio track
    - Restart the Output_Timeline at frame 0, stop at the end or at 20 seconds, report progress, support `cancel()` that discards the blob, and report browser errors with the cause while leaving playback usable
    - After completion, run the three checks (video element with `videoWidth` above 0, duration within 0.5 seconds of the recorded length, audio decodes) and name the failed check, or say the check could not run
    - _Requirements: 33.1, 33.2, 33.3, 33.4, 33.5, 33.6, 33.7, 33.8, 36.1, 36.2, 36.3, 5.4_

  - [x] 5.5 Wire the record controls into the page (Cut-1)
    - Add the record button, the format radio group with the MP4 note, the progress display (elapsed against the 20-second maximum), cancel, the download link and the produced-format report
    - Disable the Transition_Settings controls and the format picker until the recording ends. Hide the record control and show the message when recording is unsupported
    - Use native keyboard-operable controls with accessible names and visible focus
    - _Requirements: 5.1, 33.4, 33.5, 33.9, 34.1, 34.4, 34.5, 34.6, 35.1, 35.2_

  - [x] 5.6 Write the recording integration test (Cut-1)
    - In headless Chrome or Edge with puppeteer-core, record the sample pair with the generated beat for a short run. Assert the file has a video track and an audio track, plays with `videoWidth` above 0, and has a duration within 0.5 seconds of the recorded length. Cap a longer timeline at 20 seconds
    - Skip with a visible message when no browser is found
    - _Requirements: 33.2, 33.3, 36.1, 36.2, 36.3_

  - [x] 5.7 Extend the network test with the M4 scenarios (Cut-1)
    - Add scenarios: complete a Recording and trigger its download. Assert no request carries video or audio data and that the Recording stays in the browser
    - _Requirements: 2.1, 2.3, 2.4, 33.6_

  - [x] 5.8 Write show-me/M4.md (Cut-1)
    - Add a recording of the mashup and a plain-English note on what was built and decided, including the format choice
    - Use a song from `test-assets/songs/` (task 2.41) as the "uploaded track" for the recording
    - Ask the owner to play the downloaded file in a clean browser profile and record that it plays with video and audio. Check each committed recording against the 50 MB Large_Asset_Threshold and ask the owner before committing a larger one. Commit no copyrighted music and no private footage
    - _Requirements: 11.1, 11.2, 11.4, 36.4, 42.7, 42.8_

  - [x] 5.9 Run all checks and open the M4 pull request
    - Run `npm test`, `npm run build`, `npm run typecheck` and `npm run check-tracking`
    - Open a pull request from `feature/mashup-m4-share-video` into `dev`. Do not merge it and do not touch `main`
    - _Requirements: 11.3, 42.6_

  - [x] 5.10 Checkpoint - the owner reviews the M4 show-me check
    - Ask the owner to play the recording, read `show-me/M4.md` and merge the M4 pull request into `dev` before M5 starts. Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Stage M5: packaging and release
  - [x] 6.1 Create the M5 branch from `dev`
    - Create `feature/mashup-m5-packaging` from the current `dev`, after the M4 pull request is merged
    - _Requirements: 8.4_

  - [x] 6.2 Write the README
    - Create `README.md` listing `npm install`, `npm run fetch-model` and `npm start` in that order, a short note on how Kiro was used, the GitHub Pages URL of the Judged_App, the MIT licence statement, and the statement that the app runs in the browser and no video, audio or landmark data leaves the device
    - Take the Pages URL from the repository and deploy configuration, and ask the owner if it cannot be determined
    - _Requirements: 37.1, 37.2, 37.3, 37.4, 37.5_

  - [x] 6.3 Write the deploy-workflow test
    - Add a test that reads `.github/workflows/deploy.yml` and asserts it deploys only from `main` and has no trigger for any other branch
    - Make no change to the workflow unless the test finds a deviation
    - _Requirements: 6.1, 6.2, 6.5_

  - [x] 6.4 Write the repository-content tests
    - Assert that no tracked file is an audio file (`.mp3`, `.wav`, `.ogg`, `.m4a`, `.flac`) and that no source file loads an audio file at run time
    - Run the tracking-rule check and assert `.gitignore` has no entry that matches `.kiro`
    - Assert the repository has a `LICENSE` file that states MIT
    - _Requirements: 4.1, 4.2, 7.1, 7.2, 28.6, 41.1, 42.2, 42.5_

  - [x] 6.5 Write show-me/M5.md
    - List the public app URL, the public repository URL, the Release_Tag `v1.0.0`, the location of the description and Kiro write-up, and the location of the demo video
    - Record which cut items were applied. Add empty "clean-browser check" and "blend-test-page task 8" sections that task 6.10 fills in
    - _Requirements: 11.1, 11.2, 41.2, 41.3_

  - [x] 6.6 Run all checks and open the M5 pull request
    - Run `npm test`, `npm run build`, `npm run typecheck` and `npm run check-tracking`
    - Open a pull request from `feature/mashup-m5-packaging` into `dev`. Do not merge it and do not touch `main`
    - _Requirements: 11.3, 42.6_

  - [x] 6.7 Checkpoint - the owner reviews the M5 show-me check
    - Ask the owner to read `show-me/M5.md` and merge the M5 pull request into `dev`. Ensure all tests pass, ask the user if questions arise.

  - [x] 6.8 Owner go-ahead gate 1: ship `dev` to `main`
    - Stop and ask the owner for an explicit go-ahead to ship. Merging into `main` redeploys the Judged_App. Proceed only on a clear yes, and do nothing on silence or a "maybe"
    - Remind the owner of the deadline: the official close is Friday 4 December 2026, 2:00 PM PT
    - _Requirements: 6.1, 6.2, 39.1, 39.3_

  - [x] 6.9 Open the `dev` to `main` pull request
    - After the go-ahead only, open a pull request from `dev` into `main`. Do not merge it. The owner merges it, and the deploy workflow then publishes the Judged_App
    - _Requirements: 39.1, 6.1_

  - [-] 6.10 Check the deployed app in a clean browser profile and close task 8 of blend-test-page
    - After the owner confirms the deploy finished, open the public URL in a clean browser profile (fresh user-data directory, no extensions)
    - Check that the page loads, that the Sample_Button loads the sample pair, plays the blend and starts the Generated_Beat, and that the model file, the WebAssembly files and the sample clip files load from the same origin. Ask the owner to confirm that the beat is audible
    - Record the result in `show-me/M5.md` on `dev`
    - When the check passes, mark task 8 of `.kiro/specs/posecraft-blend-test-page/tasks.md` as done on `dev`. Change no other task, no requirement number and no requirement text, and keep Stage 2 (task 9) optional
    - Put no commit on `main` here
    - _Requirements: 38.1, 38.2, 38.3, 38.4, 40.1, 40.2, 40.3_

  - [ ] 6.11 Owner go-ahead gate 2: tag the release
    - Ask the owner for an explicit go-ahead to create `v1.0.0`. If the owner wants the results of task 6.10 on `main`, open a second `dev` into `main` pull request that holds those documentation changes only, and let the owner merge it before tagging
    - Proceed only on a clear yes
    - _Requirements: 39.2, 39.3_

  - [ ] 6.12 Create the `v1.0.0` tag
    - After the go-ahead only, create the tag `v1.0.0` on the final merge commit on `main` and push it, no later than Friday 4 December 2026, 2:00 PM PT
    - Make no further change to `main` after the tag or after the official close. Keep any later work on another branch or repository at a different URL
    - _Requirements: 39.2, 39.3, 39.4, 6.2, 6.4_

  - [ ] 6.13 Final checkpoint - confirm the submission
    - Ask the owner to confirm the public app URL, the repository URL, the tag, the write-up location and the demo video location listed in `show-me/M5.md`. Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 41.1, 41.2, 41.3_

- [x] 7. Skeleton figure, depth cue and Follow-camera bounce (Requirement 43, owner request Dec 3)
  - This work is drawing only. It runs on the M4 branch `feature/mashup-m4-share-video` so it ships with M4, and it must be finished before task 5.9 opens the M4 pull request. It changes no Pose_Frame, Blend_Frame, Blender output, tempo, Speed_Scale or cut result (43.18).
  - [x] 7.1 Add the depth helper and the Follow-camera bounce, and use them in the Stick and Frankenstein renderers
    - In `src/ui/projection.ts` add `smoothedDepth` and `computeDepthCue` (5-frame window, `unfilled` frames left out of the average, clamp to plus or minus 0.5 m, painter's order furthest first with ties in `SKELETON_BONES` order, `widthMul` 1.0 to 0.6, `darken` 0 to 0.4, change of `widthMul` capped at 0.1 per frame when a previous cue is passed). Read only z, so no x or y changes
    - Check the sign of world z on a `public/samples/b.json` frame where an arm reaches toward the camera. Flip only the sign in the `t` formula if needed and record the result for `show-me/M2.md`
    - Add the optional `hipBounce = 0` argument to `figureAnchor` (vertical anchor `heightPx * (0.5 + hipBounce)` with Follow_Camera on, `keepInside` still applied after it) and a `medianHipY` helper computed once per view when the Clips, Transition_Settings or Speed_Scale values change, with one value each for the A, B and blend views
    - Use the depth cue (draw order, line width, darkening) and the bounce in `drawStickFigure` and `drawFrankensteinFigure`, keeping the Frankenstein figure otherwise unchanged. Existing callers and results stay the same when no cue and no bounce are passed
    - _Requirements: 43.9, 43.10, 43.11, 43.12, 43.13, 43.14, 43.15, 43.16, 43.17, 43.18, 43.19_

  - [x] 7.2 Implement the Skeleton renderer
    - Create `src/ui/skeletonFigure.ts` with `drawSkeletonFigure(ctx, pose, area, scale, unfilled, followCamera, depth?, label?)` as in the design: skull with eye sockets and jaw, about 12 vertebrae, ribcage with sternum, pelvis bowl, long bones with knobbed ends, simple hand and foot bones
    - Call `projectPose` and `keepInside` and draw from the projected joints only, so every part stays inside the Keep_Inside_Margin. Apply the depth cue from the helper of 7.1 per limb Bone and to the trunk parts
    - Use canvas paths only, bone-white fill with a dark outline, no image asset, no copied artwork and no studio character
    - _Requirements: 43.1, 43.2, 43.3, 43.8, 43.9_

  - [x] 7.3 Add the three-state Figure_Style_Toggle with Skeleton as the default
    - In `src/ui/blendPage.ts` hold `figureStyle` (initially `'skeleton'`) and cycle skeleton, frankenstein, stick, then skeleton on each press. Label the button "Figure: Skeleton", "Figure: Frankenstein" or "Figure: Stick figure". Keep it a native, keyboard-operable button with a visible focus ring
    - Redraw the A, B and blend views and every Comparison_View panel in the chosen style from the held frame within 100 ms, without touching playback state, position, Transition_Settings or Audio_Source
    - Pass the per-view `medianHipY`, the hip bounce and the depth cue to all three renderers
    - Update the screenshots and the screenshot script (`scripts/showMeScreenshot.mjs`) so they show the default Skeleton style
    - _Requirements: 43.4, 43.5, 43.6, 43.7, 43.19, 24.4, 24.5_

  - [x] 7.4 Write tests for the depth cue, the bounce, the skeleton renderer and the toggle
    - Property 16 as an example test: depth cue order, width range, darkening range, clamp, determinism, the 0.1 step limit, and an `unfilled` frame left out of the average
    - Property 17 as an example test: projected x and y are the same with and without the cue
    - Property 18 as an example test: with a stub canvas context, every point drawn in all three styles, with Follow_Camera on and off, lies inside the Drawing_Area under the Keep_Inside_Margin
    - Property 19 as an example test: a constant hip height gives a bounce of 0 and the pelvis at 50 percent of the height, and otherwise the pelvis sits at 50 percent plus the bounce before `keepInside`
    - Skeleton renderer test with a stub context: skull, vertebrae, ribcage, pelvis, long bones, hands and feet are all drawn, the pose data is not changed, and no image is drawn
    - Toggle test: default is Skeleton, the cycle order is skeleton, frankenstein, stick, skeleton, the label names the current style, and a press leaves playback state, Transition_Settings and Audio_Source unchanged
    - Leave the blend and cut tests unchanged and confirm they still pass (A-with-A identity, constant bone lengths, Beat_Aware_Cut, tempo tests)
    - _Requirements: 43.1, 43.2, 43.4, 43.5, 43.6, 43.8, 43.9, 43.10, 43.11, 43.14, 43.15, 43.16, 43.17, 43.18_

  - [x] 7.5 Record the change in show-me/M4.md and show-me/M2.md and push to the M4 branch
    - Add a before and after image of Clip B frames (stick figure without the cue against the Skeleton figure with the depth cue and bounce, using the turn and the knee lifts found in `show-me/B-diagnosis.png`) to `show-me/M2.md`, with a plain-English note on what changed, the original and generic design decisions (43.3), and the world z sign check
    - Add a short note and the same image to `show-me/M4.md` saying that the Skeleton default, depth cue and bounce ship with M4, and record the deviation from blend-test-page Requirement 7.17
    - Run `npm test`, `npm run build`, `npm run typecheck` and `npm run check-tracking`, then commit to `feature/mashup-m4-share-video` and push it. Do not merge and do not touch `main`
    - _Requirements: 43.3, 43.18, 11.1, 11.2, 11.4_

- [x] 8. RTMW pose-tracker spike (owner request Dec 3, throwaway, never ships)
  - This is a research spike. Its code lives only on `spike/rtmw` and is never merged. Only the report and one image go onto the release branch.
  - [x] 8.1 Run the RTMW spike and write the report
    - Owner's words, verbatim: "is mediapipe the only game in town, can we experiment with others?" and "Yes, lets do RTMW spike and see where we land"
    - Time box: 90 minutes. Stop at the limit and report what was reached
    - Create a separate git worktree on a new branch `spike/rtmw` from `dev`. Never merge it and do not touch `main`. Make no change to `src/` on the release branch
    - Check the RTMW model licence (whole-body, 133 keypoints including fingers and toes) and confirm it is Apache 2.0 before using it. Record the licence source and the exact model file used
    - Run RTMW in the browser with onnxruntime-web in headless Edge (puppeteer-core, as `scripts/exportSamples.mjs` does) on the owner's local `clips/a.mp4` and `clips/b.mp4`. Never commit the clips or any frame of them. Fetch the model and runtime once, outside the app, and upload nothing
    - Compare with the existing MediaPipe sample poses (`public/samples/a.json`, `public/samples/b.json`) and report numbers for:
      - per-frame speed of the shared joints
      - finger and toe keypoints and their confidence
      - Clip B's turn (frames 81 to 117) and running man (frames 132 to 216)
      - left/right swaps
      - what is lost without 3D, meaning the depth and facing cues
    - Write `.kiro/specs/posecraft-mashup-video/spikes/rtmw.md` with the numbers, the licence finding, a recommendation, and exactly one skeleton-only comparison image (no video frames, no faces)
    - The orchestrator commits the report and the image to the release branch. The spike code stays on `spike/rtmw`
    - _Requirements: 4.1, 42.1_

- [x] 9. Final release changes (Requirements 44 to 50, Dec 3)
  - Group ownership follows the design section "Final release changes": tasks 9.1 to 9.5 each own their files and run in parallel. Task 9.6 is the only task that edits `src/ui/blendPage.ts`, `src/ui/audioPanel.ts`, the UI of `src/ui/sharePanel.ts`, `src/main.ts`, `index.html` and `src/styles.css`.
  - Cut order for tonight: drop the trimming in 9.4 first, then 9.5. Keep 9.1 and 9.2.
  - No task changes a Pose_Frame, Blender output, Tempo_Estimate, Working_BPM, Speed_Scale or Cut_Point_Search result. No task adds a network call that carries video, audio or landmark data, and no task adds a hard-coded BPM or a copyrighted sound.
  - [x] 9.1 Implement pose interpolation and the fractional-time playback API (G4, pure parts)
    - Create `src/blend/interpolatePose.ts` with `interpolatePose` and `poseAt` as in the design (root lerp, bone-direction rotation, no averaging of opposite directions, linear bone length, `unfilled` neighbour handling, `breakIndex` for the Hard_Cut view)
    - Extend `src/ui/playback.ts` with `playbackPosition`, `nearestFrame`, `followClock`, `viewPositionA` and `viewPositionB`, and make `pause()` snap to `nearestFrame`. Keep the integer functions and the existing results unchanged
    - Create `src/ui/drawBudget.ts` (`record`, `reset`, `DRAW_BUDGET_MS`, `DRAW_BUDGET_STREAK`) and add `computeDepthCueAt` to `src/ui/projection.ts`
    - Write tests in `test/interpolatePose.test.ts`, `test/playbackFractional.test.ts` and `test/drawBudget.test.ts`: `t = 0` and `t = 1` return the endpoint frames, opposite directions are not averaged, bone lengths are continuous, `unfilled` neighbours give the nearer frame, `breakIndex` never blends, paused state shows an exact Pose_Frame, `followClock` stops at the last frame, the budget degrades after the streak and resets on a good callback
    - Confirm the A-with-A identity and constant-bone-length tests of task 2.19 still pass
    - _Requirements: 49.1, 49.2, 49.3, 49.4, 49.5, 49.6, 49.7, 49.8, 49.9, 49.10, 49.13, 49.14, 49.15, 49.16, 49.17, 49.18_

  - [x] 9.2 Implement the Spooky beat layer, voices and limiter, with timing tests for both styles (G1)
    - Create `src/audio/spookySchedule.ts` with `buildSpookyLayer` and `buildStyledSchedule` (pure, no random input, chord tones only, Drone_Chord_Pattern from the design). Leave `buildBeatSchedule` unchanged so both styles share one grid
    - Create `src/audio/spookyVoices.ts` with the seeded noise (`mulberry32`), the reverb impulse, the Spooky kick, clap with repeat, hi-hat, drone and bell voices, and `createSpookyRig` (compressor, `0.891 * tanh` shaper, `dispose`) using only oscillators and generated noise
    - Edit `src/audio/generatedBeat.ts`: add the `style` option (default `'classic'`, Classic sound unchanged), route `chord` and `bell` events through the lookahead loop, start the current chord on `place()` and `seekTo`, silence drone, reverb tail and repeat within 100 ms of `stop()`, and add the `style` argument to `renderBeatSchedule`
    - Write tests in `test/spookySchedule.test.ts` and `test/spookyBeat.test.ts`: kick, clap and hi-hat times equal the Classic grid for the sample pair and the beat-jump check of 32.1 passes for both styles, the layer is identical on repeat calls, Classic output is unchanged
    - Extend the `OfflineAudioContext` timing test of 4.8 to both styles (kick attack within 1 ms of schedule, 16-bar Spooky peak at or below 0.891 with the BPM read from `estimateMotionTempo` on the sample file and no BPM literal, silence 100 ms after a mid-bar `stop()`). Skip with a visible message when no browser is found
    - _Requirements: 44.3, 44.4, 44.5, 44.6, 44.7, 44.8, 44.9, 44.10, 44.11, 44.12, 44.13, 44.14, 44.16, 32.3, 28.6, 4.2_

  - [x] 9.3 Implement the record windows, the recorder window option and 60 fps capture with fallback (G2)
    - Create `src/share/recordWindow.ts` with `centredRecordWindow`, `fromHereRecordWindow` and `recordWindowGradient`, and `src/share/captureRate.ts` with `chooseCaptureRate` and `CAPTURE_RATES` (60, 30, 25, 20, 15)
    - Edit `src/share/recorder.ts`: add the `window` option (length and verification length from the window, `restartPlayback(startSeconds)` called after the `MediaRecorder` starts, old behaviour kept without a window) and the `captureFps` option
    - Edit the logic of `src/ui/sharePanel.ts` only as far as these new host members and the shared `startRecording(window, container)` need. The markup and wiring changes belong to task 9.6
    - Write tests in `test/recordWindow.test.ts`, `test/captureRate.test.ts` and the recorder tests: output of at most 20 s, cut near the start, cut near the end, exactly 20 s, from-here window and `tooShort`, gradient string on fixed inputs, first working capture rate wins and `null` when none works, fake `MediaRecorder` and clock check that `restartPlayback` gets the window start and the stop timer equals the window length. Existing recorder tests stay unchanged
    - Fix (unplayable recording): a recording the browser cannot open (load error, timeout, no or non-finite duration, `videoWidth` 0, or a header-only file under 2 KB such as the ~1 KB WebM Edge made when `MediaRecorder` started slowly) counts as failed, shows a plain message and gets no download link. "Could not run" is kept only when the browser has no way to open a video at all
    - _Requirements: 45.1, 45.2, 45.5, 45.6, 45.7, 45.8, 46.2, 46.4, 49.11, 49.12, 33.2, 36.2_

  - [x] 9.4 Implement the GPU delegate with CPU fallback, trim window and extractor seek range (G3)
    - Edit `src/extract/poseExtractor.ts`: `createPoseLandmarker(onDelegate?, options?)` tries the GPU delegate first and falls back to CPU with the cause, keeps the return type, supports `forceCpu`, and `extract(video, onProgress, range?)` seeks only inside the range with timestamps from `i / SAMPLE_RATE`. A CPU failure still rejects as before
    - Create `src/extract/delegateCompare.ts` (`compareLandmarkSets`, `withinGpuTolerance`) and `scripts/compareDelegates.mjs` that runs both delegates on one local clip in headless Edge and prints the differences, times and BPM comparison. Never commit the clip
    - Create `src/extract/trimWindow.ts` with `trimWindow` (reject under 3 s, Clip A keeps the last 15 s, Clip B keeps the first 15 s) and `ANALYSIS_LENGTH_SECONDS`, `MIN_CLIP_SECONDS`. This is the trimming part. Drop it first if time runs short, and drop only this part
    - Write tests in `test/delegate.test.ts`, `test/delegateCompare.test.ts` and `test/trimWindow.test.ts`: GPU first, CPU after a GPU rejection with the cause passed on, a CPU rejection propagates, `compareLandmarkSets` on synthetic offsets, the trim window for short, exact and long sources for both roles, `extract` with a range on a fake video seeks from `range.start` and yields at most 450 frames
    - _Requirements: 47.1, 47.2, 47.3, 47.4, 47.5, 47.7, 48.1, 48.2, 48.3, 48.4, 48.7, 48.10, 2.1_

  - [x] 9.5 Draw fuller hands and feet on the Skeleton figure (G4)
    - Edit only `drawHand` and `drawFoot` in `src/ui/skeletonFigure.ts`: palm block, five digits with metacarpal and phalanges, knuckle knobs and a fixed relaxed curl for the hand, and three arch bones plus five two-bone toes for the foot. Keep every part within `0.125 * scale` of the wrist and `0.065 * scale` of the toe point. Do not touch the Frankenstein or Stick renderers
    - Use the depth-cue style of the forearm Bone for the hand and of the shin Bone for the foot
    - Write tests in `test/skeletonHandsFeet.test.ts` with a stub canvas context: the new digits and bones are drawn, every drawn point stays inside the Drawing_Area under the Keep_Inside_Margin with Follow_Camera on and off, output is identical on repeat calls, pose data is unchanged. Existing skeleton tests stay passing. This is cut order 2 of tonight's list
    - _Requirements: 50.1, 50.2, 50.3, 50.5, 50.6, 50.7, 50.9, 50.10_

  - [x] 9.6 Wire all final release changes into the page (G5, the only task that edits these files)
    - `src/ui/audioPanel.ts`: add the labelled Beat_Style select (Spooky default), the style line and note, restart in phase on change, and `setClipFile(id, file, offsetSeconds)` plus the seek used by recording from a window
    - `src/ui/blendPage.ts`: draw every view from `poseAt` at `playbackPosition`, use `followClock` and `computeDepthCueAt`, the Hard_Cut view with `breakIndex`, the draw budget and `#draw-budget-note`, the record window gradient next to the transition gradient on the scrub bar, `restartForRecording(startSeconds)`, and `#figure-note`. Apply the facing cue as the lerp of two evaluations after reading `computeFacing`
    - `src/ui/sharePanel.ts` UI: the Record from here button, `#share-window-readout`, `#share-fps`, the shared `startRecording(window, container)` and the disabled state while recording
    - `src/main.ts`: show the delegate in the slot status (GPU or CPU with the cause), retry on CPU when the GPU fails before the first frame, check the 3-second minimum before `beginSlot` so the previous Clip is kept, call `trimWindow` and pass the range to `extract`, write the trim notes, and pass the trim offset to the audio panel and the beat detector. If task 9.4 trimming was cut, skip the trim steps only
    - `index.html`: change the page title from "PoseCraft Blend Test Page" to "PoseCraft", add the beat style select, trim notes, record-here button, window readout, fps note, draw-budget note and figure note
    - `src/styles.css`: styles with visible focus rings for the new controls
    - Extend `test/noNetwork.test.ts` with a scenario that starts a Spooky beat and one that records from a window, asserting no request carries video, audio or landmark data, and add tests for the style select default, the Record from here state, the trim notes and the page title
    - _Requirements: 44.1, 44.2, 44.14, 44.15, 44.17, 45.3, 45.4, 45.5, 46.1, 46.3, 46.5, 46.6, 47.3, 48.5, 48.6, 48.7, 48.9, 49.9, 49.10, 49.13, 49.15, 49.16, 50.4, 2.1, 2.3, 2.4_

  - [x] 9.9 UX review and cleanup of the page (owner request Dec 3)
    - Owner's words, verbatim: "Can we clean up the UI a bit, spin up an UX expert agent to do a thorough analysis of the UI and then critique its weakness and then fix it"
    - Step 1, review: open the running page in headless Edge (puppeteer-core, as `scripts/showMeScreenshot.mjs` does) at 1366x768, 1920x1080 and a narrow 390 px width. Take screenshots in every state: empty, extracting, sample pair loaded, playing, Compare cuts, each figure style, recording, and an error
    - Step 2, critique: write `.kiro/specs/posecraft-mashup-video/show-me/M6-ux-review.md` with a ranked critique covering visual hierarchy, layout and scrolling, control grouping and labels, wording and jargon (for example Transition_Window or Working_BPM shown to users), feedback and error messages, keyboard and focus, contrast and accessibility, and mobile
    - Step 3, fix the top-ranked issues by layout, styling, grouping, wording and progressive disclosure (for example collapsing the advanced tempo and transition settings). Remove no feature, change no behaviour and change no element id that a test or script relies on
    - Keep controls native and keyboard-operable with visible focus, and show every failure in a visible message until dismissed or a new action starts
    - Set the Spooky description text to exactly: "Spooky: a generated gothic organ piece with pumping bass and heavy drums."
    - Edit only `index.html`, `src/styles.css`, the markup and text of `src/ui/*.ts`, and the markup of `src/main.ts`. Do not edit `src/audio/*`, `src/blend/*`, `src/extract/*` or `src/share/*`
    - Step 4, verify: run `npm test`, `npm run build` and `npm run typecheck` and keep them passing. Regenerate the show-me screenshots and add before and after screenshots to `M6-ux-review.md`
    - _Requirements: 10, 5.1, 5.6, 44.1, 44.2, 11.1, 11.2_

  - [x] 9.7 Regenerate the show-me screenshots and write show-me/M6-final.md
    - Re-run `scripts/showMeScreenshot.mjs` so the show-me images show the new page, Spooky beat style, record window readout and fuller hands and feet
    - Write `.kiro/specs/posecraft-mashup-video/show-me/M6-final.md`: a plain-English note on what changed, the numbers (limiter peak, kick timing error, capture rate chosen, trimmed clip frame counts, GPU against CPU extraction time and difference when measured), and which items were cut
    - List the owner checks still needed: listening to the Spooky beat, a smoothness look at the blend and cut, and a recording made on the live site
    - Commit no copyrighted music, no private footage and no owner clip
    - _Requirements: 11.1, 11.2, 11.4, 44.18, 49.19, 39.5_

  - [x] 9.8 Run all checks and open the pull request into dev
    - Run `npm test`, `npm run build`, `npm run typecheck` and `npm run check-tracking`
    - Open a pull request into `dev`. Do not merge it and do not touch `main`
    - _Requirements: 11.3, 42.6_

## Notes

- Task 9 holds the final release changes. Its cut order for tonight is: trimming in 9.4 first, then 9.5. Tasks 9.1 and 9.2 are kept.
- Task 8 is a throwaway spike. It changes nothing in `src/` and adds no dependency to the release branch.
- Task 7 (Requirement 43) runs on the M4 branch after task 5.8, and task 5.9 depends on task 7.5.
- Tasks marked with `*` are optional property-based tests and can be skipped for a faster MVP. They use fast-check with at least 100 runs and carry a comment `Feature: posecraft-mashup-video, Property N: title`.
- Example, integration and regression checks are not optional, because they come from the Testing Strategy of the design and the blend-test-page invariants of Requirement 8.
- Cut markers: Cut-1 share video (Stage M4), Cut-2 accent placement (task 4.4 and the accent toggle), Cut-3 comparison view (tasks 3.5 to 3.7), Cut-4 audio beat detection and clip-audio crossfade (tasks 2.26 to 2.28 and 2.41, the audio parts of 2.33 and 4.9 to 4.11).
- Never cut: the motion tempo estimate (2.3), manual tempo (2.10), the generated beat (4.3 and 4.7) and the Frankenstein figure (3.2).
- The agent opens pull requests and never merges them. The merge to `main` and the `v1.0.0` tag each need an explicit owner go-ahead.
- Provisional counts appear only in `show-me/M1.md`, labelled provisional and not independent.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.5", "1.6"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["1.7"] },
    { "id": 4, "tasks": ["1.8"] },
    { "id": 5, "tasks": ["2.1"] },
    { "id": 6, "tasks": ["2.2"] },
    { "id": 7, "tasks": ["2.3", "2.7", "2.10"] },
    { "id": 8, "tasks": ["2.4", "2.5", "2.6", "2.8", "2.9", "2.11", "2.12", "2.18"] },
    { "id": 9, "tasks": ["2.13", "2.14", "2.19", "2.20", "2.21", "2.22", "2.41"] },
    { "id": 10, "tasks": ["2.15", "2.16", "2.17", "2.23", "2.24", "2.25", "2.26", "2.29"] },
    { "id": 11, "tasks": ["2.27", "2.30", "2.31"] },
    { "id": 12, "tasks": ["2.28", "2.32"] },
    { "id": 13, "tasks": ["2.33"] },
    { "id": 14, "tasks": ["2.34", "2.35", "2.37"] },
    { "id": 15, "tasks": ["2.36"] },
    { "id": 16, "tasks": ["2.38"] },
    { "id": 17, "tasks": ["2.39"] },
    { "id": 18, "tasks": ["2.40"] },
    { "id": 19, "tasks": ["3.1"] },
    { "id": 20, "tasks": ["3.2", "3.5"] },
    { "id": 21, "tasks": ["3.3", "3.4", "3.6"] },
    { "id": 22, "tasks": ["3.7"] },
    { "id": 23, "tasks": ["3.8"] },
    { "id": 24, "tasks": ["3.9"] },
    { "id": 25, "tasks": ["3.10"] },
    { "id": 26, "tasks": ["3.11"] },
    { "id": 27, "tasks": ["4.1"] },
    { "id": 28, "tasks": ["4.2", "4.3", "4.9"] },
    { "id": 29, "tasks": ["4.4", "4.5", "4.7", "4.10", "4.11"] },
    { "id": 30, "tasks": ["4.6", "4.8", "4.12", "4.13"] },
    { "id": 31, "tasks": ["4.14"] },
    { "id": 32, "tasks": ["4.15"] },
    { "id": 33, "tasks": ["4.16"] },
    { "id": 34, "tasks": ["4.17"] },
    { "id": 35, "tasks": ["5.1"] },
    { "id": 36, "tasks": ["5.2"] },
    { "id": 37, "tasks": ["5.3", "5.4"] },
    { "id": 38, "tasks": ["5.5"] },
    { "id": 39, "tasks": ["5.6", "5.7"] },
    { "id": 40, "tasks": ["5.8"] },
    { "id": 41, "tasks": ["7.1"] },
    { "id": 42, "tasks": ["7.2"] },
    { "id": 43, "tasks": ["7.3"] },
    { "id": 44, "tasks": ["7.4"] },
    { "id": 45, "tasks": ["7.5"] },
    { "id": 46, "tasks": ["5.9"] },
    { "id": 47, "tasks": ["5.10"] },
    { "id": 48, "tasks": ["6.1"] },
    { "id": 49, "tasks": ["6.2", "6.3", "6.4"] },
    { "id": 50, "tasks": ["6.5"] },
    { "id": 51, "tasks": ["6.6"] },
    { "id": 52, "tasks": ["6.7"] },
    { "id": 53, "tasks": ["6.8"] },
    { "id": 54, "tasks": ["6.9"] },
    { "id": 55, "tasks": ["6.10"] },
    { "id": 56, "tasks": ["6.11"] },
    { "id": 57, "tasks": ["6.12"] },
    { "id": 58, "tasks": ["6.13"] },
    { "id": 59, "tasks": ["8.1"] },
    { "id": 60, "tasks": ["9.1", "9.2", "9.3", "9.4", "9.5"] },
    { "id": 61, "tasks": ["9.6"] },
    { "id": 62, "tasks": ["9.9"] },
    { "id": 63, "tasks": ["9.7"] },
    { "id": 64, "tasks": ["9.8"] }
  ]
}
```
