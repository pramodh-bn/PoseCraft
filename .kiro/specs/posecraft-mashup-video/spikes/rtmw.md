# RTMW spike report (task 8.1)

Throwaway spike. Code is on branch `spike/rtmw` (worktree `posecraft-spike-rtmw`), never merged. Nothing was uploaded: the driver logs any request that leaves localhost and none occurred. Clips were read from the main checkout only. Intermediate keypoints stay in the git-ignored `spike-cache/` of the worktree. The one image, `rtmw-compare.png`, holds skeletons only (no video pixels, no face points).

## Recommendation

**Do not adopt now. Revisit after judging, as a hands-and-feet add-on only, offline.**

- RTMW gives fingers and toes that look plausible and body joints that agree with MediaPipe (mean 21 px on 720x1280 frames, 8.7% of torso length). It had no left/right swaps and no collapse in the turn.
- It gives no 3D. PoseCraft's depth cue, facing cue, world-space bone lengths and the Blender all use world x, y, z, so RTMW cannot replace MediaPipe. It can only run next to it.
- It is 5 to 10 times slower than MediaPipe in the browser (WebGPU about 1.2 s per frame on this machine's Intel integrated GPU, wasm about 4.5 s). It adds a 229 MB model download and a licence question (below).
- Finger data has no consumer in the current skeleton (17 joints, no fingers), so the visible gain today is zero. Fingers and toes only matter if the figure gains hands and feet.

## Setup

- Model: `rtmw-dw-x-l_simcc-cocktail14_270e-384x288_20231122` (called RTMW-l in the MMPose table, 70.1 whole-body AP). Official MMPose ONNX SDK zip from `https://download.openmmlab.com/mmpose/v1/projects/rtmw/onnx_sdk/rtmw-dw-x-l_simcc-cocktail14_270e-384x288_20231122.zip`. The URL is the one rtmlib uses for its "performance" preset.
- Files: `end2end.onnx` 229,320,930 bytes (zip 213,433,855 bytes). Input `[1,3,384,288]` (height 384, width 288), RGB, mean 123.675/116.28/103.53, std 58.395/57.12/57.375. Outputs `simcc_x [1,133,576]` and `simcc_y [1,133,768]`, split ratio 2. Keypoints: 17 body, 6 feet (17 to 22), 68 face (23 to 90), 21 per hand (91 to 132).
- Licence: the MMPose repository is Apache 2.0 (its `LICENSE`). The weights come with no separate licence text. The model was trained on 14 public datasets (for example InterHand2.6M, UBody, Halpe, AI Challenger, Human-Art), and those datasets have their own terms. I did not review them. **Confirm the dataset terms before any shipping use.** The code licence passes the "Apache 2.0 or similar" test. The weights' status is unverified.
- Detector: none. For the spike, the person box comes from the MediaPipe image landmarks (min and max of all 33 points), widened to the 288:384 aspect and padded by 1.25, as MMPose does. A production RTMW path would still need MediaPipe (or a YOLOX-m of about 100 MB) for this box. The cost of that box is not in the RTMW timings below.
- Runtime: onnxruntime-web 1.31.1, `onnxruntime-web/webgpu` bundle, headless Edge driven by puppeteer-core, served by Vite with COOP/COEP headers so wasm threads work. WebGPU adapter: Intel Gen-12LP (integrated). Wasm used up to 4 threads.
- Sampling: seek to `i/30` s as `poseExtractor.ts` does. Clip B has 273 frames (720x1280), Clip A has 220.
- MediaPipe: the pose landmarker from the repo, VIDEO mode, CPU and GPU delegates, same frames.
- Score scale: the SimCC score is the mean of the x and y peak values and is not a probability. Typical values are 2 to 7. A 0.3 threshold (the MMPose default) passes nearly everything, so I also report shares above 2 and above 4.
- Scripts on the spike branch: `spike.html`, `src/spike/rtmwSpike.ts`, `scripts/spikeRtmw.mjs`, `scripts/spikeAnalyze.mjs`, `scripts/spikeImage.mjs`.

## Speed (Clip B, 273 frames, per frame, headless Edge)

The machine was noisy: the same pass gave 200 ms and 400 ms for MediaPipe CPU on different runs. Treat these as ranges.

| Pipeline | Per-frame inference | Notes |
| --- | --- | --- |
| MediaPipe CPU | median 200 to 402 ms | full clip 67 s wall (seeks included) |
| MediaPipe GPU delegate | median 109 to 169 ms | full clip about 45 to 100 s |
| RTMW-l 384x288, WebGPU | median 1,238 ms (p95 1,667) in the cleanest run, 1,970 ms in a busier run | plus about 60 ms preprocessing (canvas crop and normalise). Session load 11 s. First run 26 to 34 s (shader compile). Full clip about 5.6 to 11 min |
| RTMW-l, wasm (4 threads) | median 4,470 ms, mean 5,896, p95 16,714 | full 273 frames took 28 min. Session load 60 s |

MediaPipe's numbers are far above its usual 20 to 30 ms. That points to headless Edge on this machine, not to the library. The ratio of RTMW to MediaPipe is the useful number: about 6 to 12 times slower on WebGPU, about 20 times slower on wasm.

## Findings (Clip B unless stated)

Body agreement with MediaPipe image landmarks at 17 shared joints (13 body, 2 heels, 2 toes), in pixels on 720x1280 frames:

| Window | Mean | Median | p95 | Share of torso length |
| --- | --- | --- | --- | --- |
| all 273 frames | 21.3 | 15.2 | 58.3 | 8.7% |
| turn, frames 81 to 117 | 24.1 | 19.1 | 53.8 | 9.8% |
| running man, frames 132 to 216 | 13.2 | 11.7 | 28.1 | 5.8% |

Worst joints in the turn: left wrist 48 px, left elbow 36 px. The two models also disagree most there, so the gap does not say which one is right.

Per-frame speed of shared joints (px per frame, all frames): mean 17.3 (MediaPipe) vs 17.0 (RTMW), p95 50.9 vs 46.5, max 261 vs 162. Second-difference jitter, mean: 14.7 vs 11.9, and in the running man 9.0 vs 7.0. RTMW is a little smoother on the body and has no 261 px jump. Toes are not smoother: RTMW big-toe p95 jitter is 74.5 px against 48.2 for MediaPipe's foot-index point over the whole clip. In the running man RTMW toes are smoother (mean 6.9 vs 10.7 px).

Confidence (raw SimCC score, mean, share above 0.3, share above 4):

| Group | All frames | Turn | Running man |
| --- | --- | --- | --- |
| body (17) | 4.76, 99.8%, 66% | 4.40, 99%, 63% | 5.03, 100%, 76% |
| toes (4) | 5.35, 100%, 91% | 5.51, 100%, 93% | 5.79, 100%, 99% |
| heels (2) | 4.92, 100%, 85% | 5.40, 100%, 100% | 4.97, 100%, 94% |
| left hand (21) | 4.51, 97%, 66% | 4.35, 94%, 65% | 4.76, 99.9%, 72% |
| right hand (21) | 4.58, 96%, 68% | 4.47, 95%, 64% | 4.94, 99.9%, 76% |
| fingertips (10) | 4.20, 96%, 53% | 4.11, 93%, 54% | 4.57, 99.6%, 63% |

Clip A looks the same or better (hands 5.5 mean, fingertips 5.3, 98 to 100% above 0.3). Fingers and toes score about as high as the body. Scores drop only slightly in the turn, and the lowest hand scores (10th percentile 2.3) are in the turn. MediaPipe visibility for its 17 shared joints averages 0.89 (0.85 in the turn). Neither tracker lost a frame.

Left/right swaps: none. Checked three ways (each model against its own previous frame, and RTMW against MediaPipe at the same frame), at two strictness levels (cross-labelling cost under 0.6 and under 1.0 times the straight cost), for all frames and for both windows, on both clips. This is a body-limb test. I did not test finger-to-finger identity.

Turn (frames 81 to 117): RTMW body score stays at 3.8 to 5.1, with a small dip around frames 84 and 111 to 114. Its body extent stays within 1.0 to 1.35 times MediaPipe's, so there is no collapse. Hand score dips to 2.8 near frames 78 to 81 and 114 and recovers to 5.5 mid-turn. Body disagreement with MediaPipe peaks at 41 px at frame 114.

Finger plausibility in the running man (frames 132 to 216), judged by numbers and by the image:

- Hand span is 0.62 (left) and 0.68 (right) of forearm length on average, with a maximum of 1.6 and 1.0. That is the expected size.
- Bone lengths vary frame to frame: coefficient of variation 0.49 (left) and 0.32 (right), partly from foreshortening. Fingertip motion relative to the wrist is 0.12 and 0.10 forearm lengths per frame. Fingers are moderately stable here, noisier than a real finger would be.
- Across the whole clip, fingers are worse: the hand span reaches 3.3 forearm lengths, and the left hand's bone-length CV is 1.1. Some frames have exploded hands. The turn has the worst of it (left span p95 2.8).
- The image (frames 60, 99, 150, 190) shows readable hand shapes at 99, 150 and 190, with the fingers fanned and the thumb distinct. At frame 60, where the arm is down and edge-on, the hands are small clusters that overlap each other, and the left forearm is offset from MediaPipe's.
- Hand wrist keypoint sits 12 to 14 px from the RTMW body wrist on average (15 px at worst in the turn).

Frame 60 (before the turn) also shows RTMW's left arm well away from MediaPipe's, so the arm in that pose is ambiguous for at least one of the trackers.

## What is lost without 3D

RTMW-l returns image-plane x and y only. PoseCraft's pipeline uses MediaPipe world landmarks (metres, hip-centred) in `buildPoseFrame`: the depth cue, the facing cue, world-space bone lengths (Reference_Lengths) and the Blender all use x, y, z. With RTMW only, every one of those would have to change, and bone lengths would no longer be constant in 2D under foreshortening. That is not a drop-in swap.

Options:

1. **Keep MediaPipe for the body (3D), add RTMW only for hands and feet.** Needs both models per frame, MediaPipe's box feeds RTMW, and the two skeletons need aligning. Fingers then need a 2D-to-3D rule (for example, place them in the forearm's plane). Out of scope for the figure as it stands.
2. **Lift RTMW 2D to 3D.** Out of scope. A search result lists an RTMW3D-X whole-body 3D model in the `rtmlib-ts` browser port. I did not test it, so its quality, size and licence are unknown. That is the only route that might remove MediaPipe.

## Effort estimate

- Hands-and-feet add-on, offline (a Node/browser step like `export-samples` that writes finger and toe tracks next to each Sample_Clip): about 3 to 4 days. Covers box passing, the 2D keypoint format, fingers in the sample JSON, tests, a model-fetch script and the licence review. Needs a figure that draws fingers before it pays off.
- In-app live use: not worth it at 1.2 s per frame on WebGPU, plus a 229 MB model and a 60 s load.
- A full replacement including 3D: weeks, plus a model evaluation. Not recommended.

## Time box

Passes ran longer than planned. The 28-minute wasm run and a stray earlier run overlapping the first timing runs used most of the overrun. Timing numbers were re-measured in a second run, so they are usable, but not on a quiet machine.
