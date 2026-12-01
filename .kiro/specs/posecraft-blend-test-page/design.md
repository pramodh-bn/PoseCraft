# Design Document

## Overview

The Test_Page is a static, browser-only app with two parts, built and delivered in the order the requirements name them:

- **Stage 1 (the page)**: load two local videos, extract poses with MediaPipe Pose Landmarker, smooth and gap-fill them, search for a good transition point, blend A into B, and play A / B / blend as stick figures with playback controls. This is the deliverable a person actually watches to judge the blend. Stage 1 is complete and usable on its own.
- **Stage 2 (the tests, optional)**: a property-based test suite, built after Stage 1 works, that checks the blend math Stage 1 uses — bone length, identity, frame mapping, smoothness and rotation-axis consistency. No Stage 1 requirement depends on a Stage 2 result.

Stage 1 also includes the sample dancers (Requirement 16): a "Try with sample dancers" button that loads two pre-extracted pose files (`public/samples/a.json`, `public/samples/b.json`) so the blend can be judged without videos, and an export command (`npm run export-samples -- <videoA> <videoB>`) that produces those two files once from local videos. The sample files hold only joint positions, so they can be committed while `clips/` stays git-ignored.

This ordering is structural, not just sequential: the blend math lives in a pure, dependency-free module (`src/blend/`) from the start, so Stage 1 can use it directly and Stage 2 can test it without any MediaPipe, video or DOM dependency.

### Key behaviours this design must get right

The requirements document calls out six behaviours as the definition of the blend (see its "Blend behaviour" section); this design implements each as follows:

1. **Bone lengths.** Every Bone keeps a fixed `Reference_Length`, equal to the median `Bone_Length` over Clip A's `Detected_Frame`s only (interpolated, held and `Unfilled_Frame`s are excluded from the median, using the per-frame `sources` flag on `Clip`) — see Components and Interfaces, `referenceLength`. For real extracted clips, whose bone lengths vary from frame to frame, every `Blend_Frame` uses this median `Reference_Length`, not the `Bone_Length` of the matching source frame. Generated test clips have one fixed `Bone_Length` per Bone, so for them the median equals that length.
2. **Hip position.** The hip position follows the re-centred `Root_Trajectory` rule (Requirement 9), never copied from Clip A alone: a blended hip velocity is integrated, then the result is shifted by the `Recentring_Offset` scaled by the `Blend_Weight`, so that after the window the hip equals the matching Clip B hip position. The hips keep moving through the transition, with no jump and no freeze, and the blend figure shows no constant offset from the B view — see `src/blend/rootTrajectory.ts`.
3. **Opposite and near-opposite directions.** The Blender rotates each Bone about a `Rotation_Axis` carried as per-Bone state from the previous output frame, and never averages the two directions — see "Rotation axis selection" below.
4. **Skeleton.** Includes the derived pelvis, spine, neck, and the heels and toes — see `src/blend/skeleton.ts`.
5. **Transition length bounds.** `MIN_TRANSITION_LENGTH = 3`, `MAX_TRANSITION_LENGTH = 90` — see `src/blend/constants.ts`, shared by the Blender, `cutPointSearch.ts` and the UI.
6. **Timeline / Fit_Constraint.** The whole `Transition_Window` lies inside both clips: `Transition_Start + Transition_Length <= clipA.frames.length` and `B_Start + Transition_Length <= clipB.frames.length`. No frame of Clip A or Clip B is held or repeated inside the `Transition_Window`. This is enforced in three places (Requirement 9.4, 10.2, 10.9–10.13): the cut-point search only proposes settings that already satisfy it; the manual controls clamp any out-of-range value and display what was requested and what was applied; and the `Blender` itself re-checks it eagerly and throws if it is ever violated, so a bug elsewhere in the pipeline cannot silently feed the Blender bad settings. The `Blender` likewise throws if `Transition_Length` lies outside `MIN_TRANSITION_LENGTH`..`MAX_TRANSITION_LENGTH` (Requirement 9.13).

### Settling the items the requirements leave open

**1. The smoothing filter (Requirement 5.1).** This design uses a **one-euro filter** per landmark coordinate, applied independently to each of x, y, z (world landmarks) and each of x, y (image landmarks). The one-euro filter is chosen over a plain moving average because it adapts its cutoff frequency to the signal's speed: it suppresses jitter when a joint is nearly still (common in dance holds) and tracks fast motion with low lag (common in dance moves), without the fixed-window lag a moving average would add during a fast arm swing. It needs only two tuned constants (`minCutoff`, `beta`) and is a well-documented, small, dependency-free algorithm. Reference: [Casiez, Roussel, Vogel, "1€ Filter: A Simple Speed-based Low-pass Filter for Noisy Input in Interactive Systems," CHI 2012](https://gery.casiez.fr/1euro/).

   Starting constants: `minCutoff = 1.0 Hz`, `beta = 0.3`, `dCutoff = 1.0 Hz`, with the known sample interval `1/30 s` (Sample_Rate). These are exposed as named constants in `src/extract/smoothing.ts` so they can be hand-tuned against the two real clips during Stage 1 without changing the algorithm.

**2. The pose and movement-speed similarity score for Cut_Point_Search (Requirement 10.1).** For every candidate pair (clip A frame `a` in the Search_Window, clip B frame `b` in the Search_Window) that satisfies the Fit_Constraint for some valid Transition_Length, the score is:

   ```
   score(a, b) = poseDistance(a, b) + speedWeight * speedDistance(a, b)
   ```

   - `poseDistance(a, b)`: mean over all Skeleton joints of the Euclidean distance between joint `j`'s world position in frame `a` and in frame `b`, after translating both frames so their pelvis is at the origin (so the score compares posture, not screen position).
   - `speedDistance(a, b)`: the absolute difference between frame `a`'s and frame `b`'s per-joint average speed, where a frame's speed is the mean Euclidean distance each joint moved from the previous frame (also pelvis-relative), divided by the frame interval.
   - `speedWeight = 1.0` (metres-per-second and metres are both O(0.1–1) for dance motion at 30 fps, so no rescaling is needed; this is a tunable constant, not a derived one).

   `Cut_Point_Search` picks the `(a, b)` minimizing `score(a, b)` over the Search_Window (or the whole clip, per Requirement 10.3, if a clip is shorter than 2 seconds), using a two-tier candidate rule (Requirements 10.1, 10.4, 10.16, 10.17). Tier 1 admits only pairs that fit `DEFAULT_TRANSITION_LENGTH` with no unfilled boundary frame; tier 2 is used only when tier 1 is empty and admits pairs that fit some shorter length of at least `MIN_TRANSITION_LENGTH`; if both are empty the search returns `null`. See "Cut-point search and the Fit_Constraint" below.

**3. The constant `C` in the Smoothness_Bound (Requirement 14.1, glossary).** The bound is:

   ```
   Smoothness_Bound = Input_Motion + C * Pose_Difference / Transition_Length
   ```

   (The same formula, with `C = 3`, is used by Property 17.)

   The hip position (`Root_Trajectory`, world and screen) has its own bound, the `Root_Smoothness_Bound` (Requirement 14.4):

   ```
   Root_Smoothness_Bound = Input_Motion_hip + |D| * Max_Weight_Step
   ```

   where `Input_Motion_hip` is the largest per-frame hip displacement over the Clip A and Clip B frames used, `D` is the `Recentring_Offset` of that space, and `Max_Weight_Step <= 1.5 / Transition_Length` for smoothstep. The extra term exists because re-centring moves the hip by `D * (weight(i) - weight(i-1))` on top of the integrated velocity. The bound for non-root joints is unchanged.

   `C = 3`. The ease-in-out curve is smoothstep, `3t^2 - 2t^3`, whose steepest slope is 1.5 times its average slope, so one frame can cover up to 1.5 times its even share of the sweep; the remaining factor of 2 gives headroom for the chord distance a rotating bone's joint travels. This matches the glossary entry in the requirements. `C` is a single named constant, so if Property 17's worst case (a bone flipping to the opposite direction over the minimum `Transition_Length` of 3 frames) shows it is still too tight, only that constant changes, not the formula shape.

## Architecture

```mermaid
flowchart TB
    subgraph "Stage 1: the page (src/)"
        direction LR
        subgraph ui["UI (src/ui/)"]
            FileInputs[File inputs A/B]
            Playback[Play / pause / scrub]
            Canvas[Stick-figure canvas x3]
            Controls[Transition controls]
            Projection[projection.ts<br/>Drawing_Scale + hip placement]
            SampleBtn[Try with sample dancers button]
            Process[main.ts processRawClip<br/>shared by upload and sample flows]
        end
        subgraph extract["src/extract/"]
            SampleClip[sampleClip.ts<br/>serializeSampleClip / parseSampleClip<br/>pure, no DOM]
            Extractor[Pose_Extractor<br/>MediaPipe video mode]
            Smooth[smoothing.ts<br/>one-euro filter, gap fill]
            CutSearch[cutPointSearch.ts<br/>Cut_Point_Search, Fit_Constraint]
        end
        subgraph blend["src/blend/ (pure, shared with Stage 2)"]
            Types[types.ts<br/>PoseFrame, Clip, TransitionSettings]
            Constants[constants.ts<br/>MIN/MAX_TRANSITION_LENGTH]
            Skeleton[skeleton.ts]
            Easing[easing.ts]
            Geometry[geometry.ts]
            Blender[blender.ts]
            Root[rootTrajectory.ts]
        end
    end

    subgraph setup["Setup (one-time, Stage 1 prerequisite)"]
        FetchModel[scripts/fetchModel.mjs<br/>Fetch_Command]
        PublicModel[public/mediapipe/model/<br/>served locally by Vite]
    end

    subgraph exportcmd["Export command (one-time, developer)"]
        ExportScript[scripts/exportSamples.mjs<br/>Vite createServer + puppeteer-core]
        ExportPage[export.html + src/export.ts]
        SampleFiles[public/samples/a.json, b.json<br/>committed]
    end

    subgraph "Stage 2: the tests (test/, optional)"
        PoseGen[poseGenerator.ts]
        Props[property tests]
        Units[unit tests]
    end

    FetchModel --> PublicModel --> Extractor

    ExportScript --> ExportPage
    PublicModel --> ExportPage
    ExportPage --> Extractor
    ExportPage --> SampleClip
    ExportScript -->|writes| SampleFiles
    SampleBtn -->|same-origin GET| SampleFiles
    SampleFiles --> SampleClip --> Process

    FileInputs --> Extractor --> Process --> Smooth --> CutSearch
    CutSearch --> Controls
    Smooth --> Blender
    Skeleton --> Blender
    Easing --> Blender
    Geometry --> Blender
    Root --> Blender
    Blender --> Playback --> Canvas
    Blender --> Projection --> Canvas

    PoseGen --> Props
    Blender --> Props
    Skeleton --> Props
    Easing --> Props
    Root --> Props
    CutSearch --> Props
    Projection --> Props
    SampleClip --> Props
    Blender --> Units
```

`src/blend/` has no dependency on `@mediapipe/tasks-vision`, the DOM, or `fetch`. `src/extract/` and `src/ui/` depend on `src/blend/` but not the reverse, so Stage 2 can test `src/blend/` in isolation (Requirement 15.3).

### Toolchain

- **Language**: TypeScript, bundled with **Vite** (`npm start` runs `vite`, serving the page with no backend, satisfying Requirement 1.2).
- **Fetch_Command**: `npm run fetch-model` runs `scripts/fetchModel.mjs`, a small Node script with no project dependencies beyond the `fetch` global, that downloads the Pose_Landmarker task file (and, if MediaPipe's WAsm assets are not bundled with `@mediapipe/tasks-vision`'s npm package, the WAsm binaries) into `public/mediapipe/model/` (Requirement 1.3). On a failed download the script prints the failing URL and the underlying error to stderr and exits with a non-zero status (Requirement 1.6).
- **Local serving of model and WAsm files**: `public/mediapipe/` is served by Vite's static file server like any other public asset, at a stable path (e.g. `/mediapipe/model/pose_landmarker.task`), so `Pose_Extractor` initialization points `PoseLandmarker.createFromOptions` at that local path instead of a CDN URL. Because `public/` is served verbatim and untouched by the bundler, the same files the Fetch_Command downloads are the files the running page loads — there is no separate "copy into dist" step to keep in sync. This is what makes Requirement 1.4 (no network access after `npm install` and the Fetch_Command) and Requirement 2.2 (no network request carries video or landmark data — there being no network request to the model at all once fetched) true together.
- **Missing-model detection**: at startup, before constructing `PoseLandmarker`, the Test_Page issues a local `HEAD`/`GET` to the expected model path; a failure (404 or network error, both same-origin since the path is local) is treated as Requirement 1.5's "model file missing" case and displays the file path and the Fetch_Command, without attempting Pose_Landmarker initialization.
- **Export command**: `npm run export-samples -- <videoA> <videoB>` runs `scripts/exportSamples.mjs` (Requirement 16.13). `puppeteer-core` is added as a dev dependency; it ships no browser, so nothing is downloaded (Requirement 16.14). See "Sample export command" below.
- **Test runner**: Vitest (`npm test` → `vitest run`, no watch mode, Requirement 15.1).
- **Property-based testing library**: fast-check.

#### Deployment (Requirement 17)

The site is published to GitHub Pages at `https://<owner>.github.io/PoseCraft/` by the Deploy_Workflow, `.github/workflows/deploy.yml`.

**Preconditions (not done by the workflow).** The repository owner enables Settings > Pages > Source = GitHub Actions once. The workflow does not change repository settings (Requirement 17.13).

**Branch flow.** Work goes feature branch -> `dev` -> `main`, each step by pull request. The workflow triggers on `push` to `main` and on `workflow_dispatch`, and no other branch triggers it (Requirements 17.1, 17.2, 17.14, 17.15). `workflow_dispatch` is restricted to deploying `main` with a job condition `if: github.ref == 'refs/heads/main'`, so a manual run from another branch does not publish.

**Workflow structure.** Two jobs, `build` and `deploy`, with `deploy` depending on `build` through `needs`:

```yaml
name: Deploy to GitHub Pages
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  build:
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci
      - run: npm run fetch-model
      - run: npm run build
        env:
          BASE_PATH: /PoseCraft/
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist
  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```

Steps in order (Requirements 17.3, 17.5, 17.7):

1. **Checkout** the repository.
2. **Setup Node** with `actions/setup-node` and `cache: npm`, so the npm download cache is restored between runs.
3. **`npm ci`** installs the exact versions from `package-lock.json`.
4. **`npm run fetch-model`** downloads the model and the WebAssembly files into `public/mediapipe/` before the build, so Vite copies them into `dist/`. The model file stays out of git (Requirement 17.4; `public/mediapipe/model/` and the downloaded WASM files are listed in `.gitignore`). `scripts/fetchModel.mjs` already exits non-zero on a failed download and prints the URL and error (Requirement 1.6). GitHub Actions stops a job at the first failing step, so a failed download fails the `build` job before `npm run build`, the `deploy` job never starts, and the previous deployment stays online (Requirement 17.5).
5. **`npm run build`** runs with `BASE_PATH=/PoseCraft/`.
6. **`actions/upload-pages-artifact`** uploads `dist/`.
7. **`actions/deploy-pages`** publishes the artifact. The job needs the permissions `pages: write` (to deploy) and `id-token: write` (so the action can verify that the deployment comes from this workflow), plus `contents: read` for checkout.

The `concurrency` group `pages` with `cancel-in-progress: false` lets a running deployment finish and queues the next one, so two pushes in quick succession never publish out of order or abort a deployment halfway.

**Base path handling (Requirements 17.6 to 17.8).** The site lives under a sub-path on GitHub Pages, so no runtime URL may start with a bare `/`.

- `vite.config.ts` sets `base: process.env.BASE_PATH ?? '/'`. Locally the variable is unset, so `npm start` and `npm run export-samples` serve from `/` as before. Vite then rewrites the asset URLs in the built `index.html` and exposes the value to the code as `import.meta.env.BASE_URL`, which always ends with `/`.
- `src/extract/modelCheck.ts` builds its paths from that value:

  ```ts
  const BASE = import.meta.env.BASE_URL; // '/' locally, '/PoseCraft/' on Pages
  export const MODEL_PATH = `${BASE}mediapipe/model/pose_landmarker.task`;
  export const WASM_PATH = `${BASE}mediapipe/wasm`;
  ```

  The model-missing check (Requirement 1.5) requests `MODEL_PATH`, so it also resolves under any base. `poseExtractor.ts` already imports both constants and needs no change.
- `src/main.ts` builds the sample URL as `` `${import.meta.env.BASE_URL}samples/${name}` `` instead of `` `/samples/${name}` `` (Requirement 16.2 is unchanged: a same-origin GET of one of the two sample files).
- No other source file contains an absolute `/mediapipe` or `/samples` path. A grep for those two prefixes is part of the review of this change.

**Same-origin, no backend (Requirements 17.9 to 17.11).** The model, the WebAssembly files and the sample JSON files are all copied from `public/` into `dist/`, so the deployed page requests them from its own origin. The deployed site is static files only. The Test_Page code is unchanged apart from the paths above, so no request carries video or landmark data (Requirement 2.2).

**`export.html` is not part of the build (Requirement 17.12).** `export.html` and `src/export.ts` serve only the Export_Command through the Vite dev server. `vite.config.ts` does not list `export.html` under `build.rollupOptions.input`, so `vite build` bundles `index.html` only and `dist/` contains no export page. The Export_Command is unaffected, because the dev server serves `export.html` from the project root regardless of the build configuration.

**Verification.** A local run of `BASE_PATH=/PoseCraft/ npm run build` followed by `npx vite preview` serves the site at `/PoseCraft/`. Opening it checks that the model check passes, the Sample_Button loads both samples, and `dist/` has no `export.html`. These are manual checks. The workflow itself is not unit-tested, because it is infrastructure configuration (see "When NOT to use property-based testing").

## Components and Interfaces

### `src/blend/skeleton.ts`

```ts
export type JointName =
  | 'pelvis' | 'spine' | 'neck' | 'head'
  | 'leftShoulder' | 'leftElbow' | 'leftWrist'
  | 'rightShoulder' | 'rightElbow' | 'rightWrist'
  | 'leftHip' | 'leftKnee' | 'leftAnkle' | 'leftHeel' | 'leftToe'
  | 'rightHip' | 'rightKnee' | 'rightAnkle' | 'rightHeel' | 'rightToe';

export interface Bone { parent: JointName; child: JointName; }

// Rooted at 'pelvis'; every bone listed parent before child (Requirement 6.6).
export const SKELETON_BONES: readonly Bone[];
export const ROOT_JOINT: JointName = 'pelvis';
```

`SKELETON_BONES` connects: pelvis→spine, spine→neck, neck→head, neck→leftShoulder/rightShoulder, leftShoulder→leftElbow→leftWrist (mirrored right), pelvis→leftHip/rightHip, leftHip→leftKnee→leftAnkle→leftHeel, leftAnkle→leftToe (mirrored right).

### `src/extract/mediapipeJoints.ts`

Maps MediaPipe's 33 pose landmarks (indices per the [Pose Landmarker landmark list](https://ai.google.dev/edge/api/mediapipe/python/mp/tasks/vision/PoseLandmark): 11/12 shoulders, 13/14 elbows, 15/16 wrists, 23/24 hips, 25/26 knees, 27/28 ankles, 29/30 heels, 31/32 foot index, 0 nose) to `JointName`:

```ts
// Direct copy from World_Landmarks / Image_Landmarks indices.
export const DIRECT_LANDMARK_INDEX: Partial<Record<JointName, number>>; // e.g. leftShoulder: 11

// Derived joints (Requirement 6.1-6.3):
export function derivePelvis(lm: Landmarks): Vec3;   // midpoint(leftHip=23, rightHip=24)
export function deriveNeck(lm: Landmarks): Vec3;     // midpoint(leftShoulder=11, rightShoulder=12)
export function deriveSpine(pelvis: Vec3, neck: Vec3): Vec3; // midpoint(pelvis, neck)
export function deriveHead(lm: Landmarks): Vec3;     // nose landmark (0), kept as-is

export function buildPoseFrame(world: Landmarks, image: Landmarks): PoseFrame;
export function hipScreenPosition(image: Landmarks): Vec2; // midpoint of image-space left/right hip (Requirement 6.7)
```

`buildPoseFrame` takes joint positions from `World_Landmarks` (Requirement 6.8) and the `Hip_Screen_Position` from `Image_Landmarks` (Requirement 6.7).

### `src/extract/poseExtractor.ts`

```ts
export interface ExtractionProgress { processed: number; total: number; }

export class Pose_Extractor {
  constructor(landmarker: PoseLandmarker); // MediaPipe video-mode instance (Requirement 4.1)

  // Samples `video` at Sample_Rate (30fps), reports progress via onProgress,
  // returns one PoseFrame | null (Missing_Frame) per sampled tick (Requirement 4.2, 4.5).
  extract(video: HTMLVideoElement, onProgress: (p: ExtractionProgress) => void): Promise<RawClip>;
}

export interface RawClip { frames: (PoseFrame | null)[]; }
```

The extraction loop uses `requestVideoFrameCallback`/seeked timing combined with `await` yields between samples so the main thread stays responsive to input (Requirement 4.7); MediaPipe video-mode detection itself runs synchronously per call but each call is a short task.

### `src/extract/smoothing.ts`

```ts
export interface OneEuroParams { minCutoff: number; beta: number; dCutoff: number; }
export const DEFAULT_ONE_EURO: OneEuroParams; // { minCutoff: 1.0, beta: 0.3, dCutoff: 1.0 }

// One-euro filter state machine for a single scalar channel.
export class OneEuroFilter {
  constructor(params: OneEuroParams, sampleRate: number);
  filter(value: number, timestamp: number): number;
}

// Applies an independent OneEuroFilter per coordinate per joint across a clip's
// detected frames, in frame order (Requirement 5.1).
export function smoothClip(frames: (PoseFrame | null)[]): (PoseFrame | null)[];

export interface FilledFrame {
  pose: PoseFrame;
  source: 'detected' | 'interpolated' | 'unfilled'; // Detected_Frame / Short_Gap fill / Unfilled_Frame
  unfilled: boolean; // true only for 'unfilled' (Requirement 5.3, 5.5)
}

// Short_Gap fill (<=5 missing frames between two Detected_Frames): each
// Missing_Frame in the gap gets a linearly interpolated pose between the two
// Detected_Frames, source: 'interpolated' (Requirement 5.2).
//
// Long_Gap (>5 missing frames between two Detected_Frames): every Missing_Frame
// in the gap is an Unfilled_Frame. Its Placeholder_Pose is an exact copy of the
// pose of the nearest Detected_Frame *before* the gap (Requirement 5.3, glossary
// Placeholder_Pose); source: 'unfilled', unfilled: true.
//
// Leading Missing_Frames (before the first Detected_Frame) and trailing
// Missing_Frames (after the last Detected_Frame): each holds the nearest
// Detected_Frame's pose (the first Detected_Frame for leading frames, the last
// for trailing frames) and is counted as an Unfilled_Frame (Requirement 5.5).
//
// If a clip has no Detected_Frame at all, every frame is 'unfilled' with no
// pose to copy; fillGaps returns stats.unfilled === frames.length and the
// caller (Requirement 5.8) treats that as a clip-level error rather than
// constructing placeholder poses from nothing.
export function fillGaps(frames: (PoseFrame | null)[]): {
  filled: FilledFrame[];
  stats: { missing: number; filled: number; unfilled: number }; // missing === filled + unfilled (Requirement 5.6)
};
```

Smoothing runs on the detected (non-null) frames first, in their original order, then gap filling runs on the smoothed result — this way the interpolation used for short gaps is working from jitter-reduced endpoints, and the one-euro filter's speed-adaptive behavior is not confused by a held or interpolated frame pretending to be a real sample. `fillGaps` always returns one `FilledFrame` per sampled frame (Requirement 5.4), so `Clip.frames.length` always equals the number of sampled frames and no `Pose_Frame` is ever empty; the `source`/`unfilled` tag on each `FilledFrame` is what lets `referenceLength` (below) and the UI's per-frame unfilled marker (Requirement 5.7) distinguish detected poses from filled ones without a second pass over the raw extraction output.

### `src/extract/cutPointSearch.ts`

```ts
import type { Clip, TransitionSettings } from '../blend/types';
import { MIN_TRANSITION_LENGTH, MAX_TRANSITION_LENGTH } from '../blend/constants'; // Requirement 10.8, shared with Blender and UI

export const SEARCH_WINDOW_SECONDS = 2;  // Requirement 10.1 Search_Window
export const DEFAULT_TRANSITION_LENGTH = 30;

// Returns true iff transitionStart + transitionLength <= clipA.frames.length
// AND bStart + transitionLength <= clipB.frames.length (Fit_Constraint, glossary).
export function satisfiesFitConstraint(
  settings: TransitionSettings, clipA: Clip, clipB: Clip
): boolean;

// Pelvis-relative mean joint distance between frame a (clip A) and frame b (clip B).
export function poseDistance(a: PoseFrame, b: PoseFrame): number;

// Absolute difference of mean per-joint speed (pelvis-relative) at frame a vs frame b.
export function speedDistance(aPrev: PoseFrame, a: PoseFrame, bPrev: PoseFrame, b: PoseFrame): number;

// True iff Clip A frames a and a + length - 1, and Clip B frames b and
// b + length - 1, all have source !== 'unfilled' (Requirement 10.16, reads Clip.sources).
export function boundaryFramesFilled(settings: TransitionSettings, clipA: Clip, clipB: Clip): boolean;

// Searches candidate (a, b) pairs in the Search_Window (or the whole clip if a
// clip is shorter than SEARCH_WINDOW_SECONDS, Requirement 10.3) for the pair
// minimizing poseDistance + speedWeight * speedDistance, using the tiers below.
// Returns Transition_Start = a, B_Start = b and the chosen Transition_Length, or
// null when no valid transition exists (Requirement 10.17). Every non-null result
// satisfies the Fit_Constraint (Requirement 10.2) and has no unfilled boundary frame.
export function findCutPoint(clipA: Clip, clipB: Clip): TransitionSettings | null;
```

**Two-tier candidate rule, Fit_Constraint and unfilled boundary frames (Requirement 10.1, 10.2, 10.4, 10.8, 10.16, 10.17).** For a candidate `(a, b)`, the largest Transition_Length that keeps the Fit_Constraint satisfied is:

```
maxLengthFor(a, b) = min(MAX_TRANSITION_LENGTH, clipA.frames.length - a, clipB.frames.length - b)
```

A candidate is rejected for a given length `L` if any of Clip A frame `a`, Clip A frame `a + L - 1`, Clip B frame `b` or Clip B frame `b + L - 1` has `sources` equal to `'unfilled'`. Candidates are then ranked in tiers over the Search_Window:

1. **Tier 1.** Candidates with `maxLengthFor(a, b) >= DEFAULT_TRANSITION_LENGTH` and no unfilled boundary frame at `L = DEFAULT_TRANSITION_LENGTH`. If any exist, return the one with the minimum `score`, with `Transition_Length = DEFAULT_TRANSITION_LENGTH`.
2. **Tier 2**, used only when tier 1 is empty. Candidates for which some `L` with `MIN_TRANSITION_LENGTH <= L <= min(DEFAULT_TRANSITION_LENGTH, maxLengthFor(a, b))` has no unfilled boundary frame. For each such candidate the proposed length is the largest such `L`, and the boundary check uses that proposed `L`. Return the candidate with the minimum `score` and its proposed length. Because tier 1 is empty, this length is below the default (Requirement 10.4).
3. **No candidate.** If tiers 1 and 2 are both empty in the Search_Window, `findCutPoint` repeats the same two tiers over the whole of both clips (possible only if both clips have at least `MIN_TRANSITION_LENGTH` frames; a shorter clip is rejected earlier per Requirement 10.14, before `findCutPoint` is called). If that also finds nothing, it returns `null`. The Test_Page then shows "no valid transition found" and leaves the manual controls available (Requirement 10.17).

Candidates that cannot fit even `MIN_TRANSITION_LENGTH` inside both clips are never scored, so `findCutPoint` never proposes settings that would hold or repeat a frame of either clip.

### `src/extract/sampleClip.ts` (Requirement 16.4, 16.5, 16.11, 16.12, 16.20, 16.23)

Pure functions with no DOM, `fetch` or MediaPipe dependency, so Stage 2 can property-test them. It imports only types and `SKELETON_BONES`/`ROOT_JOINT` (to derive the 20 joint names) from `src/blend`.

**File format.** One JSON object per clip:

```json
{
  "schemaVersion": 1,
  "sampleRate": 30,
  "videoWidth": 1080,
  "videoHeight": 1920,
  "frames": [
    { "joints": { "pelvis": [0.00123, -0.0021, 0.0], "spine": [0, 0, 0], "...": [0, 0, 0] },
      "hipScreen": [0.51234, 0.55012] },
    null
  ]
}
```

`frames` has one entry per sampled frame: an object for a Detected_Frame, `null` for a Missing_Frame. `joints` has exactly the 20 Skeleton joints (`pelvis, spine, neck, head`, both shoulders/elbows/wrists, both hips/knees/ankles/heels/toes), each `[x, y, z]` in metres; `head` is the nose point. The file holds raw (unsmoothed, unfilled) frames, the same data `Pose_Extractor.extract` returns, so the page applies the same smoothing and gap handling (Requirement 5) to samples as to uploads (Requirement 16.7).

```ts
import type { JointName } from '../blend/skeleton';
import type { RawClip } from './poseExtractor';

export const SAMPLE_SCHEMA_VERSION = 1;
export const SAMPLE_DECIMALS = 5;                 // fixed precision of every number in the file
export const EXPORT_COMMAND_HINT = 'npm run export-samples -- <videoA> <videoB>';

export interface SampleFrame {
  joints: Record<JointName, [number, number, number]>;
  hipScreen: [number, number];
}

export interface SampleClipFile {
  schemaVersion: 1;
  sampleRate: number;       // must equal the Sample_Rate (30)
  videoWidth: number;       // positive integer, pixels
  videoHeight: number;      // positive integer, pixels
  frames: (SampleFrame | null)[];
}

export interface SampleMeta { videoWidth: number; videoHeight: number; sampleRate?: number; } // sampleRate defaults to 30

// Thrown by parseSampleClip. Every message starts with the file name and, for
// 'invalid-json' and 'invalid-structure', ends with the export command hint.
export class SampleClipError extends Error {
  constructor(
    message: string,
    public fileName: string,
    public kind: 'invalid-json' | 'invalid-structure' | 'unsupported-version',
  );
}

// Rounds a number to SAMPLE_DECIMALS decimals and turns -0 into 0 (JSON cannot keep -0).
export function roundSample(x: number): number;

// RawClip -> JSON text. Writes only the five SampleClipFile keys and, per frame, only
// the 20 joints and hipScreen: every other property of the input (extra joints, source
// names, timestamps) is dropped, so no metadata of the source video can reach the file
// (Requirement 16.5, 16.20). Every number goes through roundSample. Throws a plain
// Error if a coordinate is non-finite (the export page reports it as a failed clip).
export function serializeSampleClip(raw: RawClip, meta: SampleMeta): string;

// JSON text -> { raw, meta }, or throws SampleClipError naming `fileName`:
//  - text is not valid JSON                      -> kind 'invalid-json'
//  - top level is not an object, or `schemaVersion` is missing / not an integer
//                                                -> kind 'invalid-structure'
//  - schemaVersion is an integer but not 1       -> kind 'unsupported-version';
//    the message names the file, the found version and the supported version (16.12)
//  - sampleRate is not 30, videoWidth/videoHeight not positive integers, `frames` not
//    a non-empty array, or any frame not null / an object with all 20 joints as
//    arrays of exactly 3 finite numbers and a hipScreen of exactly 2 finite numbers
//                                                -> kind 'invalid-structure'; the
//    message names the file and the first offending path, e.g. frames[12].joints.leftKnee
// Unknown extra keys are ignored on read and never written. The version check runs
// before the structure check, so a future-version file reports the version, not a
// structure error. Numbers are used as read, with no re-rounding.
export function parseSampleClip(json: string, fileName: string): { raw: RawClip; meta: Required<SampleMeta> };
```

**Rounding and the round-trip guarantee.** `serializeSampleClip` rounds every coordinate and `hipScreen` value to 5 decimals (about 10 micrometres for world coordinates and 0.01 pixel on a 1000 pixel screen; far below the extractor's own noise, and the smoothing filter runs afterwards). The round-trip is therefore exact up to that precision, not bit-exact: `parseSampleClip(serializeSampleClip(raw, meta))` equals `raw` with `roundSample` applied to every number. `roundSample` is idempotent, and `JSON.stringify`/`JSON.parse` round-trip an already-rounded double exactly, so after the rounding the equality is exact. Property 26 compares against the rounded input.

**Why a file of raw frames, not Clips.** The file stays independent of the smoothing constants, which are meant to be hand-tuned (see "The smoothing filter" above). Re-exporting is only needed when the extractor or model changes.

### Sample dancers: page wiring (`index.html`, `src/main.ts`) (Requirement 16.1 to 16.12)

`index.html` gets a button `#sample-button` labelled "Try with sample dancers" placed next to the two file inputs, and `main.ts` binds it.

`main.ts` is refactored so that the upload flow and the sample flow share one step, the code that today follows `Pose_Extractor.extract` in `handleFile` (smoothing, gap filling, Missing/filled/unfilled status, the all-missing error, the too-short error, `setClip`, `refreshBlendingState`):

```ts
// Everything after raw frames exist. Synchronous, so it needs no staleness check inside;
// callers check `stale()` immediately before calling it.
// `source` names the origin in messages: the video file name, or 'a.json' / 'b.json'.
function processRawClip(
  slot: ClipSlot, raw: RawClip, size: { width: number; height: number }, source: string,
): void;
```

`processRawClip` sets `videoSizes.a` or `videoSizes.b` from `size` (so the Drawing_Areas get the right aspect ratio, Requirement 7.10 and 16.6), then runs `fillGaps(smoothClip(raw.frames))`, prints the status line (Requirement 5.6, 16.8), reports the all-missing and too-short errors, sets the clip and calls `refreshBlendingState()`. The upload flow calls it with the decoded `video.videoWidth/videoHeight` and `file.name`; its behaviour does not change (Requirement 16.9). A shared `beginSlot(slot)` helper holds the discard step that `handleFile` does today (bump `generation`, clear clip, error, status, and call `onClipsCleared`) and returns the `stale` function; both flows call it first, so selecting a file after a sample load discards the sample clip (Requirement 16.10) and pressing the button after an upload discards the upload.

The sample flow, `loadSamples()`:

1. `beginSlot('A')` and `beginSlot('B')`.
2. `fetch('/samples/a.json')` and `fetch('/samples/b.json')`, plain same-origin GETs with no body and no custom headers (Requirement 16.2, 16.3). Each file is handled independently, so a problem with one is reported against its own slot.
3. For each file: if the response is not `ok` or the request throws, set the slot error to `Sample file "a.json" is missing (or could not be read). Run the export command: npm run export-samples -- <videoA> <videoB>`. Otherwise read the text and call `parseSampleClip(text, 'a.json')`; on `SampleClipError` show its message in that slot's error line (it already names the file, and the version when relevant, and the export command). Vite's dev server answers an unknown path with `index.html` and status 200, so a missing sample usually reaches `parseSampleClip` as non-JSON text and is reported as `invalid-json` naming the file, with the same export hint. Both routes lead to the message required by Requirement 16.11.
4. On success: if `stale()` is false, call `processRawClip(slot, raw, { width: meta.videoWidth, height: meta.videoHeight }, 'a.json')`.

Blending stays disabled while either slot has an error, because `refreshBlendingState` enables it only when both clips are set (Requirement 16.11, 16.12). The sample flow does not call `checkModel` or create a `PoseLandmarker`: no extraction runs, so the model file is not needed. Other pipeline steps (Cut_Point_Search, controls, playback) run unchanged from `refreshBlendingState` (Requirement 16.7).

### Sample export command (`scripts/exportSamples.mjs`, `export.html`, `src/export.ts`) (Requirement 16.13 to 16.22)

`npm run export-samples -- <videoA> <videoB>` runs `node scripts/exportSamples.mjs`. The work happens in a real browser because the Pose_Extractor needs `HTMLVideoElement` decoding and the MediaPipe WASM runtime; the script only drives it.

```mermaid
sequenceDiagram
    participant S as exportSamples.mjs
    participant V as Vite dev server (127.0.0.1, free port)
    participant B as Headless Chrome/Edge
    participant P as export.html + src/export.ts
    S->>S: check args, video paths, find browser
    S->>V: createServer (host 127.0.0.1, strictPort)
    S->>B: puppeteer-core launch (executablePath, headless)
    B->>V: GET /export.html, /src/export.ts, /mediapipe/*
    S->>P: uploadFile(#file-a, videoA)
    P->>P: load video, extract, serializeSampleClip, store result
    S->>P: uploadFile(#file-b, videoB)
    P->>P: same for B
    S->>P: waitForFunction(window.__export.a and .b)
    P-->>S: { json, frames, missing } or { error } per clip
    S->>S: write public/samples/a.json and b.json (only if both succeeded)
    S->>B: close
    S->>V: close
```

**Script steps, in order.**

1. **Arguments.** Fewer than two positional paths: print `Usage: npm run export-samples -- <videoA> <videoB>` and exit 1 (Requirement 16.19). Each path is resolved to an absolute path and checked with `fs.access`; a missing one prints `Video file not found: <path>` and exits 1 (16.16). This happens before the server or browser starts.
2. **Browser lookup.** Order: `process.env.CHROME_PATH` (if set, it must exist, otherwise exit 1 naming the variable and the path), then the first existing path from a fixed list: Windows `%ProgramFiles%`, `%ProgramFiles(x86)%` and `%LOCALAPPDATA%` under `Google\Chrome\Application\chrome.exe` and `Microsoft\Edge\Application\msedge.exe`; macOS `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` and `/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`; Linux `google-chrome`, `google-chrome-stable`, `chromium`, `chromium-browser`, `microsoft-edge` found in `/usr/bin`, `/usr/local/bin` and `/snap/bin`. None found: print `No Chrome or Edge found. Install one, or set CHROME_PATH to its executable.` and exit 1 (16.17). Plain Chromium is accepted if found but may lack the H.264 decoder; an H.264 `.mp4` then fails to decode and the script reports that clip as undecodable.
3. **Model check.** The script checks that `public/mediapipe/model/pose_landmarker.task` exists, and otherwise exits 1 with `Pose_Landmarker model missing: run npm run fetch-model first.` The export page repeats the check through `checkModel()` as a second line of defence.
4. **Server.** The script finds a free port by listening on port 0 of `127.0.0.1` with `net.createServer`, closing it, and passing that port to Vite's `createServer({ server: { host: '127.0.0.1', port, strictPort: true }, clearScreen: false, logLevel: 'warn' })`, followed by `server.listen()`. The server listens on the loopback interface only, serves the project's own files (the page, the model and the WASM from `public/mediapipe/`), and exposes no route for the videos.
5. **Browser.** `puppeteer.launch({ executablePath, headless: true, args: [...] })` from `puppeteer-core`. `--no-sandbox` is not used. The extractor creates `PoseLandmarker` without a GPU delegate, so MediaPipe runs on the CPU WASM path and no GPU flags are needed. Flags added: `--autoplay-policy=no-user-gesture-required` (so the muted decode never waits for a gesture) and `--mute-audio`. If a platform proves to need `--use-gl=angle --use-angle=swiftshader` or `--enable-unsafe-swiftshader`, they are added to this one array. No network flags are needed because the page requests only `127.0.0.1`.
6. **Feeding the videos.** The script opens `http://127.0.0.1:<port>/export.html` and calls `ElementHandle.uploadFile(absolutePath)` on `#file-a`, then waits for clip A's result, then does the same for `#file-b`. A file input is used instead of serving the videos from a registered route: the page reads the `File` through a local object URL exactly as the normal upload flow does (Requirement 2.3), the server stays free of any route that exposes a local file, and no `Range`-request handling is needed for seeking.
7. **Waiting.** `page.waitForFunction(() => window.__export?.[slot])` per clip with `timeout: 0` (extraction time scales with clip length, so there is no fixed bound), logging the page's progress line (`processed / total`) to the console about once a second via `page.exposeFunction('reportProgress', ...)`.
8. **Result.** Each result is `{ ok: true, json, frames, missing }` or `{ ok: false, error }`. The script prints `Clip A: <frames> frames, <missing> Missing_Frames` per clip (Requirement 16.15). If either clip failed, it prints that error, writes nothing and exits 1. Otherwise it writes `public/samples/a.json` and `public/samples/b.json` (creating `public/samples/` if absent) through temporary files renamed into place, so a crash never leaves a half-written file, and exits 0.
9. **Cleanup.** A `finally` block closes the browser and the Vite server on every path, including errors and Ctrl+C.

**Export page.** `export.html` has two file inputs (`#file-a`, `#file-b`) and a `<pre id="progress">`, and loads `src/export.ts`. It is served only by the dev server and is not part of the production page or `npm start` navigation. `src/export.ts` reuses the existing modules:

```ts
// window.__export = { a?: ExportResult, b?: ExportResult }
type ExportResult =
  | { ok: true; json: string; frames: number; missing: number }
  | { ok: false; error: string };
```

On a `change` event it queues work on one promise chain (one `PoseLandmarker` at a time): `checkModel()`, `loadVideo(objectUrl)` (moved out of `main.ts` into a small shared module, `src/extract/loadVideo.ts`, so the page and export use the same code), `createPoseLandmarker()`, `new Pose_Extractor(landmarker).extract(video, onProgress)`, then counts `null` frames. The extractor seeks to each sample time and waits for `seeked` before calling MediaPipe, because video mode needs the frame decoded; the export page therefore behaves like the normal extractor, with no playback. If every frame is `null`, the result is `{ ok: false, error: 'Clip A: no pose was detected in any frame (...)' }` and no JSON is produced (Requirement 16.18). Otherwise it calls `serializeSampleClip(raw, { videoWidth: video.videoWidth, videoHeight: video.videoHeight })` and stores `{ ok: true, json, frames, missing }`. The error text names the clip and the cause (decode failure, missing model, landmarker failure, no pose); it never includes the file path or name of the video, which keeps the metadata out of anything the script prints into files (Requirement 16.20).

**Privacy of the samples (Requirement 16.5, 16.20, 16.21, 16.22).** A sample frame holds the 20 Skeleton joints (the head is the nose point) as three numbers each and the hip screen position as two. The serializer is an allow-list: it reads exactly those fields from each `PoseFrame`, so face landmarks other than the nose, the other MediaPipe landmarks, pixels, timestamps, file names and paths never reach the output. The export page and the script write nothing but `public/samples/a.json` and `public/samples/b.json` (the export page itself writes nothing; it only hands strings to the script). The two files are meant to be committed; `clips/` stays in `.gitignore`, and the command accepts paths into it (Requirement 16.22). Neither file's contents can identify the source video beyond the dancer's motion itself.

### `src/ui/transitionSettings.ts`

```ts
// Returns one warning per boundary frame (Clip A frame a, a + L - 1; Clip B frame b,
// b + L - 1, for the current settings) whose source is 'unfilled'; empty when none
// (Requirement 10.18). Warnings name the clip and frame index. It does not restrict
// or alter the settings: manual settings are only clamped per Requirement 10.9-10.13.
export function unfilledBoundaryWarnings(
  settings: TransitionSettings, clipA: Clip, clipB: Clip
): string[];
```

The clamping helper for Requirement 10.9–10.13 (Property 21) also lives in this module.

### `src/blend/types.ts` and `src/blend/constants.ts`

`src/blend` must not import from `src/extract`, so the shared types and constants live in `src/blend`:

```ts
// src/blend/types.ts
export type FrameSource = 'detected' | 'interpolated' | 'unfilled';

export interface PoseFrame { joints: Record<JointName, Vec3>; hipScreen: Vec2; }

export interface Clip {
  frames: PoseFrame[];
  sources: FrameSource[]; // parallel to frames (same length): how each frame was obtained
}

export interface TransitionSettings {
  transitionStart: number; // Transition_Start, in output-frame units (= clip A frame index here)
  transitionLength: number;
  bStart: number;
}

// src/blend/constants.ts
export const MIN_TRANSITION_LENGTH = 3;  // Requirement 10.8
export const MAX_TRANSITION_LENGTH = 90; // Requirement 10.8
```

`Blender`, `cutPointSearch.ts` and the UI all import `MIN_TRANSITION_LENGTH` and `MAX_TRANSITION_LENGTH` from `constants.ts`, and `TransitionSettings` is the single settings type (there is no separate `BlendOptions`). `Clip.sources` is built from `FilledFrame.source` after gap filling; `Blender.referenceLength` and the B-view median in `computeDrawingScale` read it to use only `'detected'` frames.

### `src/blend/rootTrajectory.ts`

```ts
// Root_Trajectory: hip position R(i) (world and screen) across the Output_Timeline,
// built from per-frame hip velocity and re-centred onto Clip B, rather than copied
// from clip A (Requirement 9.6-9.10).
export function buildRootTrajectory(
  clipA: Clip, clipB: Clip, settings: TransitionSettings
): { world: Vec3[]; screen: Vec2[] };
```

Algorithm, applied identically to the world-space and screen-space hip position, each space with its own `Recentring_Offset` (Requirement 9.10). Let `w(i) = weightAt(i)`, which is `easeInOut((i - Transition_Start) / Transition_Length)` inside the window, 0 before and 1 after.

1. **Integrate P(i).** The `Integrated_Hip_Position` `P(i)` is `hipA(i)` for `i < Transition_Start`. For `i >= Transition_Start`, `P(i) = P(i-1) + v(i)`, where `v(i) = lerp(velocityA(i), velocityB(mapped(i)), w(i))` inside the `Transition_Window` and `v(i) = velocityB(mapped(i))` after it (Requirement 9.8, 9.9). `velocityA(i) = hipA(i) - hipA(i-1)` (zero at `i=0`), `velocityB` likewise for Clip B, and `mapped(i)` is the frame-mapping function below.
2. **Compute the Recentring_Offset.** `D = P(k) - hipB(mapped(k))` with `k = Transition_Start + Transition_Length`, the first output frame after the window. After the window the velocities are Clip B's, so `P(i) - hipB(mapped(i))` is the same for every `i >= k`, and `D` is that constant (Requirement 9.10, glossary Recentring_Offset). If `k` is beyond the last output frame, there is no frame after the window and `D` is not needed.
3. **Re-centre.** `R(i) = P(i)` for `i < Transition_Start` (Requirement 9.7); `R(i) = P(i) - D * w(i)` for `i` inside the window (Requirement 9.8); `R(i) = hipB(mapped(i))` for `i >= k` (Requirement 9.9, 9.14). The last is exactly `P(i) - D * 1`, so one expression `R(i) = P(i) - D * w(i)` covers all three ranges.

The position is built from velocities and not copied from Clip A alone (Requirement 9.6).

**Continuity.** `R(i) - R(i-1) = v(i) - D * (w(i) - w(i-1))` for `i >= Transition_Start`. Outside the window `w` is constant at 0 or 1 (apart from the first frame of the window, where `w` rises from 0), so the second term is 0 there and the displacement is that of an input clip. Inside the window the first term is a convex combination of the two input per-frame displacements, so its length is at most the larger of the two, and the second term has length at most `|D| * Max_Weight_Step`, where `Max_Weight_Step` is the largest increase of `w` between consecutive frames. For smoothstep, whose steepest slope is 1.5 times the average slope, `Max_Weight_Step <= 1.5 / Transition_Length`. So every per-frame hip displacement is at most `max(|velocityA|, |velocityB|) + |D| * 1.5 / Transition_Length`, which is the `Root_Smoothness_Bound` (Requirement 9.11, 14.4). The hips neither jump nor freeze at either window edge, and keep moving through the window. At the last window frame `w` reaches 1 with `w` increasing by at most `Max_Weight_Step`, so there is no jump into the post-window frames either.

**Identity.** When Clip A and Clip B are the same clip with matching cut points, `velocityA(i) = velocityB(mapped(i))` for all `i`, so `P(i) = hipA(i)` and `D = 0`. Then `R(i) = hipA(i)` and the identity property holds (Requirement 9.12, Property 16).

### `src/ui/projection.ts`

```ts
export interface DrawingArea { widthPx: number; heightPx: number; } // aspect ratio of the view's source video (Requirement 7.10)

// Bone lengths keyed by `${parent}>${child}`, e.g. 'pelvis>spine'.
export type BoneLengths = Record<string, number>;
export function boneKey(bone: Bone): string; // `${bone.parent}>${bone.child}`

// Median Bone_Length per Bone over the clip's 'detected' frames (uses Clip.sources).
// Computed the same way as the Blender's Reference_Length.
export function medianBoneLengths(clip: Clip): BoneLengths;

// The single pixels-per-metre scale for one view, computed once (not per-frame),
// applied identically to both axes (Requirement 7.12, 7.13). The caller passes the
// Reference_Lengths of Clip A for the A view and the blend view, and
// medianBoneLengths(clipB) for the B view.
export function computeDrawingScale(
  boneLengths: BoneLengths, area: DrawingArea
): number;

// Projects one joint to canvas pixels: the Hip_Screen_Position (normalised,
// from the matching Blend_Frame/Pose_Frame) times the DrawingArea gives the
// pixel origin; the joint's world-landmark offset from the pelvis, scaled by
// Drawing_Scale, is added to that origin (Requirement 7.11). The vertical
// world axis maps to the vertical canvas axis with the same downward-positive
// orientation as the Pose_Landmarker output, so no sign flip is applied
// (Requirement 7.14).
export function projectJoint(
  joint: Vec3, pelvis: Vec3, hipScreen: Vec2, scale: number, area: DrawingArea
): Vec2;

// Follow_Camera (Requirement 7.16-7.18). Returns the pixel position at which the
// pelvis is drawn, i.e. the `hipScreen * area` origin that projectJoint uses.
//   followCamera on  (default): { x: area.widthPx / 2, y: area.heightPx * 0.5 }  (7.17)
//   followCamera off:           { x: hipScreen.x * area.widthPx, y: hipScreen.y * area.heightPx }  (7.7, 7.11, 7.18)
export function figureAnchor(hipScreen: Vec2, area: DrawingArea, followCamera: boolean): Vec2;

// Keep_Inside_Margin: 2 percent of the Drawing_Area width and height (Requirement 7.20).
export const KEEP_INSIDE_MARGIN_FRACTION = 0.02;

// View-layer keep-inside (Requirement 7.20), already in projection.ts as `keepInside`.
// If the figure's bounding box is larger than the area minus the margins, shrinks all
// points about `anchor` just enough to fit; then translates all points by the smallest
// shift that puts every joint at least the margin from each edge. Points already inside
// are returned unchanged. Margins are per axis: marginX = 0.02 * area.widthPx,
// marginY = 0.02 * area.heightPx. This replaces the current fixed 4 px
// `KEEP_INSIDE_MARGIN_PX` default.
export function keepInside<K extends string>(
  points: Record<K, Vec2>, anchor: Vec2, area: DrawingArea
): Record<K, Vec2>;
```

With Follow_Camera on, the caller passes `projectJoint` the hip position `(0.5, 0.5)` so that the same function yields the centred anchor. The Follow_Camera option changes only where the figure is anchored, not its scale or its pose. `keepInside` runs after projection in both modes, so a figure whose hip is near an edge (Follow_Camera off) or whose limbs extend past the area (either mode) is shifted, and if needed shrunk, until every joint is inside the Keep_Inside_Margin. It is a display-only step: it never changes a `Blend_Frame`, so the blend math and Properties 22 and 23 (which test `projectJoint` before keep-inside) are unaffected.

`computeDrawingScale` finds the scale at which the Skeleton height from an ankle to the head — the `boneLengths` summed along the pelvis→spine→neck→head chain plus the longer of the two leg chains (hip→knee→ankle) — fills 60% of `area.heightPx` (Requirement 7.13):

```
skeletonHeight = refLen(pelvis,spine) + refLen(spine,neck) + refLen(neck,head)
               + max(refLen(leftHip,leftKnee) + refLen(leftKnee,leftAnkle),
                     refLen(rightHip,rightKnee) + refLen(rightKnee,rightAnkle))
scale = (0.6 * area.heightPx) / skeletonHeight
```

This scale is computed once per view (A, B, or blend) and reused for every frame of that view, so a stick figure's proportions stay fixed as it moves (Requirement 7.13) and both axes share the same scale so proportions do not distort with the Drawing_Area's aspect ratio (Requirement 7.12). The A view and the blend view use the Reference_Lengths (Clip A medians over detected frames); the B view uses the median Bone_Length of each Bone over Clip B's detected frames (Requirement 7.13). The blend view's Drawing_Area takes video A's aspect ratio (Requirement 7.10).

### `src/ui/playback.ts` (per-view frame mapping)

For output frame index `i` on the Output_Timeline (Requirement 7.15), the three views show:

- **A view**: Clip A frame `i`, holding the last frame of Clip A once `i` is beyond it.
- **B view**: Clip B frame `B_Start + (i - Transition_Start)`, holding the first frame of Clip B while that index is below 0 and the last frame of Clip B once it is beyond the end.
- **Blend view**: `Blend_Frame` `i`.

```ts
export function viewFrameIndexA(i: number, clipA: Clip): number;  // min(i, clipA.frames.length - 1)
export function viewFrameIndexB(i: number, clipB: Clip, s: TransitionSettings): number; // clamp(bStart + i - transitionStart, 0, len - 1)
```

The hold applies only to the display of a view. It never changes the Blender's mapping inside the Transition_Window, which the Fit_Constraint keeps inside both clips (Requirement 7.9).

**Follow_Camera wiring (`src/ui/canvasView.ts` and the page).** The page has a Follow_Camera checkbox, checked on load (Requirement 7.16). Its state is one boolean held by the page and passed to the draw function of all three views. When the user changes it, the page redraws the A view, the B view and the blend view at the current playback position (Requirement 7.19); it does not touch playback state or the Blender. Each draw computes `anchor = figureAnchor(hipScreen, area, followCamera)`, projects the pose around that anchor, then applies `keepInside` (Requirement 7.20) in both modes.

### `src/blend/blender.ts`

```ts
import type { Clip, PoseFrame, TransitionSettings } from './types';
import { MIN_TRANSITION_LENGTH, MAX_TRANSITION_LENGTH } from './constants';

export class BlendError extends Error {
  constructor(message: string, public clip: 'A' | 'B', public frameIndex: number);
}

// Thrown by the Blender constructor when TransitionSettings violate the Fit_Constraint
// (Requirement 9.4). `condition` names which half failed, e.g.
// "transitionStart + transitionLength > clipA.frames.length".
export class FitConstraintError extends Error {
  constructor(message: string, public condition: string);
}

// Thrown by the Blender constructor when transitionLength is below
// MIN_TRANSITION_LENGTH or above MAX_TRANSITION_LENGTH (Requirement 9.13).
// `bound` names the violated bound, e.g. "transitionLength < MIN_TRANSITION_LENGTH (3)".
export class TransitionLengthError extends Error {
  constructor(message: string, public bound: string);
}

export class Blender {
  // Validates finiteness eagerly across every frame of both clips (Requirement 8.13)
  // and validates the Fit_Constraint eagerly (Requirement 9.4): throws
  // FitConstraintError before computing anything if
  // transitionStart + transitionLength > clipA.frames.length, or
  // bStart + transitionLength > clipB.frames.length. There is no fallback that
  // holds or repeats a Clip A or Clip B frame inside the Transition_Window —
  // a settings object that cannot be satisfied exactly is rejected, not patched.
  // It also throws `TransitionLengthError` (naming the violated bound) if
  // transitionLength < MIN_TRANSITION_LENGTH or > MAX_TRANSITION_LENGTH
  // (Requirement 9.13).
  constructor(clipA: Clip, clipB: Clip, settings: TransitionSettings);

  // Median over clip A's Detected_Frames only (Requirement 8.2): reads clipA.sources
  // and ignores 'interpolated' and 'unfilled' frames. Real clips have per-frame
  // varying lengths; every Blend_Frame uses this median, not the frame's own length.
  referenceLength(bone: Bone): number;

  // Requirement 9.1-9.2: output index i -> clip A frame i (i < transitionStart),
  // or clip B frame bStart + (i - transitionStart) (i >= transitionStart).
  // Every i in [0, blendClip().length) maps to an in-range frame of the source
  // clip because the constructor already guaranteed the Fit_Constraint, so this
  // never needs to clamp or hold a frame.
  mappedBFrame(i: number): number;

  weightAt(i: number): number; // easeInOut(linear progress through Transition_Window); 0 before, 1 after (Requirement 8.11)

  // Walks SKELETON_BONES root-first (pelvis outward); for each bone, calls
  // chooseRotationAxis(dirA, dirB, axisStateFor(i, bone)) to get the axis, then
  // rotateDirection(dirA, dirB, weight, axis), and rescales the result to
  // referenceLength(bone); root position comes from rootTrajectory
  // (Requirement 8.1, 8.3). See "Rotation axis selection" below for how
  // axisStateFor(i, bone) stays well-defined for any i, in any order.
  blendFrame(i: number): PoseFrame;

  blendClip(): PoseFrame[]; // length = transitionStart + (clipB.frames.length - bStart), Requirement 9.5
}
```

### `src/blend/easing.ts`

```ts
// Smoothstep: easeInOut(t) = 3t^2 - 2t^3 for t in [0,1]. easeInOut(0) = 0,
// easeInOut(1) = 1, non-decreasing, maximum slope 1.5 (at t = 0.5) (Requirement 8.12).
// The 1.5 maximum slope is the basis of C = 3 in the Smoothness_Bound.
export function easeInOut(t: number): number;
```

### `src/blend/geometry.ts`

```ts
export interface Vec3 { x: number; y: number; z: number; }
export function sub(a: Vec3, b: Vec3): Vec3;
export function add(a: Vec3, b: Vec3): Vec3;
export function scale(v: Vec3, s: number): Vec3;
export function length(v: Vec3): number;
export function normalize(v: Vec3): Vec3;
export function dot(a: Vec3, b: Vec3): number;
export function cross(a: Vec3, b: Vec3): Vec3;

export function boneLength(frame: PoseFrame, bone: Bone): number;
export function boneDirection(frame: PoseFrame, bone: Bone): Vec3;

// Rotates unit vector `a` (Clip A direction) toward unit vector `b` (Clip B
// direction) by weight `t` in [0,1] about `axis`, which the caller supplies
// (see "Rotation axis selection" below; the axis is per-Bone, per-frame state,
// not recomputed from a and b alone inside this function). Order of cases:
//   1. angle(a, b) < 1e-6 rad: return normalize(b) regardless of `axis` or `t` (Req 8.9).
//   2. t === 0: return normalize(a) exactly (early return, Req 8.14).
//   3. t === 1: return normalize(b) exactly (early return, Req 8.14).
//   4. Regular bone: rotate a about `axis` by angle(a, b) * t. Analytically this ends
//      on b at t = 1; the early return guarantees it without floating error.
//   5. Opposite or Near_Opposite bone (Req 8.15): see "Opposite and Near_Opposite
//      rotation" below.
export function rotateDirection(a: Vec3, b: Vec3, t: number, axis: Vec3): Vec3;

// Chooses the Rotation_Axis for one Bone at one output frame, given the Clip A
// and Clip B directions for that frame and the axis used for the same Bone at
// the previous output frame (or null at the start of the Transition_Window).
// Implements Requirement 8.4-8.7; see "Rotation axis selection" below.
export function chooseRotationAxis(a: Vec3, b: Vec3, previousAxis: Vec3 | null): Vec3;
```

### Rotation axis selection

`chooseRotationAxis(a, b, previousAxis)` (Requirement 8.4–8.7):

1. Let `angle` be the angle between `a` and `b`, and `crossLen` be the length of `cross(a, b)`. The cases are mutually exclusive: **near-identical** (`angle < 1e-6`) is handled in `rotateDirection`, which returns `normalize(b)` and never uses an axis (Requirement 8.9); for `angle >= 1e-6`, exactly one of the regular case (step 2) and the opposite case (step 3) applies.
2. **Regular case** (`angle > 1e-6` rad, `angle < pi - 0.01` i.e. not Near_Opposite, and `crossLen > 1e-6`): axis = `normalize(cross(a, b))`, negated if `previousAxis` exists and `dot(axis, previousAxis) < 0` (Requirement 8.4). This sign match is what keeps consecutive output frames' axes at a positive dot product (Requirement 8.7) as the bone's directions sweep smoothly away from parallel.
3. **Opposite / Near_Opposite case** (`angle >= 1e-6` and either `crossLen <= 1e-6`, which includes exact opposite, or `angle >= pi - 0.01`, i.e. Near_Opposite): axis = `previousAxis` made perpendicular to `a` and renormalized, i.e. `normalize(previousAxis - a * dot(previousAxis, a))` (Requirement 8.5). This never averages `a` and `b` (Requirement 8.8); it only reuses and re-orthogonalizes the axis the Bone already had.
4. **No previous axis** (first frame of the `Transition_Window` for this Bone, or the Bone is opposite/Near_Opposite with no history to reuse): axis = `normalize(cross(a, e))`, where `e` is the coordinate axis `(1,0,0)`, `(0,1,0)` or `(0,0,1)` along which `a` has the smallest absolute component (Requirement 8.6). This is a pure function of `a` alone, so it is reproducible without any frame history.

**Opposite and Near_Opposite rotation (Requirement 8.15).** For these bones the reused `axis` is perpendicular to `a`, so rotating `a` about it by `pi` gives exactly `-a`, which differs from `b` by a residual angle of at most about 0.01 rad. `rotateDirection` handles this with two rotations, never an average:

1. The sweep: `e = rotate(a, axis, pi * t)`. The sweep angle is `pi` for both exactly opposite and Near_Opposite bones.
2. The residual correction: let `r = normalize(cross(-a, b))` and `residual = angle(-a, b)`. Return `rotate(e, r, residual * t)`. If `cross(-a, b)` has length at most 1e-6 (exactly opposite), the residual is zero and the correction is skipped.

At `t = 0` the result is `a`, and at `t = 1` it is `b`; the early returns in cases 2 and 3 make both exact. The Rotation_Axis used for the consistency rules (Requirement 8.4 to 8.7) is `axis` as chosen by `chooseRotationAxis`, and this correction does not change it. Because the residual correction is zero for exactly opposite bones, the midpoint direction is perpendicular to the axis only for them (Property 18); for Near_Opposite bones the correction tilts it by up to `residual / 2`.

**Per-Bone axis state and why scrubbing matches playing.** The axis is state that depends on the whole prefix of frames from `Transition_Start` up to frame `i`, not on frame `i` alone — so `blendFrame(i)` cannot simply recompute the axis from frame `i`'s directions in isolation when the Bone is opposite or Near_Opposite. Two designs would make this well-defined for out-of-order access (e.g. a scrub that jumps from frame 40 straight to frame 5): either (a) **recompute by replaying** — to serve `blendFrame(i)`, deterministically rebuild the axis state by iterating `chooseRotationAxis` for every output frame from `Transition_Start` through `i` in order, discarding the intermediate poses; or (b) **memoize a forward-only axis table** — maintain an array `axisState[bone][frameOffset]` inside the `Blender` instance, lazily extending it forward from the last computed offset whenever a higher `i` is requested, and reusing cached entries for any `i` at or below the last computed offset.

This design uses **(b)**, because the `Blender` already holds `clipA`/`clipB` for the whole lifetime of one blend (one `Blender` instance per `Transition_Settings`), so the table is cheap to keep and avoids `O(i)` recomputation on every scrub step. The table is indexed by output-frame offset into the `Transition_Window` (0 at `Transition_Start`), is append-only, and is never invalidated except by constructing a new `Blender` (which happens whenever `Transition_Settings` change, per Requirement 10.7). Because step 4 above is a pure function of `a` at `Transition_Start` with no dependency on any other frame, and steps 2–3 are a pure function of `(a, b, axisState[bone][frameOffset - 1])`, requesting frames out of order (ascending-then-jump-back, or any scrub pattern) always reads either an already-cached entry or triggers filling the table forward in order from the last cached offset — the sequence of axis values computed is identical regardless of the order frames are *requested* in, because the table is always filled in increasing offset order internally. This is what makes scrubbing give the same `Blend_Frame` as playing frame-by-frame in order (both ultimately force the same forward fill of `axisState`).

## Data Models

```ts
// Pose_Frame (Requirement 6, extended skeleton)
interface PoseFrame {
  joints: Record<JointName, Vec3>; // world landmarks, metres, pelvis-relative per MediaPipe convention
  hipScreen: Vec2;                 // Hip_Screen_Position, from image landmarks
}

type FrameSource = 'detected' | 'interpolated' | 'unfilled';

interface Clip {
  frames: PoseFrame[]; // Requirement 11.3: 2 to 120 frames in generated test data;
                        // real extracted clips can be longer (Requirement 3.3 has no clip-length cap)
  sources: FrameSource[]; // parallel to frames; Blender.referenceLength reads it to use
                          // only 'detected' frames (Requirement 8.2)
}

// Defined in src/blend/types.ts (not in cutPointSearch.ts), with PoseFrame and Clip.
interface TransitionSettings {
  transitionStart: number;
  transitionLength: number;
  bStart: number;
}

interface ExtractionReport {
  totalFrames: number;
  missing: number;
  filled: number;
  unfilled: number;
}

interface DrawingArea { widthPx: number; heightPx: number; }
```

### `test/poseGenerator.ts` (test-only, Stage 2)

```ts
import fc from 'fast-check';

export function arbUnitVector(): fc.Arbitrary<Vec3>; // full sphere, incl. parallel/antiparallel pairs (Req 11.4)
export function arbBoneLength(): fc.Arbitrary<number>; // [0.05, 0.6] metres (Req 11.2)
// 2-120 frames (Req 11.1, 11.3, 11.6); one fixed Bone_Length per Bone across all frames (Req 11.9)
export function arbClip(options?: { maxFrameDisplacement?: number }): fc.Arbitrary<Clip>;
export function arbClipPair(options?: {
  opposeBone?: Bone;
  nearParallelBone?: Bone;
  zeroLengthBone?: Bone;
  maxFrameDisplacement?: number;
}): fc.Arbitrary<[Clip, Clip]>; // different bone lengths (Req 11.5); Clip A and Clip B each at least MAX_TRANSITION_LENGTH+1 frames (Req 11.3)
export function arbTransitionSettings(clipA: Clip, clipB: Clip): fc.Arbitrary<TransitionSettings>; // always satisfies the Fit_Constraint
export function arbClipWithUnfilledFrames(): fc.Arbitrary<Clip>; // Req 11.8
```

All arbitraries are seeded through fast-check's own seeding (Requirement 11.7).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT applies to `src/blend/`, `src/extract/`'s pure functions (smoothing, gap-filling, cut-point search, skeleton derivation, sample-file serialization and parsing, blending, root trajectory), and `src/ui/projection.ts` — all are pure given their inputs. It does not apply to Stage 1's UI wiring, canvas drawing, playback controls, MediaPipe wiring, the sample button flow, the export command, or toolchain/config requirements (Requirements 1, 2, 3.1/3.3/3.4, 4.1/4.3/4.6/4.7, 6.6 as a single constant check, 7.1–7.9, 10.5/10.6/10.14/10.15, 15, 16.1–16.3, 16.6–16.10, 16.13–16.19, 16.21, 16.22), which are covered by example-based or structural checks or are out of scope for automated testing, per the Testing Strategy below.

**Property reflection notes**: Several prework items collapse into one property each: the frame-mapping branches (9.1/9.2) into Property 13; the root-trajectory branches (9.7–9.9, parameterized over world and screen) into Property 15; the before/after boundary direction checks (13.3/13.4) into Property 14; the axis sign-continuity and opposite/Near_Opposite consistency checks (8.4/8.5/14.5/14.6) into Property 6; the two non-finite-input requirements (8.13/14.10, worded identically) into Property 19; the skeleton-completeness checks (6.4/6.5) into Property 2; the Fit_Constraint-violation checks (9.4/13.7) and the transition-length-bound check (9.13) into Property 13; the weight-0 and weight-1 direction checks (8.14, 8.15, 13.8) into Property 24, and the after-window hip-equals-Clip-B check (9.9, 9.14) into Property 25, each added last so earlier numbers do not shift; the sample-file round-trip (16.23), allowed-fields (16.4, 16.5, 16.20), structure-error (16.11) and version-error (16.12) checks into the single Property 26, since they all exercise the one serialize/parse pair; and all "run with N iterations / report seed and counterexample" configuration clauses (12.2/12.4/12.8/12.9/13.2/13.5/13.6/14.2/14.8) are satisfied by test configuration, not separate properties.

### Property 1: Derived joints are exact midpoints

For all landmark sets, `derivePelvis` returns the exact midpoint of the left-hip and right-hip landmarks, `deriveNeck` returns the exact midpoint of the left-shoulder and right-shoulder landmarks, `deriveSpine` returns the exact midpoint of the derived pelvis and derived neck, and `hipScreenPosition` returns the exact midpoint of the left-hip and right-hip image landmarks.

**Validates: Requirements 6.1, 6.2, 6.3, 6.7**

### Property 2: Built pose frames are structurally complete and world-sourced

For all world/image landmark pairs, `buildPoseFrame` returns a `PoseFrame` containing a finite 3D position for every joint named in `SKELETON_BONES`/`ROOT_JOINT` (including heels, toes, head, shoulders, elbows, wrists, hips, knees, ankles), every joint position is unchanged when the image landmarks vary while the world landmarks are held fixed, and `hipScreen` is unchanged when the world landmarks vary while the image landmarks are held fixed.

**Validates: Requirements 6.4, 6.5, 6.8, 4.5**

### Property 3: Smoothing reduces jitter without losing the underlying signal

For all base signals and all added independent per-frame noise, the mean absolute frame-to-frame delta of the one-euro-filtered signal is no greater than that of the noisy input, and the filtered signal's mean absolute difference from the noise-free base signal is no greater than the noisy input's mean absolute difference from that base signal.

**Validates: Requirements 5.1**

### Property 4: Gap filling matches the stated rule for every gap length and position

For all clips containing one run of consecutive missing frames between two detected frames, if the run length is at most 5, every frame in the run is linearly interpolated between the two detected neighbors; if the run length exceeds 5, every frame in the run is an Unfilled_Frame whose Placeholder_Pose exactly equals the pose of the nearest detected frame before the gap; and for all clips containing missing frames before the first or after the last detected frame, each such frame is an Unfilled_Frame equal to the nearest detected frame. In every case, the reported `missing` count equals `filled` plus `unfilled`, and the returned `filled` array has exactly one entry per sampled frame.

**Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6**

### Property 5: Generated clips and clip pairs are structurally valid

For all clips produced by `Pose_Generator`, every `Pose_Frame` contains a 3D position for every joint in the Skeleton and a `Hip_Screen_Position`, every Bone's length is between 0.05 and 0.6 metres, the frame count is between 2 and 120, and every Bone has the same `Bone_Length` in every frame of the clip; for all clip pairs produced for a blend test case, both Clip A and Clip B have at least `MAX_TRANSITION_LENGTH + 1` frames and the two clips have at least one differing `Bone_Length`; and for any seed supplied twice, the generator produces identical clips both times.

**Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.7, 11.9**

### Property 6: The rotation axis is sign-continuous and deterministic for opposite directions

For all sequences of Clip A/Clip B direction pairs for one Bone across a Transition_Window, the Rotation_Axis chosen for each frame after the first has a positive dot product with the Rotation_Axis of the previous frame, in the regular case (angle above 1e-6, not Near_Opposite, cross product length above 1e-6) and also when the Bone is exactly opposite or Near_Opposite; for all Bones that are exactly opposite throughout a Transition_Window and whose Clip A direction is constant across the Transition_Window, the Rotation_Axis is the same in every frame of that window (when the Clip A direction moves, the positive-dot-product clause applies instead); and the Rotation_Axis chosen is never a function of averaging the Clip A and Clip B directions.

**Validates: Requirements 8.4, 8.5, 8.7, 14.5, 14.6**

### Property 7: A Bone with no previous axis gets a deterministic fallback axis

For all unit directions `a`, `chooseRotationAxis(a, b, null)` returns the normalized cross product of `a` with the coordinate axis along which `a` has the smallest absolute component, regardless of `b`.

**Validates: Requirements 8.6**

### Property 8: Near-identical directions resolve to the Clip B direction

For all pairs of unit directions whose angle is below 1e-6 radians, `rotateDirection` returns the Clip B direction normalized, for every blend weight in the closed range 0 to 1 and every supplied axis.

**Validates: Requirements 8.9**

### Property 9: Bone lengths are preserved across the blended timeline

For all generated clip pairs and all Transition_Settings satisfying the Fit_Constraint — including the minimum and maximum Transition_Length, cases with a zero-length bone, cases with an opposite-direction bone, and cases with a near-identical-direction bone — every Bone in every Blend_Frame produced by `blendClip`, sampled before, at the first frame of, inside, at the last frame of, and after the Transition_Window, has a Bone_Length within Length_Tolerance of its Reference_Length; and for a zero-length bone, that Bone's length is exactly zero in every Blend_Frame.

**Validates: Requirements 8.1, 8.2, 8.3, 8.10, 12.1, 12.3, 12.4, 12.5, 12.6**

### Property 10: Reference_Length is the median over Clip A's detected frames only

For all generated clips, including clips containing Unfilled_Frames, `referenceLength(bone)` equals the median `Bone_Length` of that Bone over only the frames of Clip A flagged as detected, excluding every interpolated, held and unfilled frame.

**Validates: Requirements 8.2, 12.10**

### Property 11: Bone lengths are preserved at every blend weight

For all generated clip pairs and all blend weights `t` in the closed range 0 to 1, the Bone_Length of every Bone in the pose blended directly at weight `t` is within Length_Tolerance of its Reference_Length.

**Validates: Requirements 12.7**

### Property 12: The ease-in-out curve is bounded, monotonic, and fixes its endpoints, and the Blend_Weight matches the windowed easing rule

For all `t` in the closed range 0 to 1, `easeInOut(t)` lies in the closed range 0 to 1; for all `t1 <= t2` in that range, `easeInOut(t1) <= easeInOut(t2)`; `easeInOut(0) = 0` and `easeInOut(1) = 1`; and for all Transition_Settings and all output frame indices `i`, `weightAt(i)` equals 0 when `i` is before the Transition_Window, equals 1 when `i` is after the Transition_Window, and otherwise equals `easeInOut` of the linear progress of `i` through the Transition_Window.

**Validates: Requirements 8.11, 8.12**

### Property 13: Output frames map to the documented source frames, and the output timeline has the documented length

For all Transition_Settings satisfying the Fit_Constraint, every output frame index `i` before Transition_Start maps to Clip A frame `i`; every output frame index `i` from Transition_Start onward maps to Clip B frame `B_Start + (i - Transition_Start)`; every such mapped index is a valid in-range frame of its clip (no held or repeated frame); and the number of frames returned by `blendClip` equals Transition_Start plus the number of Clip B frames from B_Start to the end of Clip B. For all Transition_Settings that violate the Fit_Constraint, constructing or running the Blender throws an error naming the violated condition; and for all Transition_Settings whose Transition_Length is below MIN_TRANSITION_LENGTH or above MAX_TRANSITION_LENGTH, constructing the Blender throws an error naming the violated bound.

**Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.13, 13.7**

### Property 14: Bone directions match the source clip outside the Transition_Window

For all generated clip pairs and Transition_Settings satisfying the Fit_Constraint, every Bone_Direction of every Blend_Frame before the Transition_Window is within Direction_Tolerance of the matching Clip A Bone_Direction, and every Bone_Direction of every Blend_Frame after the Transition_Window is within Direction_Tolerance of the matching Clip B Bone_Direction.

**Validates: Requirements 13.3, 13.4**

### Property 15: The Root_Trajectory follows the velocity-blend rule and stays bounded

For all generated clip pairs and Transition_Settings satisfying the Fit_Constraint, in both world space and screen space: the hip position at output frame `i` before Transition_Start equals the Clip A hip position at frame `i`; the Integrated_Hip_Position `P(i)` is the previous `P` plus the hip velocity, where the velocity at `i` inside the Transition_Window is the Clip A hip velocity at `i` blended toward the Clip B hip velocity at the mapped frame with the Blend_Weight at `i`, and after the window is the Clip B hip velocity at the mapped frame; the Recentring_Offset `D` equals `P` at the first output frame after the window minus the Clip B hip position at the matching frame, computed separately for each space; the output hip position `R(i)` equals `P(i)` before the window and `P(i) - D * Blend_Weight(i)` inside the window; and the hip displacement between any two consecutive output frames is at most the larger of the Clip A and Clip B per-frame hip displacement at the matching frames plus `|D|` times the Max_Weight_Step (at most `1.5 / Transition_Length` for the smoothstep curve).

**Validates: Requirements 9.6, 9.7, 9.8, 9.9, 9.10, 9.11**

### Property 16: Blending a clip with itself reproduces that clip

For all generated clips (each Bone has one fixed `Bone_Length` across all frames, as the Pose_Generator produces; for real clips with varying lengths the Blender uses the median Reference_Length, so identity is not claimed for them), when the Blender receives the clip as both Clip A and Clip B with matching cut points, every joint coordinate and the Root_Trajectory (world and screen) of every Blend_Frame are within Identity_Tolerance of the matching Clip A frame, and the Recentring_Offset of each space is zero (within Identity_Tolerance).

**Validates: Requirements 13.1, 9.12**

### Property 17: No sudden joint jump

For all generated clip pairs whose Input_Motion is at most a stated maximum, including pairs with a large Pose_Difference and the minimum Transition_Length, no joint of the Blend_Frames moves between consecutive output frames by more than the Smoothness_Bound defined as `Input_Motion + C * Pose_Difference / Transition_Length` with `C = 3`, and no Root_Trajectory sample, in world or screen space, moves between consecutive output frames by more than the Root_Smoothness_Bound defined as the hip Input_Motion plus `|D| * Max_Weight_Step` (with `D` the Recentring_Offset of that space and `Max_Weight_Step` at most `1.5 / Transition_Length`); this is checked for consecutive frame pairs before, inside, across both boundaries of, and after the Transition_Window.

**Validates: Requirements 14.1, 14.2, 14.3, 14.4**

### Property 18: The blended direction at the midpoint of an exactly opposite rotation is perpendicular to its axis

For all bones whose Clip A and Clip B directions are exactly opposite, the blended Bone_Direction at the frame nearest the middle of the Transition_Window is a unit vector with zero dot product against that bone's rotation axis (within floating tolerance). Near_Opposite bones are excluded, because the residual correction of Requirement 8.15 tilts their midpoint direction off the perpendicular by up to half the residual angle.

**Validates: Requirements 14.7**

### Property 19: Every Blend_Frame coordinate is finite, and non-finite input is rejected with a located error

For all generated clip pairs and Transition_Settings with finite input coordinates, every joint coordinate of every Blend_Frame produced by `blendClip` is a finite number. For all generated clips in which exactly one coordinate of one frame of one clip (A or B) is replaced with a non-finite value, constructing or running the Blender on that clip pair throws a `BlendError` naming that clip and that frame index.

**Validates: Requirements 8.13, 14.9, 14.10**

### Property 20: The cut-point search prefers the default-length tier, minimizes the score within its tier, and never uses an unfilled boundary frame

For all clip pairs (including clips containing Unfilled_Frames), if `findCutPoint` returns settings, then they satisfy the Fit_Constraint; none of Clip A frames `Transition_Start` and `Transition_Start + Transition_Length - 1` and Clip B frames `B_Start` and `B_Start + Transition_Length - 1` is an Unfilled_Frame; and `Transition_Length` lies within MIN_TRANSITION_LENGTH to MAX_TRANSITION_LENGTH. If any candidate satisfies the Fit_Constraint at DEFAULT_TRANSITION_LENGTH with clean boundary frames, the result has `Transition_Length = DEFAULT_TRANSITION_LENGTH` and its score is less than or equal to every such candidate's score. Otherwise the result's score is less than or equal to the score of every candidate that has some clean, fitting length of at least MIN_TRANSITION_LENGTH, and its length is the largest such length for that pair (below the default). Candidates are drawn from the Search_Window (or the whole clip for a clip shorter than the Search_Window, or the whole clips if the Search_Window has none). `findCutPoint` returns `null` only when no candidate with a clean, fitting length of at least MIN_TRANSITION_LENGTH exists.

**Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.16, 10.17**

### Property 21: Transition settings are clamped to their documented ranges

For all requested Transition_Settings, including values outside the documented bounds and non-integer values, the settings used by the Test_Page are first rounded to the nearest whole frame and then clamped so that Transition_Length lies in the closed range MIN_TRANSITION_LENGTH to the smallest of MAX_TRANSITION_LENGTH, Clip A frames minus Transition_Start, and Clip B frames minus B_Start; Transition_Start lies in the closed range 0 to Clip A frames minus the current Transition_Length; and B_Start lies in the closed range 0 to Clip B frames minus the current Transition_Length — so the clamped settings always satisfy the Fit_Constraint.

**Validates: Requirements 10.9, 10.10, 10.11, 10.12, 10.13**

### Property 22: The Drawing_Scale fills 60% of the Drawing_Area height and is shared by both axes

For all sets of bone lengths (the Reference_Lengths for the A and blend views, or the median Bone_Lengths over Clip B's detected frames for the B view) and Drawing_Areas, `computeDrawingScale` returns a value such that the ankle-to-head Skeleton height, computed from those bone lengths and multiplied by the returned scale, equals 60% of the Drawing_Area's height to within floating tolerance; and for all joints and all pelvis-relative offsets, `projectJoint` applies the same scale value to both the horizontal and vertical offset components.

**Validates: Requirements 7.12, 7.13**

### Property 23: Joint projection places the pelvis-relative offset at the scaled hip screen position

For all joints, pelvis positions, Hip_Screen_Positions, scales and Drawing_Areas, `projectJoint` returns the Hip_Screen_Position times the Drawing_Area's width/height, plus the joint's world-space offset from the pelvis multiplied by the scale, with no sign flip on the vertical axis.

**Validates: Requirements 7.11, 7.14**

### Property 24: Blended direction equals the source direction at weights 0 and 1

For all bones that are regular, exactly opposite or Near_Opposite, including bones whose Rotation_Axis is reused from the previous output frame, `rotateDirection` at weight 0 returns the Clip A direction normalised and at weight 1 returns the Clip B direction normalised, each within Direction_Tolerance, and the Rotation_Axis chosen for the Bone is the same as it would be without the residual correction.

**Validates: Requirements 8.14, 8.15, 13.8**

### Property 25: After the Transition_Window the hip position equals Clip B's

For all generated clip pairs and Transition_Settings satisfying the Fit_Constraint, in both screen space and world space, the output hip position `R(i)` at every output frame `i` after the Transition_Window is within Identity_Tolerance of the Clip B hip position at frame `B_Start + (i - Transition_Start)`.

**Validates: Requirements 9.9, 9.14**

### Property 26: Sample clip files round-trip up to the fixed precision, contain only allowed fields, and invalid files are rejected with an error naming the file

For all raw clips (any mix of Detected_Frames and Missing_Frames, finite coordinates of any magnitude the extractor can produce, including negative zero) and all video widths and heights that are positive integers, `parseSampleClip(serializeSampleClip(raw, meta), name)` returns a raw clip and metadata equal to the input with `roundSample` applied to every coordinate and every hip screen value, with the same number of frames and `null` at exactly the same positions. For the same inputs, the text produced by `serializeSampleClip` parses as JSON into an object whose only top-level keys are `schemaVersion`, `sampleRate`, `videoWidth`, `videoHeight` and `frames`, whose `schemaVersion` is 1, and whose every non-null frame has only the keys `joints` and `hipScreen`, with `joints` holding exactly the 20 Skeleton joints as arrays of three numbers and `hipScreen` an array of two numbers, even when the input frames carry extra properties (additional joints, names, timestamps). For all texts that are not valid JSON, and for all valid JSON values that violate the structure (a missing or non-integer `schemaVersion`, `sampleRate` other than 30, non-positive or non-integer width or height, `frames` empty or not an array, a frame that is neither `null` nor a complete object, a joint missing or not three finite numbers, a `hipScreen` not two finite numbers), `parseSampleClip` throws a `SampleClipError` whose message contains the file name and the export command, and which has kind `invalid-json` or `invalid-structure` respectively. For all otherwise valid files whose `schemaVersion` is an integer other than 1, it throws a `SampleClipError` of kind `unsupported-version` whose message contains the file name, the found version and the supported version 1.

**Validates: Requirements 16.4, 16.5, 16.11, 16.12, 16.20, 16.23**

## Error Handling

| Condition | Handling |
|---|---|
| Pose_Landmarker model file missing (Requirement 1.5) | The startup HEAD/GET check against the local model path fails; the UI displays a message naming the expected file path and the Fetch_Command, instead of attempting Pose_Landmarker initialization. |
| Fetch_Command fails to download the model (Requirement 1.6) | `scripts/fetchModel.mjs` prints the failing URL and the underlying error to stderr and exits with a non-zero status. |
| Pose_Landmarker fails to initialize (Requirement 4.6) | The initialization promise's rejection message is displayed verbatim in the UI. |
| Selected file cannot be decoded as video (Requirement 3.5) | The `HTMLVideoElement` `error` event handler displays an error naming the file and which slot (A or B) failed; the previous Clip for that slot (if any) is kept, and extraction does not start. |
| A sample file (`a.json` or `b.json`) is missing or the request fails (Requirement 16.11) | The sample flow sets that slot's error to a message naming the file and the export command `npm run export-samples -- <videoA> <videoB>`; blending stays disabled. |
| A sample file is not valid JSON, for example the dev server's `index.html` fallback for a missing file, or does not match the structure (Requirement 16.11) | `parseSampleClip` throws `SampleClipError` (kind `invalid-json` or `invalid-structure`) whose message names the file, the first offending path where there is one, and the export command; the page shows it for that slot and keeps blending disabled. |
| A sample file has an unsupported `schemaVersion` (Requirement 16.12) | `parseSampleClip` throws `SampleClipError` (kind `unsupported-version`) naming the file, the found version and the supported version 1; blending stays disabled. |
| Export command: fewer than two video paths (Requirement 16.19) | Prints `Usage: npm run export-samples -- <videoA> <videoB>` and exits 1 before starting the server or browser. |
| Export command: a video path does not exist (Requirement 16.16) | Prints `Video file not found: <path>` and exits 1 before starting the server or browser; nothing is written. |
| Export command: no Chrome or Edge executable (Requirement 16.17) | `CHROME_PATH` unset or invalid and no standard path exists: prints that Chrome or Edge is needed and that `CHROME_PATH` can point to one (naming the invalid `CHROME_PATH` value when that was the cause) and exits 1; nothing is written. |
| Export command: model file missing | Prints `Pose_Landmarker model missing: run npm run fetch-model first.` and exits 1; nothing is written. |
| Export command: a clip cannot be decoded or the landmarker fails | The export page returns `{ ok: false, error }` naming the clip and the cause; the script prints it, writes nothing and exits 1. Plain Chromium without H.264 is a typical cause for `.mp4` files. |
| Export command: no pose detected in a clip (Requirement 16.18) | The export page returns `{ ok: false, error }` naming the clip; the script prints it, writes neither file and exits 1. |
| A clip has no detected frame at all (Requirement 5.8) | `fillGaps` returns `unfilled === frames.length`; the UI detects this, displays an error naming the clip, and disables the blend/play controls. |
| A clip has fewer frames than `MIN_TRANSITION_LENGTH` (Requirement 10.14) | Detected before `findCutPoint` runs (since no candidate could reach `maxLengthFor(a, b) >= MIN_TRANSITION_LENGTH`); the UI displays an error naming the clip and disables blending. |
| Requested Transition_Settings violate the Fit_Constraint ranges (Requirement 10.9–10.13) | The value is rounded to the nearest whole frame, then clamped into its documented range (Property 21); the UI displays a message naming the control, the requested value and the applied value — this is deliberately a clamp-and-message flow, not a thrown error, since the manual controls must always leave the Blender with Fit_Constraint-satisfying settings. |
| Transition_Settings passed to the Blender violate the Fit_Constraint despite the above (Requirement 9.4) | `Blender`'s constructor throws `FitConstraintError` naming the violated condition (`transitionStart + transitionLength > clipA.frames.length` or `bStart + transitionLength > clipB.frames.length`) before computing any `Blend_Frame`. This is a defensive, should-never-happen check: the cut-point search and the manual-control clamping are both designed never to produce settings that reach this path. |
| `Transition_Length` below `MIN_TRANSITION_LENGTH` or above `MAX_TRANSITION_LENGTH` reaches the Blender (Requirement 9.13) | `Blender`'s constructor throws `TransitionLengthError` whose `bound` names the violated bound (`transitionLength < MIN_TRANSITION_LENGTH (3)` or `transitionLength > MAX_TRANSITION_LENGTH (90)`) before computing any `Blend_Frame`. Like the Fit_Constraint check, this is defensive: the search and the clamped controls never produce such a length. |
| A `PoseFrame` coordinate in Clip A or Clip B is `NaN`, `Infinity`, or `-Infinity` (Requirement 8.13, 14.10) | `Blender`'s constructor eagerly scans every frame of both clips and throws `BlendError(message, clip, frameIndex)` before any `Blend_Frame` is produced, so a bad frame late in a long clip is still caught at construction time, not mid-playback. |
| A bone's `Reference_Length` is zero | `boneDirection` is undefined when parent and child coincide; `blendFrame` special-cases a zero reference length by placing the child exactly at the parent, skipping `chooseRotationAxis`/`rotateDirection` entirely for that bone (Requirement 8.10). |
| Two bone directions are exactly or nearly opposite | Handled structurally by `chooseRotationAxis`'s previous-axis reuse (see "Rotation axis selection"), not as an error — output stays finite and length-preserving by construction. |
| Two bone directions are nearly identical (< 1e-6 rad) | `rotateDirection` returns `normalize(b)` directly, avoiding the `sin(angle)`-division blowup a general rotation formula would hit near zero angle. |

## Testing Strategy

**Stage 1 (the page) — example-based and structural tests, written after the page works and optional for now**, alongside the Stage 2 property tests. The page is built first and is complete without any of these tests. They run with Vitest (`npm test`, no watch mode):

- Sample dancers flow, as example tests with `fetch` stubbed: a missing sample file (404 or network error) shows an error naming that file and the export command and leaves blending disabled; a 200 response with non-JSON text (the dev server fallback) shows the `invalid-json` message naming the file; an unsupported `schemaVersion` shows the file, found version and supported version; with two valid sample files, `videoSizes` is filled from the JSON, both clips are set, and blending is enabled; selecting an upload file after a sample load discards that slot's sample clip (Requirement 16.2, 16.6 to 16.12). The requests are checked to be same-origin GETs to `/samples/a.json` and `/samples/b.json` only.
- Export command, as example tests of its helper functions where they are separable (argument check, browser lookup order with `CHROME_PATH` first, writing both files only when both clips succeeded) and a manual end-to-end run on the two real clips. The script is not run in `npm test`, since it needs a browser and the model file (Requirement 15.3).
- Unfilled-boundary warnings for manual settings (`unfilledBoundaryWarnings`, Requirement 10.18) and the "no valid transition found" message when `findCutPoint` returns `null` (Requirement 10.17) are example tests.
- UI structure checks (file inputs exist, controls exist) and single-scenario behaviors (missing model file message, Fetch_Command failure message, decode-failure message, Pose_Landmarker init-failure message, clip-discard-on-reselect, all-null-clip error, clip-shorter-than-minimum error, restore-control reset, clamp-and-message display, proposed-settings unit conversion) are each one concrete example test (Requirements 1.5, 1.6, 3.2, 3.5, 3.6, 4.4, 4.6, 5.8, 10.5, 10.6, 10.12, 10.14, 10.15).
- Playback state-machine behavior (play advances frame index at the Sample_Rate, pause holds it, scrub sets it directly, playback stops at the last Output_Timeline frame, the Transition_Window is marked while the position is inside it, a view holds its clip's last frame once exhausted) is tested against the state object directly, not pixel output on the canvas (Requirement 7.2–7.9). Canvas drawing itself is not unit-tested; it is verified by watching the page, which is this whole stage's purpose.
- - Follow_Camera anchor placement (`figureAnchor`: centre and 50 percent height when on, `Hip_Screen_Position` times the Drawing_Area when off, on by default, redraw of all three views on toggle) and `keepInside` (every joint at least 2 percent of the Drawing_Area width and height from each edge, in both modes; unchanged when already inside; shrink only when a shift cannot fit) are covered by example tests (Requirements 7.16 to 7.20).
- The Drawing_Scale and joint-projection math (`src/ui/projection.ts`) are pure functions and are covered by Properties 22–23 in Stage 2, not by Stage 1 example tests, even though they support the canvas drawing Requirement 7 describes.
- Privacy requirements (Requirement 2) are verified by code review (no `fetch`/`XMLHttpRequest`/WebSocket call anywhere touches video or landmark data, object URLs are used for video `src`) rather than an automated test, since the property under test is an absence across the whole codebase.
- Stage 1 is complete and usable without Stage 2 ever running (Requirement 15.6); nothing in Stage 1's test setup or the running page depends on `test/` passing or even existing.

**Stage 2 (the tests, optional) — property-based tests, written after Stage 1 works**, fast-check via Vitest, `vitest run`, no watch mode (Requirement 15.1):

- Each of the 26 correctness properties above is implemented as exactly one property-based test using `fc.assert(fc.property(...))`, with `numRuns: 100` or more (Requirement 12.2, 13.2).
- Each test is tagged with a comment referencing its design property: **Feature: posecraft-blend-test-page, Property {number}: {property text}**.
- `fc.assert` reports the seed and shrunk counterexample on failure by default (Requirement 12.9); assertion messages inside each property additionally name the bone/joint, frame index, expected value and actual value (Requirement 12.8, 13.5/13.6, 14.8).
- Property 5's determinism check (same seed → same clips) is a direct equality assertion over two generator calls with the same fast-check seed, not a `fc.assert` property.
- Property 3 (smoothing reduces jitter) needs a controlled-noise generator: a smooth base sequence plus independent bounded random noise per frame, so the property can compare "filtered vs. raw" deltas without needing a ground-truth filter implementation to compare against.
- Property 26 uses a raw-clip arbitrary (frames that are `null` or complete `PoseFrame`s with finite coordinates, including `-0` and values that round to the same 5-decimal number), compares the parsed result with the input after `roundSample`, and for the invalid cases mutates a valid serialized object one field at a time (fast-check `oneof` over the listed violations) before calling `parseSampleClip`.
- No test in `test/` imports `@mediapipe/tasks-vision`, reads from `clips/`, or opens a network connection (Requirement 15.2, 15.3); all inputs are generated in-memory `PoseFrame`/`Clip` values.
- The suite is pure in-memory math and generator sampling with no I/O, so it is expected to finish well within the 30-second budget (Requirement 15.4); Vitest's reporter prints the pass/fail and iteration count per test file, and each property test additionally logs its configured `numRuns` on success, satisfying Requirement 15.5.

**Out of scope for Stage 2**: MediaPipe pose extraction correctness (accuracy of the model itself), video decoding, canvas drawing, and playback UI wiring are covered in Stage 1 (manually, or by the example/state-machine tests above), not by property-based tests, since they are either not pure functions or not meaningfully varying with input in a way 100 iterations would improve on 2–3 examples.
