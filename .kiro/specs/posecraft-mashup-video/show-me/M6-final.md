# M6 show-me check: final release (task 9.7)

Branch `feature/mashup-final-polish`. Screenshots are in `show-me/ux/` and start with `final-`. They come from the sample pair and generated sound only. No video, no owner clip and no music is committed. Retake them with `node .kiro/specs/posecraft-mashup-video/show-me/ux/capture4.mjs` while `npm start` runs.

![Three views mid-transition, record box and play bar](ux/final-skeleton-mid-1366.png)

## What changed for the user, and how to check each change

| Change | How to check it |
| --- | --- |
| **Smoother movement.** Poses are drawn between the sampled frames at the screen refresh rate. Paused and scrubbing still show the exact sampled pose. | Press Play on the sample pair and watch the dancers. Pause and drag the slider: the figure steps frame by frame, and the readout shows `frame N / 402`. |
| **Spooky beat is the default.** It is now a gloomier generated organ piece (minor and diminished chords, a tolling bell, a dissonant high pad, a muffled organ, a 4 s reverb). Classic is kept. | Press Play with sound. Open **More options**, then **Sound**, and switch **Beat style** between Spooky and Classic. |
| **Recording is centred on the cut.** It starts 10 s before the cut (or at 0) and runs up to 20 s. The sample pair is shorter than 20 s, so it records all 13.4 s. | **More options**, then **Recording options**, shows the record window and how many seconds fall before and after the cut. |
| **Record from here.** Records up to 20 s from the current position. | Scrub to a point, open **Recording options**, press **Record from here**. |
| **Faster extraction on the GPU, with CPU fallback.** The page says which one is in use, and why if it fell back. | Load your own video and read the status line under the clip. |
| **Long clips are trimmed.** Clip A keeps its last 15 s and Clip B its first 15 s. | Load a video longer than 15 s: the note under the clip names the kept seconds. The sample clips say "Sample clip, not trimmed". |
| **Fuller hands and feet on the Skeleton.** Five fingers and five toes are drawn on the figure. They are drawn, not tracked, and do not move on their own. The page says so. | Pick **Figure: Skeleton** and look at the hands and feet in the screenshot above. |
| **Page layout and look.** More options is closed by default. **Record and download** sits under the views. **Swap A and B** is between the clip cards. The page uses the dark style from the owner's mockup. | Load the sample pair. Compare `final-sample-fold-1366.png` and `final-sample-fold-390.png`. |

## Numbers

All measured on this machine in headless Edge.

- **Tempo, sample pair:** Clip A 66.0 BPM (confidence 0.69), Clip B 94.0 BPM (confidence 0.42). The pair cannot be matched inside the speed range 0.85 to 1.15, so the page falls back to Clip A's tempo at scale 1. The generated beat plays at 66.0 BPM and the cut is A 172 frames, 30-frame blend, B 42 frames.
- **Spooky beat level:** peak 0.679 (about -3.4 dBFS) in an 8-bar offline render, under the limit of 0.891 (-1 dBFS). RMS 0.23. The same peak at 120 BPM.
- **Spooky kick timing:** the largest gap between a scheduled kick and the rendered kick onset is 0.054 ms at 66.5 BPM (32 kicks) and 0.023 ms at 120 BPM (32 kicks). The limit is 1 ms. The offline script (`scripts/renderSpookyWav.mjs`) estimates 66.5 BPM from the sample poses, while the page shows 66.0. The timing result does not depend on the exact BPM.
- **Recording:** the page reports "Recording at 60 frames per second". The recorded sample pair came out as `mashup.webm`, 729 KB, 13.4 s, and the page check says "Recording check passed: the file has video and audio." The recorder falls back through 30, 25, 20 and 15 fps only if the browser rejects 60.
- **Trimmed clip frame counts:** the sample clips are not trimmed (A 220 frames, B 273). A longer video is cut to at most 451 frames (15 s at 30 fps plus 1). I did not run a long video through the page, so 451 is the limit from the code, not a measured count.
- **GPU against CPU** (`scripts/compareDelegates.mjs`, first 6 s of the local `clips/a.mp4`, 180 frames): landmarks are within tolerance (mean 2D difference 0.0049 against 0.01, 95th percentile 0.0100 against 0.03, mean world difference 0.0128 m against 0.03 m). Tempo is 66.5 BPM on GPU and 66.0 on CPU, a 0.76 % difference against 3 %. **The GPU run was slower here:** 216 ms per frame on GPU against 162 ms on CPU. This machine's GPU is integrated, and the CPU run came second, so treat it as one noisy reading. Do not promise a speed-up from it. The owner's machine may differ.
- **RTMW spike** (`spikes/rtmw.md`): keep MediaPipe. RTMW has no depth, is much slower and needs a 229 MB model.
- **Network:** the capture run logged no request outside `localhost:5173`. The GPU comparison reported 0 requests to other origins.

## Items cut

None of the final-release items was cut. Trimming and the drawn hands and feet were the first candidates in the cut order, and both were built. Real finger tracking is not included: the fingers and toes are drawn only.

## Known open items

- **Record button at 390 px:** after loading, the Record button sits one scroll below the fold, by about 12 px. Fixing it needs smaller views on phones.
- **Light canvas backgrounds:** the three canvases draw a light background (`#fafafa`) inside the dark stage cards. The drawing code owns that colour and I did not change it.
- **GPU gave no speed-up** in my one test (see above).
- **Trimming** was not tried on a long video in this check.
- Earlier UX notes in [M6-ux-review.md](M6-ux-review.md) still apply (page length on a phone, a few small controls).

## Owner checks still needed

1. **Listen** to the gloomier Spooky beat and to Classic, and say whether Spooky sounds scary. (You approved it earlier. A final listen on the live site is still needed.)
2. **Look at smoothness:** play the blend and the cut and say whether the movement looks smooth.
3. **Make a recording on the live site** after deploy, and check that the downloaded file plays with picture and sound.
4. **Try one long video** (over 15 s) to see the trim note and the delegate line.

## Screenshots

- `ux/final-empty-1366.png`, `ux/final-empty-390.png`: first screen.
- `ux/final-sample-fold-1366.png`, `ux/final-sample-fold-390.png`: sample pair loaded, first screen.
- `ux/final-skeleton-mid-1366.png`, `ux/final-skeleton-mid-390.png`: mid-transition with drawn hands and feet.
- `ux/final-more-open-1366.png`, `ux/final-more-open-390.png`: More options open (Spooky, record window readout, 60 fps line).
- `ux/final-recorded-1366.png`: after a recording, with the Download link.
