# Implementation Plan: PoseCraft Blend Test Page

## Overview

The plan builds the viewable page first (Stage 1, tasks 1 to 8, 11 and 12; task 11 adds the sample dancers and the export command, and task 12 adds deployment to GitHub Pages; both keep their numbers so that existing ids stay unchanged) and ends at a checkpoint where the user can load two videos and watch the blend. All property-based tests (Stage 2) are optional sub-tasks of task 9 and come after the page works. The language is TypeScript, bundled with Vite, tested with Vitest and fast-check, as stated in the design. The plan is self-contained and does not depend on any other spec.

Notes that apply across tasks:
- `src/blend/` stays pure (no DOM, no MediaPipe, no `fetch`), so the optional tests can import it directly.
- A `Clip` carries one `PoseFrame` per sampled frame plus a per-frame flag (`detected`, `interpolated` or `unfilled`) taken from `fillGaps`, so the Blender can compute Reference_Length from Detected_Frames only.

## Tasks

- [x] 1. Project scaffolding and local model setup
  - [x] 1.1 Create the Vite + TypeScript project
    - Create `package.json` with scripts `start` (`vite`), `test` (`vitest run`, no watch mode) and `fetch-model` (`node scripts/fetchModel.mjs`)
    - Add dependencies `@mediapipe/tasks-vision`, and dev dependencies `vite`, `typescript`, `vitest`, `fast-check`
    - Create `tsconfig.json`, `vite.config.ts`, `index.html` and the directories `src/blend`, `src/extract`, `src/ui`, `test`, `public/mediapipe`
    - Append to the existing `.gitignore` (which currently contains only `clips/`; keep that entry unchanged) these entries: `node_modules`, `dist`, `public/mediapipe/model/`, and `public/mediapipe/wasm/`; do not add `.kiro`
    - _Requirements: 1.1, 1.2, 15.1_

  - [x] 1.2 Implement the Fetch_Command and local asset serving
    - Write `scripts/fetchModel.mjs` using the global `fetch` to download the Pose_Landmarker task file into `public/mediapipe/model/`
    - Copy or download the WebAssembly files from `@mediapipe/tasks-vision` into `public/mediapipe/wasm/` so Vite serves them locally
    - On failure print the failing URL and the error to stderr and exit non-zero
    - Add a startup check in `src/extract/modelCheck.ts` that requests the local model path and returns a message naming the missing file and `npm run fetch-model` when it is absent
    - _Requirements: 1.3, 1.4, 1.5, 1.6, 2.1, 2.2_

- [x] 2. Blend primitives (pure, `src/blend/`)
  - [x] 2.1 Define types, skeleton, geometry and easing
    - `skeleton.ts`: `JointName`, `Bone`, `SKELETON_BONES` (parent before child, rooted at pelvis, including spine, neck, heels and toes), `ROOT_JOINT`
    - `geometry.ts`: `Vec2`, `Vec3`, vector helpers, `boneLength`, `boneDirection`
    - `easing.ts`: `easeInOut` as the smoothstep curve `easeInOut(t) = 3t^2 - 2t^3`, returning 0 at 0, 1 at 1, within 0 to 1 and non-decreasing (maximum slope 1.5)
    - `constants.ts`: `MIN_TRANSITION_LENGTH = 3` and `MAX_TRANSITION_LENGTH = 90`, shared by the Blender, `cutPointSearch.ts` and the UI
    - `types.ts`: `FrameSource` (`'detected' | 'interpolated' | 'unfilled'`), `PoseFrame`, `Clip` (`frames: PoseFrame[]` plus a parallel `sources: FrameSource[]` of the same length) and `TransitionSettings` (`transitionStart`, `transitionLength`, `bStart`); no separate `BlendOptions` type
    - _Requirements: 6.4, 6.5, 6.6, 8.2, 8.11, 8.12, 10.8_

  - [x] 2.2 Implement rotation axis selection and direction rotation
    - `chooseRotationAxis(a, b, previousAxis)`: regular case uses the normalised cross product, negated when its dot product with the previous axis is negative; opposite, Near_Opposite (margin 0.01) or cross length at most 1e-6 reuses the previous axis made perpendicular to `a`; no previous axis uses the cross product of `a` with the coordinate axis of smallest absolute component
    - `rotateDirection(a, b, t, axis)`, in this order: (1) angle below 1e-6 returns `normalize(b)` for any `t` and axis; (2) `t === 0` returns exactly `normalize(a)` by early return; (3) `t === 1` returns exactly `normalize(b)` by early return; (4) regular bones rotate `a` about the supplied axis by `angle(a, b) * t`; (5) opposite and Near_Opposite bones use the sweep `e = rotate(a, axis, pi * t)` followed by the residual correction `rotate(e, r, residual * t)`, where `r = normalize(cross(-a, b))` and `residual = angle(-a, b)`, skipping the correction when `cross(-a, b)` has length at most 1e-6, so the direction ends exactly on B
    - Never average, add or linearly interpolate `a` and `b`; the residual correction does not change the Rotation_Axis chosen by `chooseRotationAxis`
    - _Requirements: 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.14, 8.15_

- [x] 3. Pose extraction, smoothing and gap filling (`src/extract/`)
  - [x] 3.1 Implement MediaPipe landmark to Skeleton mapping
    - `mediapipeJoints.ts`: direct landmark indices, `derivePelvis`, `deriveNeck`, `deriveSpine`, head from the nose landmark, `hipScreenPosition`, `buildPoseFrame`
    - Joint positions come from World_Landmarks and the Hip_Screen_Position from Image_Landmarks; heels and toes included
    - _Requirements: 4.5, 6.1, 6.2, 6.3, 6.4, 6.5, 6.7, 6.8_

  - [x] 3.2 Implement one-euro smoothing
    - `smoothing.ts`: `OneEuroFilter`, `DEFAULT_ONE_EURO` (`minCutoff` 1.0, `beta` 0.3, `dCutoff` 1.0) and `smoothClip`, applied per coordinate to detected frames at the 30 fps Sample_Rate
    - _Requirements: 4.2, 5.1_

  - [x] 3.3 Implement gap filling
    - Add `fillGaps` to `smoothing.ts`: Short_Gap (5 frames or fewer) is linearly interpolated; Long_Gap frames become Unfilled_Frames carrying a Placeholder_Pose copied from the nearest Detected_Frame before the gap; leading and trailing missing frames hold the nearest Detected_Frame and count as unfilled
    - Return one `FilledFrame` per sampled frame with its source flag, plus `stats` (`missing`, `filled`, `unfilled`, where missing equals filled plus unfilled)
    - Report a clip with no Detected_Frame so the caller can show an error and disable blending
    - Provide the per-frame `source` and `unfilled` flags that become `Clip.sources` and drive the unfilled marker
    - _Requirements: 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8_

  - [x] 3.4 Implement the Pose_Extractor
    - `poseExtractor.ts`: create the Pose_Landmarker in video mode from the local model and wasm paths, sample each video at 30 fps, call `onProgress` with processed and total frames, yield to the event loop between samples, return raw frames with `null` for Missing_Frames
    - Surface the Pose_Landmarker initialisation error message
    - _Requirements: 4.1, 4.2, 4.3, 4.5, 4.6, 4.7, 3.2_

- [x] 4. Blender and hip trajectory (`src/blend/`)
  - [x] 4.1 Implement the Root_Trajectory
    - `rootTrajectory.ts`: `buildRootTrajectory` for world and screen hip positions; position equals Clip A hip before Transition_Start; inside the Transition_Window velocity is Clip A velocity blended toward Clip B velocity with the Blend_Weight and the position is the previous position plus the velocity; after the window velocity is the mapped Clip B velocity, accumulated the same way
    - _Requirements: 9.6, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12_

  - [x] 4.2 Implement the Blender
    - `blender.ts`: `constructor(clipA, clipB, settings: TransitionSettings)`; it throws `BlendError` naming clip and frame index on any non-finite coordinate, throws `FitConstraintError` naming the violated condition when `transitionStart + transitionLength > clipA.frames.length` or `bStart + transitionLength > clipB.frames.length`, and throws `TransitionLengthError` naming the violated bound when `transitionLength` is below `MIN_TRANSITION_LENGTH` or above `MAX_TRANSITION_LENGTH` (imported from `src/blend/constants.ts`)
    - `referenceLength(bone)`: median Bone_Length over Clip A Detected_Frames only, reading `clipA.sources` to ignore interpolated, held and unfilled frames
    - `mappedBFrame`, `weightAt` (0 before, 1 after, eased inside), `blendClip` with length `transitionStart + (clipB.frames.length - bStart)`
    - `blendFrame(i)`: walk bones from the pelvis outward, place each child at parent plus the rotated direction times Reference_Length, place the child at the parent when Reference_Length is zero, take the root from `buildRootTrajectory`
    - Keep a per-Bone append-only axis table indexed by offset into the Transition_Window, filled forward from the previous frame's axis, so scrubbing to any frame returns the same Blend_Frame as playing in order
    - _Requirements: 8.1, 8.2, 8.3, 8.7, 8.10, 8.11, 8.13, 9.1, 9.2, 9.3, 9.4, 9.5, 9.13_

  - [x] 4.3 Re-centre the Root_Trajectory
    - Update `src/blend/rootTrajectory.ts` so `buildRootTrajectory(clipA, clipB, settings)` follows the re-centred rule, applied separately to the world-space and the screen-space hip position, each with its own Recentring_Offset
    - Compute the Integrated_Hip_Position `P(i)` as before (Clip A hip before Transition_Start; previous `P` plus the blended velocity inside the window; previous `P` plus the mapped Clip B velocity after it)
    - Compute `D = P(k) - hipB(mapped(k))` with `k = Transition_Start + Transition_Length`, the first output frame after the window; if `k` is beyond the last output frame, `D` is not needed
    - Output `R(i) = P(i)` before the window, `R(i) = P(i) - D * Blend_Weight(i)` inside the window, and `R(i) = hipB(mapped(i))` after it (the single expression `P(i) - D * w(i)` covers all three ranges), so the hips equal Clip B's after the window, keep moving through the window, and show no constant offset from the B view
    - Keep identity behaviour: when Clip A and Clip B are the same clip with matching cut points, `D = 0` and `R(i) = hipA(i)` within Identity_Tolerance
    - Confirm `Blender.blendFrame` still takes the root from `buildRootTrajectory` with no signature change
    - _Requirements: 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 9.14_

- [x] 5. Transition search and manual settings
  - [x] 5.1 Implement Cut_Point_Search and the Fit_Constraint check
    - `cutPointSearch.ts`: import `MIN_TRANSITION_LENGTH` and `MAX_TRANSITION_LENGTH` from `src/blend/constants.ts` (do not redefine them); export `SEARCH_WINDOW_SECONDS` (2), `DEFAULT_TRANSITION_LENGTH` (30), `satisfiesFitConstraint`, `poseDistance`, `speedDistance`, `findCutPoint`
    - `findCutPoint(clipA, clipB)` returns `TransitionSettings | null`; score pairs in the Search_Window (whole clip if shorter) as pose distance plus speed distance, both pelvis-relative; never score a pair where `min(MAX_TRANSITION_LENGTH, A frames - a, B frames - b)` is below `MIN_TRANSITION_LENGTH`
    - Skip any candidate for which Clip A frame `a`, Clip A frame `a + length - 1`, Clip B frame `b` or Clip B frame `b + length - 1` has source `'unfilled'` (read `Clip.sources`); add a helper `boundaryFramesFilled`
    - Tier 1: pairs that fit `DEFAULT_TRANSITION_LENGTH` with clean boundary frames; return the minimum score with length `DEFAULT_TRANSITION_LENGTH`
    - Tier 2, only if tier 1 is empty: pairs with some clean fitting length of at least `MIN_TRANSITION_LENGTH` and below the default; propose for each the largest such length; return the minimum score
    - Tier 3: if tiers 1 and 2 are empty in the Search_Window, repeat both tiers over the whole of both clips; if still empty, return `null`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.8, 10.16, 10.17_

  - [x] 5.2 Implement manual setting clamping
    - `src/ui/transitionSettings.ts`: round to the nearest whole frame, then clamp Transition_Length to MIN through `min(MAX, A frames - start, B frames - bStart)`, Transition_Start to 0 through `A frames - length`, and B_Start to 0 through `B frames - length`
    - Return the applied settings and a message naming the control, requested value and applied value whenever a value changes
    - Add `restoreProposed` to reset to the proposed settings; add the check that rejects a clip with fewer than MIN_TRANSITION_LENGTH frames
    - Add `unfilledBoundaryWarnings(settings, clipA, clipB): string[]`, returning one warning naming the clip and frame index for each of the four boundary frames (A `start`, A `start + length - 1`, B `bStart`, B `bStart + length - 1`) whose source is `'unfilled'`; it only warns and never restricts or alters the settings
    - _Requirements: 10.6, 10.9, 10.10, 10.11, 10.12, 10.13, 10.14, 10.15, 10.18_

- [x] 6. Projection and stick-figure playback (`src/ui/`)
  - [x] 6.1 Implement projection math
    - `projection.ts`: `BoneLengths` (a record keyed by string), `boneKey(bone)` returning `${parent}>${child}`, and `medianBoneLengths(clip)` giving the median Bone_Length per Bone over the clip's `'detected'` frames (using `Clip.sources`, computed the same way as Reference_Length)
    - `computeDrawingScale(boneLengths: BoneLengths, area)`: the ankle-to-head height from those lengths fills 60 percent of the Drawing_Area height, one scale for both axes and all frames of a view; the A view and the blend view pass Clip A's Reference_Lengths, the B view passes `medianBoneLengths(clipB)`
    - `projectJoint` (normalised hip position times area size plus scaled pelvis-relative offset, no vertical flip)
    - _Requirements: 7.7, 7.10, 7.11, 7.12, 7.13, 7.14_

  - [x] 6.2 Implement playback state and canvas drawing
    - `playback.ts`: state for play, pause, scrub and frame index, advancing at 30 fps, pausing at the last Output_Timeline frame
    - `playback.ts` per-view frame mapping for output frame `i`: `viewFrameIndexA(i, clipA)` returns `min(i, clipA.frames.length - 1)` (holds the last A frame); `viewFrameIndexB(i, clipB, settings)` returns `clamp(bStart + i - transitionStart, 0, clipB.frames.length - 1)` (holds the first B frame while the index is below 0 and the last once beyond the end); the blend view shows Blend_Frame `i`
    - The holds apply to display only and never change the Blender's mapping inside the Transition_Window
    - `canvasView.ts`: draw stick figures for A, B and the blend, with Drawing_Areas using the aspect ratio of video A, video B and video A respectively, mark Unfilled_Frames, mark the Transition_Window on the scrub control
    - _Requirements: 5.7, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 7.15_

  - [x] 6.3 Follow_Camera and keep-inside margin
    - `src/ui/projection.ts`: add `figureAnchor(hipScreen, area, followCamera)` returning `{ x: area.widthPx / 2, y: area.heightPx * 0.5 }` when Follow_Camera is on and `{ x: hipScreen.x * area.widthPx, y: hipScreen.y * area.heightPx }` when off; with Follow_Camera on, `projectJoint` gets the hip position `(0.5, 0.5)` so the same function yields the centred anchor
    - `src/ui/projection.ts`: add `KEEP_INSIDE_MARGIN_FRACTION = 0.02` and change `keepInside(points, anchor, area)` to use per-axis margins `0.02 * area.widthPx` and `0.02 * area.heightPx`, replacing the fixed 4 px `KEEP_INSIDE_MARGIN_PX` default; shrink about the anchor only when the figure's bounding box is larger than the area minus the margins, then translate by the smallest shift that puts every joint at least the margin from each edge; points already inside are returned unchanged
    - `src/ui/canvasView.ts`: each draw computes `anchor = figureAnchor(hipScreen, area, followCamera)`, projects around it, then applies `keepInside` in both modes (display only, never changes a Blend_Frame); the draw function takes the `followCamera` boolean
    - `src/ui/blendPage.ts`: add a Follow_Camera checkbox, checked on load; hold its state as one boolean passed to the draw function of the A view, B view and blend view; on change redraw all three views at the current playback position without touching playback state or the Blender
    - _Requirements: 7.7, 7.11, 7.16, 7.17, 7.18, 7.19, 7.20_

- [x] 7. Page wiring (`src/main.ts`)
  - [x] 7.1 Wire loading, extraction and status display
    - Two file inputs (A and B) using local object URLs only; accept different durations and portrait video
    - Run the model check, then extraction, smoothing and gap filling per clip; discard the previous Clip when a new file is selected; show frames processed and total, and Missing, filled and unfilled counts per clip
    - Show errors for: undecodable file (naming file and clip), missing model, Pose_Landmarker init failure, clip with no Detected_Frame, clip shorter than MIN_TRANSITION_LENGTH; do not enable blending in the last two cases
    - _Requirements: 2.3, 2.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 4.3, 4.4, 4.6, 5.6, 5.8, 10.14_

  - [x] 7.2 Wire blending, transition controls and playback
    - When both clips finish, run `findCutPoint`, display Transition_Start and Transition_Length in seconds and frames, and display B_Start
    - When `findCutPoint` returns `null`, display the message "no valid transition found" and keep the manual controls available
    - Show the warnings from `unfilledBoundaryWarnings` for the current settings, for proposed and manual settings alike, without restricting them
    - Provide controls for Transition_Start, Transition_Length and B_Start using the clamping from 5.2, show clamp messages, and provide the restore control
    - On any settings change construct a new Blender, recompute the blend, update the Output_Timeline length and scrub range, and surface Blender errors in the page
    - Connect the Blender and playback state to the three canvas views
    - _Requirements: 7.5, 7.8, 8.1, 9.5, 10.1, 10.5, 10.6, 10.7, 10.12, 10.15, 10.17, 10.18_

- [x] 11. Sample dancers and pose export (Stage 1, Requirement 16)
  - Task 11 keeps its number so that existing task ids stay unchanged. It sits before checkpoint 8 in the file, and checkpoint 8 and final checkpoint 10 depend on it in the dependency graph.
  - [x] 11.1 Implement the sample clip file module and move `loadVideo`
    - Create `src/extract/sampleClip.ts` (pure, no DOM, `fetch` or MediaPipe dependency): `SAMPLE_SCHEMA_VERSION = 1`, `SAMPLE_DECIMALS = 5`, `EXPORT_COMMAND_HINT = 'npm run export-samples -- <videoA> <videoB>'`, the types `SampleFrame`, `SampleClipFile` and `SampleMeta`, and `SampleClipError` (with `fileName` and `kind` of `'invalid-json' | 'invalid-structure' | 'unsupported-version'`)
    - `roundSample(x)`: round to 5 decimals and turn `-0` into `0`; idempotent
    - `serializeSampleClip(raw, meta)`: allow-list writer that emits only `schemaVersion`, `sampleRate`, `videoWidth`, `videoHeight` and `frames`, and per non-null frame only the 20 Skeleton joints (as `[x, y, z]`) and `hipScreen` (as `[x, y]`), every number through `roundSample`; drop all other properties of the input (extra joints, names, timestamps); throw a plain `Error` on a non-finite coordinate
    - `parseSampleClip(json, fileName)`: throw `SampleClipError` naming the file for non-JSON text (`invalid-json`), for a non-object top level or a missing or non-integer `schemaVersion` (`invalid-structure`), and for an integer `schemaVersion` other than 1 (`unsupported-version`, message names the file, the found version and the supported version 1); check the version before the rest of the structure; then require `sampleRate` 30, positive integer `videoWidth` and `videoHeight`, a non-empty `frames` array, and each frame `null` or an object with all 20 joints as arrays of exactly 3 finite numbers and a `hipScreen` of exactly 2 finite numbers, naming the first offending path (for example `frames[12].joints.leftKnee`); end `invalid-json` and `invalid-structure` messages with the export command hint; ignore unknown extra keys; return `{ raw, meta }` with numbers as read
    - Move `loadVideo` out of `src/main.ts` into `src/extract/loadVideo.ts` and import it from `main.ts`, with no change in behaviour
    - _Requirements: 16.4, 16.5, 16.11, 16.12, 16.20, 16.23_

  - [x] 11.2 Add the "Try with sample dancers" button and refactor `main.ts`
    - In `src/main.ts`, extract the code that follows `Pose_Extractor.extract` in `handleFile` into `processRawClip(slot, raw, size, source)`: set `videoSizes` for the slot from `size`, run `fillGaps(smoothClip(raw.frames))`, print the Missing, filled and unfilled status, report the all-missing and too-short errors, set the clip and call `refreshBlendingState()`
    - Extract the discard step of `handleFile` (bump `generation`, clear clip, error and status, call `onClipsCleared`) into `beginSlot(slot)`, which returns the `stale` check; use both helpers in the upload flow without changing its behaviour
    - Add `#sample-button` labelled "Try with sample dancers" in `index.html` next to the two file inputs, with a small style in `src/styles.css`
    - Implement `loadSamples()`: call `beginSlot` for A and B, then `fetch('/samples/a.json')` and `fetch('/samples/b.json')` as plain same-origin GET requests with no body and no custom headers, handling each file independently; on a non-`ok` response or a thrown request error set that slot's error to a message that names the file and says to run `npm run export-samples -- <videoA> <videoB>`; otherwise call `parseSampleClip(text, fileName)` and show a `SampleClipError` message in that slot's error line; on success, if not stale, call `processRawClip` with the file's `videoWidth` and `videoHeight` and the file name as source
    - Do not call `checkModel` or create a `PoseLandmarker` in the sample flow; blending stays disabled while either slot has an error
    - Selecting a video file after a sample load discards that slot's sample clip, and pressing the button after an upload discards the upload
    - _Requirements: 16.1, 16.2, 16.3, 16.6, 16.7, 16.8, 16.9, 16.10, 16.11, 16.12_

  - [x] 11.3 Implement the export command
    - Add `puppeteer-core` to `devDependencies` in `package.json` and the script `"export-samples": "node scripts/exportSamples.mjs"`; `puppeteer-core` downloads no browser
    - Create `export.html` with file inputs `#file-a` and `#file-b` and a `<pre id="progress">`, and `src/export.ts`: on a `change` event queue work on one promise chain; run `checkModel()`, `loadVideo` from `src/extract/loadVideo.ts`, create the Pose_Landmarker, run `Pose_Extractor.extract`, count `null` frames, and store `window.__export.a` or `.b` as `{ ok: true, json, frames, missing }` (json from `serializeSampleClip` with the video width and height) or `{ ok: false, error }`; a clip with no detected frame returns an error naming the clip; error text never contains the video file name or path; report progress through an exposed `reportProgress` function when present
    - Create `scripts/exportSamples.mjs` doing, in order: fewer than two positional paths prints `Usage: npm run export-samples -- <videoA> <videoB>` and exits 1; each path resolved and checked with `fs.access`, a missing one prints `Video file not found: <path>` and exits 1; Export_Browser lookup (`CHROME_PATH` first, then standard Chrome and Edge locations for Windows, macOS and Linux), printing that Chrome or Edge is needed and naming `CHROME_PATH` and exiting 1 if none is found; check that `public/mediapipe/model/pose_landmarker.task` exists, otherwise print `Pose_Landmarker model missing: run npm run fetch-model first.` and exit 1; start Vite `createServer` on `127.0.0.1` with a free port and `strictPort`; launch headless Chrome or Edge with `puppeteer-core` (flags `--autoplay-policy=no-user-gesture-required` and `--mute-audio`, no `--no-sandbox`); open `/export.html`, call `uploadFile` on `#file-a` then `#file-b`, wait for each result with `timeout: 0` and log progress; print `Clip A: <frames> frames, <missing> Missing_Frames` per clip
    - If either clip failed, print its error, write nothing and exit 1; otherwise write `public/samples/a.json` and `public/samples/b.json` atomically (temporary file in the same directory, then rename), creating `public/samples/` if needed; close the browser and the server in a `finally` block on every path
    - The command accepts paths into the git-ignored `clips/` directory and writes no file name, path or other metadata of the source video
    - _Requirements: 16.13, 16.14, 16.15, 16.16, 16.17, 16.18, 16.19, 16.20, 16.22_

  - [x] 11.4 Run the export once and commit the sample files
    - Run `npm run export-samples -- clips/a.mp4 clips/b.mp4` against the two real clips (the model must already be fetched with `npm run fetch-model`), then confirm `public/samples/a.json` and `public/samples/b.json` exist, hold only the allowed fields, and load through the "Try with sample dancers" button
    - Commit the two JSON files; keep `clips/` in `.gitignore`
    - If no Chrome or Edge executable is available, or the run fails, do not fake the files: report the exact error and leave the task incomplete for the user to run the command with `CHROME_PATH` set
    - _Requirements: 16.13, 16.15, 16.20, 16.21, 16.22_

- [ ] 12. Deployment to GitHub Pages (Stage 1, Requirement 17)
  - Task 12 keeps its number so that existing task ids stay unchanged. It sits before checkpoint 8 in the file, and checkpoint 8 depends on it in the dependency graph.
  - [x] 12.1 Make runtime paths base-aware
    - `vite.config.ts`: set `base: process.env.BASE_PATH ?? '/'`; do not list `export.html` under `build.rollupOptions.input`, so `vite build` bundles `index.html` only
    - `package.json`: add the script `"build": "vite build"` if it is missing
    - `src/extract/modelCheck.ts`: build `MODEL_PATH` and `WASM_PATH` from `import.meta.env.BASE_URL` (`${BASE}mediapipe/model/pose_landmarker.task` and `${BASE}mediapipe/wasm`), so the model-missing check also resolves under any base
    - `src/main.ts`: build the sample URLs as `` `${import.meta.env.BASE_URL}samples/${name}` `` instead of `/samples/${name}`
    - Search `src/`, `index.html` and `scripts/` (excluding `export.html`, which is dev-only) for any other absolute root-relative runtime path such as `/mediapipe` or `/samples` and switch it to `import.meta.env.BASE_URL`
    - Verify: run `BASE_PATH=/PoseCraft/ npm run build` (on PowerShell set `$env:BASE_PATH='/PoseCraft/'` first), confirm `dist/` contains no `export.html`, and confirm that `dist/index.html` and the built JS contain no root-relative runtime path (`"/mediapipe`, `"/samples`, `'/mediapipe`, `'/samples`) that lacks the `/PoseCraft/` prefix; confirm a plain `npm run build` and `npm start` still work with base `/`
    - _Requirements: 17.6, 17.7, 17.8_

  - [ ] 12.2 Add the Deploy_Workflow
    - Create `.github/workflows/deploy.yml` as given in the design's Deployment subsection: triggers `push` on `main` and `workflow_dispatch`; `permissions` of `contents: read`, `pages: write`, `id-token: write`; `concurrency` group `pages` with `cancel-in-progress: false`
    - Job `build` with `if: github.ref == 'refs/heads/main'` on `ubuntu-latest`: `actions/checkout@v4`, `actions/setup-node@v4` (Node 20, `cache: npm`), `npm ci`, `npm run fetch-model`, `npm run build` with `BASE_PATH: /PoseCraft/`, `actions/upload-pages-artifact@v3` with `path: dist`; each step is a separate step so that a failing `fetch-model` fails the job before the build and no deployment is published
    - Job `deploy` with `needs: build`, `environment` `github-pages` with the page URL output, and `actions/deploy-pages@v4` (step id `deployment`)
    - Confirm `.gitignore` lists `public/mediapipe/model/` and `public/mediapipe/wasm/` so the model file stays out of git; the workflow does not change repository settings (the owner enables Settings > Pages > Source = GitHub Actions once)
    - Check that the YAML parses (for example with a local YAML parse); do not run the workflow
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.9, 17.10, 17.11, 17.12, 17.13_

  - [ ] 12.3 Open the pull requests
    - Commit the work of tasks 12.1 and 12.2 on the current feature branch and push it; do not push to `main` or `dev` directly
    - Open a pull request feature branch -> `dev` and then a pull request `dev` -> `main` with the `gh` CLI if it is installed and authenticated; otherwise print the two GitHub compare URLs (`https://github.com/<owner>/PoseCraft/compare/dev...<feature-branch>` and `https://github.com/<owner>/PoseCraft/compare/main...dev`, with the owner taken from `git remote get-url origin`) for the user to open
    - Do not merge either pull request; merging `dev` into `main` is what triggers the first deployment and is left to the user
    - If the `dev` branch does not exist on the remote, report that and stop rather than creating it without asking
    - _Requirements: 17.14, 17.15_

- [ ] 8. Checkpoint - the page works
  - Run `npm install`, `npm run fetch-model` and `npm start`, then load `clips/a.mp4` and `clips/b.mp4` and watch A, B and the blend. Press "Try with sample dancers" and check that the same views and controls work from the two sample files. Ensure the build compiles, ask the user if questions arise.

- [ ] 9. Optional property-based and unit tests (Stage 2)
  - [ ]* 9.1 Write the Pose_Generator in `test/poseGenerator.ts`
    - fast-check arbitraries: unit vectors over the full sphere, bone lengths 0.05 to 0.6 m with one fixed Bone_Length per Bone across all frames of a clip, clips of 2 to 120 frames, clip pairs with different bone lengths where both Clip A and Clip B have at least `MAX_TRANSITION_LENGTH` plus one frames, forced opposite, Near_Opposite, near-identical and zero-length bones, bounded frame motion, clips with Unfilled_Frames (with matching `sources`), transition settings that satisfy the Fit_Constraint
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9_

  - [ ]* 9.2 Write property test for derived joints
    - **Property 1: Derived joints are exact midpoints**
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.7**

  - [ ]* 9.3 Write property test for built pose frames
    - **Property 2: Built pose frames are structurally complete and world-sourced**
    - **Validates: Requirements 6.4, 6.5, 6.8, 4.5**

  - [ ]* 9.4 Write property test for smoothing
    - **Property 3: Smoothing reduces jitter without losing the underlying signal**
    - **Validates: Requirements 5.1**

  - [ ]* 9.5 Write property test for gap filling
    - **Property 4: Gap filling matches the stated rule for every gap length and position**
    - **Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6**

  - [ ]* 9.6 Write property test for the generator
    - **Property 5: Generated clips and clip pairs are structurally valid**
    - **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.7, 11.9**

  - [ ]* 9.7 Write property test for axis continuity
    - **Property 6: The rotation axis is sign-continuous and deterministic for opposite directions**
    - **Validates: Requirements 8.4, 8.5, 8.7, 14.5, 14.6**

  - [ ]* 9.8 Write property test for the fallback axis
    - **Property 7: A Bone with no previous axis gets a deterministic fallback axis**
    - **Validates: Requirements 8.6**

  - [ ]* 9.9 Write property test for near-identical directions
    - **Property 8: Near-identical directions resolve to the Clip B direction**
    - **Validates: Requirements 8.9**

  - [ ]* 9.10 Write property test for bone lengths across the timeline
    - **Property 9: Bone lengths are preserved across the blended timeline**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.10, 12.1, 12.3, 12.4, 12.5, 12.6**

  - [ ]* 9.11 Write property test for median Reference_Length
    - **Property 10: Reference_Length is the median over Clip A's detected frames only**
    - **Validates: Requirements 8.2, 12.10**

  - [ ]* 9.12 Write property test for bone lengths at every blend weight
    - **Property 11: Bone lengths are preserved at every blend weight**
    - **Validates: Requirements 12.7**

  - [ ]* 9.13 Write property test for easing and Blend_Weight
    - **Property 12: The ease-in-out curve is bounded, monotonic, and fixes its endpoints, and the Blend_Weight matches the windowed easing rule**
    - **Validates: Requirements 8.11, 8.12**

  - [ ]* 9.14 Write property test for frame mapping and Fit_Constraint
    - **Property 13: Output frames map to the documented source frames, and the output timeline has the documented length**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.13, 13.7**

  - [ ]* 9.15 Write property test for directions outside the window
    - **Property 14: Bone directions match the source clip outside the Transition_Window**
    - **Validates: Requirements 13.3, 13.4**

  - [ ]* 9.16 Write property test for the Root_Trajectory
    - **Property 15: The Root_Trajectory follows the velocity-blend rule and stays bounded**
    - In world and screen space: `R(i)` equals Clip A's hip before the window; `P(i)` integrates the blended velocity inside the window and Clip B's velocity after it; `D = P(k) - hipB(mapped(k))` per space; `R(i) = P(i) - D * Blend_Weight(i)` inside the window; per-frame hip displacement is at most the larger input displacement plus `|D| * Max_Weight_Step` (at most `1.5 / Transition_Length`)
    - **Validates: Requirements 9.6, 9.7, 9.8, 9.9, 9.10, 9.11**

  - [ ]* 9.17 Write property test for identity blending
    - **Property 16: Blending a clip with itself reproduces that clip**
    - Use clips with one fixed Bone_Length per Bone; check every joint coordinate and the Root_Trajectory (world and screen) within Identity_Tolerance, and that the Recentring_Offset of each space is zero within Identity_Tolerance
    - **Validates: Requirements 13.1, 9.12**

  - [ ]* 9.18 Write property test for the smoothness bound
    - **Property 17: No sudden joint jump**
    - Use `Smoothness_Bound = Input_Motion + C * Pose_Difference / Transition_Length` with `C = 3` (smoothstep has maximum slope 1.5, plus headroom) for joints, including large Pose_Difference with MIN_TRANSITION_LENGTH
    - For the Root_Trajectory in world and screen space use `Root_Smoothness_Bound = Input_Motion_hip + |D| * Max_Weight_Step`, with `D` the Recentring_Offset of that space and `Max_Weight_Step` at most `1.5 / Transition_Length`; check consecutive frame pairs before, inside, across both boundaries of, and after the Transition_Window
    - **Validates: Requirements 14.1, 14.2, 14.3, 14.4**

  - [ ]* 9.19 Write property test for opposite-direction midpoint
    - **Property 18: The blended direction at the midpoint of an exactly opposite rotation is perpendicular to its axis**
    - Use exactly opposite bones only; exclude Near_Opposite bones, whose residual correction tilts the midpoint
    - **Validates: Requirements 14.7**

  - [ ]* 9.20 Write property test for finiteness and non-finite input
    - **Property 19: Every Blend_Frame coordinate is finite, and non-finite input is rejected with a located error**
    - **Validates: Requirements 8.13, 14.9, 14.10**

  - [ ]* 9.21 Write property test for Cut_Point_Search
    - **Property 20: The cut-point search prefers the default-length tier, minimizes the score within its tier, and never uses an unfilled boundary frame**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.16, 10.17**

  - [ ]* 9.22 Write property test for setting clamping
    - **Property 21: Transition settings are clamped to their documented ranges**
    - **Validates: Requirements 10.9, 10.10, 10.11, 10.12, 10.13**

  - [ ]* 9.23 Write property test for Drawing_Scale
    - **Property 22: The Drawing_Scale fills 60% of the Drawing_Area height and is shared by both axes**
    - **Validates: Requirements 7.12, 7.13**

  - [ ]* 9.24 Write property test for joint projection
    - **Property 23: Joint projection places the pelvis-relative offset at the scaled hip screen position**
    - **Validates: Requirements 7.11, 7.14**

  - [ ]* 9.26 Write property test for weights 0 and 1
    - **Property 24: Blended direction equals the source direction at weights 0 and 1**
    - Cover regular, exactly opposite and Near_Opposite bones, including bones whose Rotation_Axis is reused; assert the axis is unchanged by the residual correction
    - **Validates: Requirements 8.14, 8.15, 13.8**

  - [ ]* 9.25 Write example-based and state-machine tests for scrub/playback consistency and page logic
    - These tests are optional, like the property tests, and the page is complete without them
    - Scrubbing to frame k after jumping around returns the same Blend_Frame as playing to k in order, including for opposite-direction bones
    - Playback state machine (play, pause, scrub, stop at last frame) tested against the state object, per-view frame mapping holds (`viewFrameIndexA`, `viewFrameIndexB`), `fetchModel.mjs` failure exit status, missing-model message
    - Follow_Camera and keep-inside: `figureAnchor` returns the Drawing_Area centre horizontally and 50 percent of its height when on, and the `Hip_Screen_Position` times the Drawing_Area when off; Follow_Camera is on by default; toggling it redraws all three views at the current playback position; `keepInside` leaves every joint at least 2 percent of the Drawing_Area width and height from each edge in both modes, returns points unchanged when already inside, and shrinks only when a shift cannot fit
    - _Requirements: 1.5, 1.6, 7.3, 7.4, 7.5, 7.6, 7.9, 7.15, 7.16, 7.17, 7.18, 7.19, 7.20, 8.7, 15.1_

  - [ ]* 9.27 Write property test for hip position after the window
    - **Property 25: After the Transition_Window the hip position equals Clip B's**
    - In both screen and world space, `R(i)` for every output frame `i` after the window is within Identity_Tolerance of the Clip B hip position at `B_Start + (i - Transition_Start)`
    - **Validates: Requirements 9.9, 9.14**

  - [ ]* 9.28 Write property test for sample clip files
    - **Property 26: Sample clip files round-trip up to the fixed precision, contain only allowed fields, and invalid files are rejected with an error naming the file**
    - Use a raw-clip arbitrary (frames that are `null` or complete `PoseFrame`s with finite coordinates, including `-0` and values that round to the same 5-decimal number, and extra properties on the input frames); compare `parseSampleClip(serializeSampleClip(raw, meta), name)` with the input after `roundSample`; check the top-level and per-frame keys of the written JSON; mutate a valid serialized object one field at a time for the invalid-structure cases, and check the `invalid-json` and `unsupported-version` kinds and messages
    - **Validates: Requirements 16.4, 16.5, 16.11, 16.12, 16.20, 16.23**

  - [ ]* 9.29 Write example tests for the sample button flow and the export helpers
    - With `fetch` stubbed: a 404 or thrown request error shows an error naming the file and `npm run export-samples`; a 200 response with non-JSON text shows the `invalid-json` message naming the file; an unsupported `schemaVersion` shows the file, found version and supported version; two valid files fill `videoSizes` from the JSON, set both clips and enable blending; blending stays disabled while either slot has an error; selecting a video file after a sample load discards that slot's clip; requests are same-origin GETs to `/samples/a.json` and `/samples/b.json` only
    - Export helpers, where separable in `scripts/exportSamples.mjs` (argument check, browser lookup with `CHROME_PATH` first, both files written only when both clips succeeded); the full export is not run in `npm test`
    - _Requirements: 16.2, 16.6, 16.7, 16.10, 16.11, 16.12, 16.16, 16.17, 16.18, 16.19_

- [ ] 10. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass with `npm test`, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped; the page in tasks 1 to 8 is complete without them, and this includes the example-based and state-machine tests in 9.25
- Each task references specific requirements for traceability
- Property tests validate the design's correctness properties 1 to 26, one property per sub-task
- Requirement 15.6 holds because no Stage 1 task depends on `test/`

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1"] },
    { "id": 2, "tasks": ["2.2", "3.1", "3.2"] },
    { "id": 3, "tasks": ["3.3", "3.4", "4.1", "5.1", "6.1"] },
    { "id": 4, "tasks": ["4.2", "4.3", "5.2"] },
    { "id": 5, "tasks": ["6.2"] },
    { "id": 6, "tasks": ["6.3"] },
    { "id": 7, "tasks": ["7.1"] },
    { "id": 8, "tasks": ["7.2"] },
    { "id": 9, "tasks": ["11.1"] },
    { "id": 10, "tasks": ["11.2", "11.3"] },
    { "id": 11, "tasks": ["11.4"] },
    { "id": 12, "tasks": ["12.1"] },
    { "id": 13, "tasks": ["12.2"] },
    { "id": 14, "tasks": ["12.3"] },
    { "id": 15, "tasks": ["8"] },
    { "id": 16, "tasks": ["9.1"] },
    { "id": 17, "tasks": ["9.2", "9.3", "9.4", "9.5", "9.6", "9.7", "9.8", "9.9", "9.10", "9.11", "9.12", "9.13", "9.14", "9.15", "9.16", "9.17", "9.18", "9.19", "9.20", "9.21", "9.22", "9.23", "9.24", "9.25", "9.26", "9.27", "9.28", "9.29"] },
    { "id": 18, "tasks": ["10"] }
  ]
}
```
