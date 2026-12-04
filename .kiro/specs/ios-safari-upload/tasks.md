# Implementation Plan

Branch rules: do all work on `fix/ios-safari-upload` created from `origin/dev`. Open a PR into `dev` only. Never touch `main`. Do not add any deployment. Do not commit `clips/`. Do not git-ignore `.kiro`.

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Picked clip always yields progress or a visible message
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate the silent hang and the missing frame wait
  - **Scoped PBT Approach**: Scope the property to the concrete failing cases: a fake video that never fires `loadedmetadata` or `error`, a fake video whose `seeked` never fires, `seeked` with `readyState` 1, and `duration` NaN or Infinity
  - Add `test/iosSafariUpload.test.ts` using Vitest fake timers and fake video and document objects (no real browser, no network)
  - Assert from the design: `loadVideo` rejects with a timeout after the budget; `extract` rejects with a seek timeout naming the time; `detectForVideo` is not called before `readyState >= 2` or a frame callback; the status reads "opening the video..." right after a pick while the load is pending; a non-finite duration gives a plain error
  - Run test on UNFIXED code
  - **EXPECTED OUTCOME**: Test FAILS (this is correct - it proves the bug exists)
  - Document counterexamples found (for example "loadVideo promise still pending after 60 s of fake time", "detectForVideo called with readyState 1")
  - Mark task complete when test is written, run, and failure is documented
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Desktop flows and constraints
  - **IMPORTANT**: Follow observation-first methodology
  - Observe on UNFIXED code: a fake video that fires events at once yields N frames with timestamps `i / SAMPLE_RATE`; a short video is rejected with the existing message; a decode error gives the existing unreadable-video message; a superseded pick is ignored; GPU failure before the first frame falls back to CPU
  - Write property-based tests with `fast-check` over durations, sample counts and prompt event orders, asserting those observed frames and messages (from Preservation Requirements in design)
  - Confirm `test/noNetwork.test.ts`, `test/repositoryContent.test.ts`, `test/delegate.test.ts` and `test/trimWindow.test.ts` pass as they are
  - Run tests on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (this confirms baseline behavior to preserve)
  - Mark task complete when tests are written, run, and passing on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

- [x] 3. Fix for silent hang when picking a clip on iOS Safari

  - [x] 3.1 Implement the fix
    - `src/extract/loadVideo.ts`: bounded load with `VideoLoadError` (`timeout` or `decode`), attributes for `muted`, `playsinline`, `preload`, hidden element attached to `document.body`, explicit `load()`, muted `play()` then `pause()` priming if metadata is slow, cleanup, exported `releaseVideo`, injectable deps for tests
    - `src/extract/poseExtractor.ts`: bounded `seekTo`, wait for a decoded frame (`requestVideoFrameCallback`, else `readyState >= HAVE_CURRENT_DATA`), guard for non-finite or non-positive duration
    - `src/main.ts` `handleFile`: set status "Clip X: opening the video..." and clear the slot error before `loadVideo`, plain timeout and seek-timeout messages naming the clip and suggesting the sample dancers or a desktop browser, call `releaseVideo` in `finally`
    - Add no `fetch`, `XMLHttpRequest`, `WebSocket` or `sendBeacon`. Do not change tempo, audio, speed scale, `src/share/recorder.ts` or any deployment file
    - _Bug_Condition: isBugCondition(input) where metadata or seeked never fires, seeked comes before a decoded frame, or duration is not finite_
    - _Expected_Behavior: expectedBehavior(result) from design_
    - _Preservation: Preservation Requirements from design_
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

  - [x] 3.2 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Picked clip always yields progress or a visible message
    - **IMPORTANT**: Re-run the SAME test from task 1 - do NOT write a new test
    - The test from task 1 encodes the expected behavior
    - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed)
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_

  - [x] 3.3 Verify preservation tests still pass
    - **Property 2: Preservation** - Desktop flows and constraints
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Run `npm test` and `npm run typecheck`
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)

  - [x] 3.4 Run the desktop Edge live check
    - Load `clips/a.mp4` and `clips/b.mp4` locally (never commit `clips/`) and confirm the same progress text and frame counts as before
    - _Requirements: 3.1, 3.7_

- [ ] 4. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - Hand the owner the preview steps for the iPhone 13 check: `npm run build`, `npx vite preview --host`, open the LAN URL from the phone, or use a separate preview deployment that is not the judged Pages site. Real-device verification needs the owner. Report the answers to the open questions (sample dancers on iPhone, any flashed status text, clip source) back into the spec.
