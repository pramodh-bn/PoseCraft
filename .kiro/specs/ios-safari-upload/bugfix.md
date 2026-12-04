# Bugfix Requirements Document

## Introduction

On Safari on an iPhone 13, choosing a video with the Clip A or Clip B file input does nothing. No "Clip A: starting..." text appears, no "reading the dancer, N of M frames" progress appears, and no error message appears. On desktop Edge the same flow works (live check passed).

In `src/main.ts`, `handleFile` calls `await loadVideo(url)` before it sets any status text. `loadVideo` in `src/extract/loadVideo.ts` creates an off-DOM `<video>`, waits for `loadedmetadata` or `error`, and has no timeout. If iOS Safari fires neither event for an off-DOM blob video, the promise never settles and the page stays silent. Frame extraction (`Pose_Extractor.extract` in `src/extract/poseExtractor.ts`) has a second exposure: it waits for `seeked` with no timeout and calls `detectForVideo` without confirming that a frame was decoded.

This fix is browser-only. It adds no network request and changes no tempo, audio or speed-scale behaviour. The judged app on `main` (tag v1.0.0, commit c5131f7) must stay unchanged through Jan 29, 2027. The work goes on branch `fix/ios-safari-upload` from `origin/dev`, with a PR into `dev` only.

Open questions for the owner (the spec does not depend on the answers, but they narrow the root cause):
- Does "Try with sample dancers" work on the iPhone? If yes, the model, wasm and render path are fine and the fault is limited to video loading or seeking.
- Did any status text flash on screen before the page went quiet?
- What is the clip source: an iPhone camera HEVC `.mov`, or another file such as an H.264 `.mp4`?

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a user picks a video file with the Clip A or Clip B input THEN the system shows no status text until the video has loaded, so the page looks unresponsive during the load.

1.2 WHEN the browser fires neither `loadedmetadata` nor `error` for the off-DOM video (observed on iOS Safari) THEN the system waits forever in `loadVideo`, and shows no status, progress or error message.

1.3 WHEN the video element is created off-DOM with `playsInline` and `muted` set only as properties and no explicit `load()` call THEN the system relies on iOS Safari starting the load on its own, which it may not do.

1.4 WHEN a seek during extraction never fires `seeked` THEN the system waits forever, and the progress text stops with no error.

1.5 WHEN `seeked` fires but the browser has not decoded a frame for the new position (observed risk on iOS Safari for a never-played off-DOM video) THEN the system calls `detectForVideo` on a stale or empty frame and may produce missing or wrong landmarks without any warning.

1.6 WHEN the video reports a non-finite `duration` THEN the system computes a frame total from `NaN` or `Infinity` and produces no useful progress or message.

### Expected Behavior (Correct)

2.1 WHEN a user picks a video file with the Clip A or Clip B input THEN the system SHALL show a visible status such as "Clip A: opening the video..." before it starts loading the video, and SHALL clear any earlier error for that slot.

2.2 WHEN the video does not fire `loadedmetadata` or `error` within a bounded time THEN the system SHALL stop waiting, release the video element, and show a plain error that names the clip and the file, and suggests the sample dancers or a desktop browser.

2.3 WHEN the system loads a video THEN it SHALL use a method iOS Safari supports: the element is attached to the DOM but hidden, `playsinline` and `muted` are set as attributes, `load()` is called explicitly, and, only if metadata or the first frame is not available otherwise, a muted `play()` followed by `pause()` primes decoding. The element SHALL be removed from the DOM when the video is no longer needed.

2.4 WHEN a seek does not settle within a bounded time THEN the system SHALL stop the extraction and show a plain error that names the clip and the time position, and suggests the sample dancers or a desktop browser.

2.5 WHEN a seek settles THEN the system SHALL wait until a frame is decoded for the new position (through `requestVideoFrameCallback` where available, otherwise `seeked` plus `readyState >= HAVE_CURRENT_DATA`) before it calls `detectForVideo`.

2.6 WHEN the video reports a non-finite or non-positive `duration` after loading THEN the system SHALL show a plain error that names the clip and does not start extraction.

2.7 WHEN any step of picking, loading, seeking or extracting a clip fails or times out THEN the system SHALL show a visible message for that slot, and SHALL NOT end in a silent hang.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a video loads normally on a desktop browser THEN the system SHALL CONTINUE TO load it, trim it, check the model, show "starting..." and "reading the dancer, N of M frames", and produce the same raw clip frames as before.

3.2 WHEN a video is shorter than the minimum clip length THEN the system SHALL CONTINUE TO reject it with the existing message before the previous clip is discarded (Requirement 48.7).

3.3 WHEN a file is not a video the browser can read (the element reports `error`) THEN the system SHALL CONTINUE TO show the existing "is not a video this browser can read" message.

3.4 WHEN the user picks a second file for a slot while the first is still loading THEN the system SHALL CONTINUE TO ignore the result of the first (the `loadTicket` and `stale()` checks).

3.5 WHEN the GPU delegate fails before the first frame THEN the system SHALL CONTINUE TO fall back to the CPU delegate and extract again.

3.6 WHEN a user picks "Try with sample dancers" THEN the system SHALL CONTINUE TO load the sample JSON as before.

3.7 WHEN a clip is processed THEN the system SHALL CONTINUE TO make no network request that carries video, audio or landmark data, SHALL CONTINUE TO use only user-supplied or generated audio, SHALL CONTINUE TO take every BPM from the motion estimate, audio beat detection or the user, and SHALL CONTINUE TO keep clip speed scale within 0.85 to 1.15.

3.8 WHEN the recorder verifies a recording with its off-DOM video THEN the system SHALL CONTINUE TO behave as before. That path already has a 10 s timeout (`VERIFY_LOAD_TIMEOUT_MS`), so it is out of scope unless the shared loader change is reused there.
