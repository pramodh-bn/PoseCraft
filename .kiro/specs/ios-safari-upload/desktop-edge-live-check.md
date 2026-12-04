# Desktop Edge live check (task 3.4)

Code under test: branch `fix/ios-safari-upload`, commit 9948b5b, served by the local Vite dev server on 127.0.0.1 (no build, no `dist`, nothing deployed). Browser: headless Edge through puppeteer-core, one browser at a time, fresh temporary user-data-dir. Clips: `clips/a.mp4` and `clips/b.mp4` (not committed).

## Result: pass

| Check | Result |
|---|---|
| Sample pair ("Try with sample dancers") | Works. Clip A 220 / 220 and Clip B 273 / 273 frames processed. |
| Clip A upload | Status order: "Clip A: opening the video..." then "starting..." then "extracting..." then "reading the dancer, N of 220 frames" then "Clip A (GPU): 220 / 220 frames processed. Missing 0, filled 0, unfilled 0". |
| Clip B upload | Same order, ending "Clip B (GPU): 273 / 273 frames processed. Missing 0, filled 0, unfilled 0". |
| Frame counts vs. before the fix | Same: 220 and 273, also 220 and 273 on the unfixed parent commit 15873b4 (same script, same clips). No error text on either slot. |
| Blend plays | Readout moved from "frame 0 / 403 (paused)" to "frame 59 / 404 (playing)" after Play. |
| Recording | "Recorded as WebM (mashup.webm, 226 KB, 3.4 s)." and "Recording check passed: the file has video and audio." |
| Network | 194 requests, all same-origin GETs with no body, none to clips, `.mp4`, audio or landmark data, none external. The only other method seen was `HEAD` on `/mediapipe/model/pose_landmarker.task` (model availability check, no user data). |
| New failure path | A text file named `fake.mp4` as Clip A: "Clip A: opening the video..." appeared first, then the visible error `Clip A: "fake.mp4" is not a video this browser can read. Choose an MP4 or WebM dance video.` No hang. This is the decode path. The timeout path (iOS-style silence) cannot be produced in desktop Edge and is covered by the fake-video unit tests. |

## Caveats

- Two earlier runs overlapped with other runs of the same script on the same machine. In both, Clip B fell back to CPU ("GPU unavailable: Video seek timed out at 0.00 s") and one recording check failed on duration ("Duration is 3.91 s but 2.14 s was recorded"). The result was still 273 frames. A baseline run on the unfixed commit, itself overlapped, also failed the recording duration check, and its Clip B stayed on GPU. The clean single run above (nothing else running) gave GPU for both clips and a passing recording check. Under heavy CPU contention the new 8 s seek timeout can trip the GPU to CPU fallback on the first seek. This is worth knowing for the iPhone check but did not occur in a clean run.
- The recording duration check is flaky under load in headless Edge on both the unfixed and fixed code. `src/share/recorder.ts` is not changed by the fix.
