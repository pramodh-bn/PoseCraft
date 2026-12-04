# iOS Safari Upload Bugfix Design

## Overview

On Safari on an iPhone 13, picking a clip with the Clip A or Clip B input produces no text at all. The cause is a chain of unbounded waits on an off-DOM `<video>`: `handleFile` awaits `loadVideo` before it sets any status, `loadVideo` waits for `loadedmetadata` or `error` with no timeout, and `Pose_Extractor.extract` waits for `seeked` with no timeout and then reads a frame it has not confirmed.

The fix keeps the desktop path and its results the same and adds four things: an immediate status, a bounded and iOS-friendly video load, a bounded seek that waits for a decoded frame, and a visible message on every failure path. Only browser code changes. No network call is added.

Branch and release rules: work on `fix/ios-safari-upload` from `origin/dev`, PR into `dev` only, never touch `main` (tag v1.0.0, commit c5131f7). The Pages deploy runs only on pushes to `main`, so `dev` is safe. This spec adds no deployment.

## Glossary

- **Bug_Condition (C)**: A file is picked and the browser never settles the load or a seek, or settles a seek without a decoded frame, or reports a non-finite duration, so the user sees no message or gets bad landmarks.
- **Property (P)**: Every pick shows a status at once, and every load, seek or failure ends in either progress or a visible, plain message within a bounded time.
- **Preservation**: Desktop behaviour, extracted frames, messages for short or unreadable videos, stale-load handling, delegate fallback, sample loading and the repo constraints stay unchanged.
- **handleFile**: Function in `src/main.ts` that runs when a file is picked. It loads the video, trims, checks the model and extracts.
- **loadVideo**: Function in `src/extract/loadVideo.ts` that returns a `HTMLVideoElement` with metadata loaded.
- **seekTo**: Private function in `src/extract/poseExtractor.ts` that sets `currentTime` and waits for `seeked`.
- **Pose_Extractor.extract**: Method in `src/extract/poseExtractor.ts` that seeks through the video and calls `detectForVideo` per sample.
- **Settle**: An awaited browser event arrives, or a timeout fires and the promise rejects with a plain message.
- **HAVE_CURRENT_DATA**: `readyState` value (2) meaning a frame for the current position is available.

## Bug Details

### Bug Condition

The bug manifests when a user picks a video on a browser such as iOS Safari that does not fire `loadedmetadata` or `error` for an unattached blob video, or does not fire `seeked`, or fires `seeked` before a frame is decoded. `loadVideo` and `seekTo` have no timeout and `handleFile` sets no status before the load, so the page stays silent.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type PickedFile { file, browser, videoBehaviour }
  OUTPUT: boolean

  RETURN input.videoBehaviour.metadataEventNeverFires
         OR input.videoBehaviour.seekedEventNeverFires
         OR input.videoBehaviour.seekedBeforeFrameDecoded
         OR NOT isFinite(input.videoBehaviour.duration)
END FUNCTION
```

### Examples

- iPhone 13 Safari, `.mov` picked for Clip A: no `loadedmetadata` or `error` event. Expected: "Clip A: opening the video..." at once, then after the load timeout an error naming the clip and suggesting the sample dancers or a desktop browser. Actual: nothing.
- iPhone 13 Safari, metadata loads but the 5th seek never fires `seeked`. Expected: an error naming the clip after the seek timeout. Actual: progress stops with no message.
- Browser fires `seeked` with `readyState` 1. Expected: wait for a decoded frame, then call `detectForVideo`. Actual: `detectForVideo` runs on an empty frame.
- Video reports `duration` `Infinity`. Expected: a plain error naming the clip. Actual: no useful progress.
- Edge on desktop, normal MP4 (not a bug input): loads, "starting...", progress, same frames as before.
- Desktop, a text file renamed `.mp4` (not a bug input): the element fires `error` and the existing "not a video this browser can read" message appears.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Desktop load, trim, model check, "starting...", progress text and the extracted frames are the same.
- The too-short rejection happens before the previous clip is discarded (48.7).
- The existing unreadable-video message for a decode error.
- `loadTicket` and `stale()` discard results from superseded picks.
- GPU to CPU delegate fallback when GPU fails before the first frame.
- "Try with sample dancers" and the sample JSON path.
- The recorder's verification video and its 10 s timeout.
- `src/export.ts` keeps calling `loadVideo(url)` with the same result on success.
- Repo constraints: no network request carries video, audio or landmark data, no convenience network call, no copyrighted music, no invented tempo, speed scale within 0.85 to 1.15 (fallback 1).

**Scope:**
All inputs where the browser settles the load and each seek promptly with a decoded frame and a finite duration are unaffected, except for one extra status line shown while opening.

## Hypothesized Root Cause

1. **No status before the load**: `handleFile` sets status only after `loadVideo` resolves, so any stall looks like nothing happened.
2. **Off-DOM video on iOS Safari**: an unattached video with properties (not attributes) for `playsInline` and `muted` and no `load()` may never start loading, so neither event fires.
3. **No timeouts**: `loadVideo` and `seekTo` never reject on silence.
4. **`seeked` is not "frame ready"**: on iOS a never-played video can fire `seeked` or never fire it without a decoded frame; `detectForVideo` then reads nothing.
5. **HEVC `.mov` (to confirm with the owner)**: the codec may be decodable but the metadata path differs; it would still need the same bounded handling.
6. **GPU delegate failure**: the CPU fallback exists, but it only triggers on a thrown error. A hang never throws, so bounded seeks also make the fallback reachable.

Items 1 to 4 are certain from the code. Items 2, 4 and 5 are the unverified iOS parts; the exploration tests confirm 1, 3 and the missing frame-ready check with fakes, and the owner confirms the rest on a device.

## Correctness Properties

Property 1: Bug Condition - Picked clip always yields progress or a visible message

_For any_ picked file where the bug condition holds (isBugCondition returns true), the fixed `handleFile`, `loadVideo` and `Pose_Extractor.extract` SHALL show a status immediately, SHALL settle every video load and seek within a bounded time, SHALL wait for a decoded frame before `detectForVideo`, and SHALL show a plain visible message naming the clip on every failure or timeout, never a silent hang.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7**

Property 2: Preservation - Desktop flows and constraints

_For any_ input where the bug condition does NOT hold (isBugCondition returns false), the fixed code SHALL produce the same result as the original code (same raw clip frames, same messages for short or unreadable videos, same stale handling, same delegate fallback, same sample loading), apart from the added opening status, and SHALL keep every repo constraint.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8**

## Fix Implementation

### Changes Required

Assuming the root cause analysis is correct:

**File**: `src/extract/loadVideo.ts`

**Function**: `loadVideo(url, options?)`

**Specific Changes**:
1. **Bounded load**: add `options.timeoutMs` (default `LOAD_TIMEOUT_MS`, 15 000 ms, exported) and reject with a typed `VideoLoadError` (`kind: 'timeout' | 'decode'`) when it expires. The old error text for `decode` stays `'decode'` so callers that match on it keep working.
2. **iOS-friendly element**: set `muted`, `playsinline` and `preload="auto"` with `setAttribute`, hide the element with inline styles (not `display: none`, which some iOS versions treat as non-decoding; use a 1 px, `opacity: 0`, `position: fixed`, `pointer-events: none` box), append it to `document.body`, set `src`, then call `video.load()`.
3. **Priming**: if no `loadedmetadata` arrives within a short slice of the budget, call a muted `play()` then `pause()` inside a caught promise to prime decoding. Ignore a rejected `play()`; the overall timeout still decides.
4. **Cleanup**: on settle (resolve, reject or timeout) clear the timer and listeners. On reject, remove the element and clear `src`. On resolve the element stays attached until the caller releases it, so add `releaseVideo(video)` that pauses, removes the attribute `src`, calls `load()` and removes the node. `handleFile` calls it in its `finally` along with `URL.revokeObjectURL`.
5. **Fake-friendly**: take `document` and timers through an optional `deps` argument, defaulting to the globals, so unit tests need no browser.

**File**: `src/extract/poseExtractor.ts`

**Function**: `seekTo` and `Pose_Extractor.extract`

**Specific Changes**:
1. **Bounded seek**: `seekTo(video, time, timeoutMs)` rejects with `Error('Video seek timed out at <t> s')` after `SEEK_TIMEOUT_MS` (8 000 ms, exported, overridable through an `extract` option for tests).
2. **Frame-ready wait**: after `seeked`, if `requestVideoFrameCallback` exists, wait for one callback; otherwise poll until `readyState >= HAVE_CURRENT_DATA`. Both are inside the same timeout. If the time is already at the target and a frame is present, skip the wait so desktop timing does not change in a measurable way.
3. **Duration guard**: if `video.duration` is not finite or not above 0, reject with a plain error before the loop starts.
4. **Error mapping**: keep the existing `Video seek failed` text for `error` events.

**File**: `src/main.ts`

**Function**: `handleFile`

**Specific Changes**:
1. **Status first**: before `loadVideo`, call `setError(slot, '')` and `setStatus(slot, 'Clip X: opening the video...')`. `beginSlot` later clears status as today, then "starting..." is set as today.
2. **Plain failure text**: on a `timeout` load error, set `Clip X: "<name>" did not open in time on this browser. Try "Try with sample dancers", or use a desktop browser.` On a `decode` error keep the existing message. Use the same style for seek timeouts in the `extractWithFallback` catch, naming the clip. Clear the status text when an error is shown so the two do not contradict each other.
3. **Non-finite duration**: handled by the duration guard; `trimWindow` input is unchanged for finite values.
4. **Release**: call `releaseVideo(video)` in `finally`.
5. **Stale handling**: a timeout that arrives after a newer pick for the same slot is ignored by the existing `loadTicket` and `stale()` checks.

**Out of scope unless shared**: `src/share/recorder.ts` `browserVerifyDeps.loadVideo` already has a 10 s timeout and an off-DOM element. It is not changed in this fix. If the owner reports the same iOS problem at recording verification, scope it in as a follow-up that reuses `loadVideo`.

**Constraints check**: no `fetch`, `XMLHttpRequest`, `WebSocket` or `sendBeacon` is added, so `test/noNetwork.test.ts` keeps passing. Timeouts are in milliseconds and are not tempo. Nothing touches speed scale or audio.

### Real-device verification (needs the owner)

There is no iOS device or Mac in this environment, so the fix cannot be confirmed here. The owner verifies on the iPhone 13 through a preview build served at a separate URL that is not the judged site, for example:
- `npm run build`, then `npx vite preview --host` and open `http://<PC LAN IP>:4173/` from the phone on the same Wi-Fi (the page must work over plain HTTP on the LAN for file input and video; `MediaRecorder` and some APIs may need HTTPS, which is not needed for this check), or
- a separate preview deployment that is not the GitHub Pages site for `main`.

Do not add a workflow or deployment that changes the judged Pages site. The owner checks: status text appears on pick, the clip loads and shows progress, or a clear error appears within about 15 s.

## Testing Strategy

### Validation Approach

First write tests with fake video elements that reproduce the hangs and run them on the unfixed code to see them fail (or time out). Then apply the fix and rerun. Tests use Vitest fake timers and plain fake objects, no real browser. Real iOS behaviour is verified by the owner.

### Exploratory Bug Condition Checking

**Goal**: Show the silent hang and the missing frame wait on unfixed code and confirm the root cause.

**Test Plan**: Build a fake `HTMLVideoElement` (event target with `readyState`, `duration`, `currentTime`, `load`, `play`, `pause`, `requestVideoFrameCallback` options) and a fake `document`. Drive `loadVideo`, `Pose_Extractor.extract` and a small testable wrapper of the `handleFile` status steps. Run on UNFIXED code.

**Test Cases**:
1. **Never loads**: fake video fires neither `loadedmetadata` nor `error`; with fake timers advanced past the budget, `loadVideo` must reject with a timeout (fails on unfixed code: still pending).
2. **Seek never settles**: fake video loads, `seeked` never fires; `extract` must reject with a seek timeout and name the time (fails on unfixed code).
3. **Seeked without frame**: `seeked` fires with `readyState` 1; `detectForVideo` must not be called until `readyState >= 2` or a frame callback runs (fails on unfixed code: called at once).
4. **Status before load**: with a load that stays pending, the status element reads "opening the video..." right after the pick (fails on unfixed code: empty).
5. **Non-finite duration**: `duration` `NaN` and `Infinity` produce a plain error before extraction (fails on unfixed code).

**Expected Counterexamples**:
- Pending promises after the budget, empty status text, `detectForVideo` called with `readyState` 1.
- Causes: no timeout, status set after the await, `seeked` taken as frame-ready.

### Fix Checking

**Goal**: For all inputs where the bug condition holds, the fixed code gives the expected behaviour.

**Pseudocode:**
```
FUNCTION expectedBehavior(result)
  RETURN result.statusShownImmediately
         AND result.settledWithin(boundedTime)
         AND (result.progressShown OR result.visibleMessageNamesClip)
         AND NOT result.silentHang
         AND (result.detectCalled IMPLIES result.frameDecoded)
END FUNCTION

FOR ALL input WHERE isBugCondition(input) DO
  result := handleFile_fixed(input)
  ASSERT expectedBehavior(result)
END FOR
```

### Preservation Checking

**Goal**: For all inputs where the bug condition does NOT hold, the fixed code gives the same result as the original.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT handleFile_original(input).frames = handleFile_fixed(input).frames
  AND   handleFile_original(input).messages = handleFile_fixed(input).messages  // except the opening status
END FOR
```

**Testing Approach**: Property-based testing with `fast-check` (already a dev dependency) generates durations, sample counts and event orders, and compares frames and messages from the unfixed behaviour (captured as a reference implementation in the test) to the fixed code.

**Test Plan**: Observe unfixed behaviour first for prompt loads and seeks, short videos, decode errors and stale picks, then write the properties.

**Test Cases**:
1. **Prompt desktop flow**: fake video that fires events at once yields the same number of frames and timestamps as before.
2. **Short video**: still rejected with the existing message before the previous clip is discarded.
3. **Decode error**: still produces the existing unreadable-video message.
4. **Stale pick**: a late result for a superseded pick is ignored.
5. **GPU fallback**: unchanged (`test/delegate.test.ts` still passes).
6. **No network and repo content**: `test/noNetwork.test.ts` and `test/repositoryContent.test.ts` still pass.

### Unit Tests

- `loadVideo`: attributes set (`muted`, `playsinline`, `preload`), element attached hidden, `load()` called, resolves on `loadedmetadata`, rejects with `timeout` and `decode`, removes the element on failure, `releaseVideo` cleans up.
- `seekTo` and `extract`: timeout, frame-ready through `requestVideoFrameCallback`, fallback through `readyState`, non-finite duration.
- Status and message helpers in `handleFile`: opening status first, timeout text names the clip and file.

### Property-Based Tests

- For random sample counts and durations with prompt events, frames equal the unfixed reference.
- For random event delays below the timeout, results are the same as with immediate events.
- For random delays above the timeout, the outcome is always a rejection with a message, never a pending promise.

### Integration Tests

- Existing `npm test` suite passes unchanged and `npm run typecheck` passes.
- Desktop Edge live check (the existing show-me or check-tracking flow) still loads `clips/a.mp4` and `clips/b.mp4` locally (clips are never committed).
- Owner check on the iPhone 13 through the separate preview URL.
