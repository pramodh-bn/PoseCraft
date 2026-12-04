# M6 UX review (task 9.9)

Primary user: an aspiring TikTok creator who wants to try a transition between two routines in seconds. Screenshots are in `show-me/ux/` (`before-*.png`, `after-*.png`, named `<state>-<width>`; `*-fold-*` is the first screen without scrolling). `show-me/ux/capture.mjs <before|after>` retakes them in headless Edge. Measured numbers are in `before-metrics.json` and `after-metrics.json`.

## Ranked critique (before)

1. **First run was unclear.** The page was titled "PoseCraft Blend Test Page" and gave no purpose. "Try with sample dancers" was the same blue as the file buttons and sat below them (`before-empty-fold-1366.png`). Nothing said what the app does, that the clips stay on the device, or what Clip A and Clip B mean.
2. **No visual hierarchy.** Play was the same small blue button as Set, x2, Tap and Reset. Eleven panels and headings looked alike. The page ran 2909 px (1366), 2971 px (1920) and 4769 px (390). The sticky playback bar held nine controls and wrapped to two or three rows (`before-sample-1366.png`, `before-playing-390.png`).
3. **Internal jargon shown to users.** Examples: Transition_Window, Transition_Start, Transition_Length, B_Start, Pose_Terms, Beat_Phase_Term, Working BPM, Working_BPM, Clip BPM, Speed scale A/B, Total scaling, Derived from, "Chosen", "Accent kicks on the dancer's movement accents".
4. **Advanced controls were always open.** The tempo panel (tap, BPM field, source, offset, audio file for each clip, plus the pair block) and the cut numbers filled the screen.
5. **Grouping.** Playback, view switch, follow camera, figure style and notes were mixed in one row. The audio panel had two rows of unrelated fields. The Pair block showed six facts where two matter.
6. **Mobile (390 px).** The three views shrank to a 120 px minimum and wrapped. Tap targets were 13 to 27 px high. Fields in the tempo rows overflowed.
7. **Contrast and targets.** White on the blue `#4a90e2` was about 3.3:1. 21 visible controls were under 32 px high or wide (checkboxes were 13 px, the scrub bar 14 px).
8. **Feedback and errors.** The upload error read "could not decode video file" and gave no next step. A model start failure printed the internal name "Pose_Landmarker". `#global-status` had no alert role. The pair warning and the long fallback explanation said the same thing twice.
9. **Keyboard and focus.** Focus rings existed on some panels only. Tab order put the sample button after both file inputs. There was no skip link.

## What I changed

Only `index.html`, `src/styles.css`, markup and text in `src/ui/blendPage.ts`, `audioPanel.ts`, `sharePanel.ts`, `tempoPanel.ts`, and the error text in `src/main.ts`. No element id was changed or removed.

- **Header and first action:** title "PoseCraft", a one-line purpose, a large white **Try with sample dancers** button first in the loader with the hint "New here? Start with the sample pair", Clip A/B captions, and "Your videos stay on your device. Nothing is uploaded."
- **Groups:** Load, Watch (view options, views, play and scrub), Tempo, Sound, Share, Fine-tune the cut. A jump bar (Watch, Tempo, Sound, Share) shortens the scroll. The sticky bar now holds only Play, Pause, the frame readout and the scrub slider. View switch, figure style and Follow camera moved above the views.
- **Collapsed details:** "Fix the tempo by hand" per clip (opens by itself on a low-confidence tempo, so the warning still points at visible controls), "Tempo details and hand controls", "Use your own music", "Cut numbers (frames)".
- **Plain words, precise terms in tooltips** (the title attribute): Found by / Tempo / How sure; Beat tempo (Working_BPM); Set by; Clip A speed, Clip B speed, Total speed change, Taken from; Blend starts at frame (Transition_Start); Blend lasts (Transition_Length); Clip B picks up at frame (B_Start); "pose match" and "beat match" in the cut report; Sound to play; "Extra kick on the dancer's big moves"; Your track for Clip A/B. `#settings-readout` keeps the precise terms because `scripts/showMeScreenshot.mjs` parses it, and it now sits inside the collapsed section.
- **Spooky description** is exactly "Spooky: a generated gothic organ piece with pumping bass and heavy drums." (markup and `BEAT_NOTE`).
- **Messages:** decode error now says the file is not a video the browser can read and suggests MP4 or WebM. The no-dancer and model-start messages avoid internal names. `#global-status` has `role="alert"`. The duplicate pair warning is hidden when the fuller explanation shows. The short-clip message is unchanged because a test pins it.
- **Look:** primary button style, one button height (36 px, 44 px for primary), blue darkened to `#2f6fc4` (white text about 5:1), muted text lightened, 18 px checkboxes, a thicker scrub bar and thumb, a global `:focus-visible` ring, a skip link, reduced-motion rule.
- **Mobile:** Clip A and B views side by side and the blend full width, full-width primary button, stacked tempo facts, wrapping tempo rows.

## Before and after

| State | Before | After |
| --- | --- | --- |
| Empty, 1366 | `before-empty-fold-1366.png` | `after-empty-fold-1366.png` |
| Empty, 1920 / 390 | `before-empty-fold-1920.png`, `before-empty-fold-390.png` | `after-empty-fold-1920.png`, `after-empty-fold-390.png` |
| Sample loaded, 1366 | `before-sample-1366.png` | `after-sample-1366.png` |
| Sample loaded, 1920 / 390 | `before-sample-1920.png`, `before-sample-390.png` | `after-sample-1920.png`, `after-sample-390.png` |
| First screen after load, 390 | `before-sample-fold-390.png` | `after-sample-fold-390.png` |
| Playing | `before-playing-{1366,1920,390}.png` | `after-playing-{1366,1920,390}.png` |
| Compare cuts | `before-compare-{1366,1920,390}.png` | `after-compare-{1366,1920,390}.png` |
| Figure styles | `before-figure-{skeleton,frankenstein,stick}-{1366,1920,390}.png` | `after-figure-{skeleton,frankenstein,stick}-{1366,1920,390}.png` |
| Share before recording | `before-share-before-{1366,1920,390}.png` | `after-share-before-{1366,1920,390}.png` |
| Share while recording | `before-share-recording-{1366,1920,390}.png` | `after-share-recording-{1366,1920,390}.png` |
| Error (text file named .mp4) | `before-error-{1366,1920,390}.png` | `after-error-{1366,1920,390}.png` |

| Measure (sample pair loaded) | Before | After |
| --- | --- | --- |
| Page height 1366 / 1920 / 390 | 2909 / 2971 / 4769 px | 3213 / 3275 / 5277 px |
| Visible controls under 32 px | 21 | 9 |
| Visible jargon headings or labels | 14 | 0 outside tooltips and the collapsed cut numbers |
| Contrast of white on blue buttons | about 3.3:1 | about 5:1 |

The pages are longer because spacing, headings and the jump bar were added and the collapsed sections still take a row each. The extra length is mostly closed sections, not content.

"Extracting" was not captured. Sample clips skip extraction and no test video is checked in, so that state needs a real upload.

## Not fixed

- **Length on a phone (about 5300 px).** Fixing it needs a tabbed layout or a different flow, which is a behaviour change.
- **After loading on 390 px**, the user must scroll past the loader to see the dancers. Collapsing the loader after load would change behaviour.
- **View sizes** are computed in `blendPage.ts` logic (a 120 px minimum). I only overrode the size with CSS on narrow screens.
- **Jargon in messages built outside the allowed files:** the tap-tempo messages in `src/tempo/*` ("Working BPM"), the long fallback explanation (pinned by tests and mentions 0.85x to 1.15x), and the low-confidence text. The "Record window" readout text is pinned by `finalWiring`.
- **Remaining small targets (9 under 32 px):** the 18 px checkboxes and radio buttons (their labels are clickable, so the real target is larger), and the 28 px range sliders (scrub, volume, the two beat shifts).
- **Keyboard order** now follows reading order, but I did not add a Space shortcut for Play. The tooltips say "(Space)", and I did not check whether the shortcut exists.
- **Contrast** was checked by value, not with a tool, for the warning and info message colours.
- **Compare cuts** labels on the canvases ("Plain", "Beat-aware") are drawn inside the canvas by figure code I could not edit.

## Test changes

- `test/finalWiring.test.ts`, one line: the Spooky description assertion now expects the new owner-specified text. No other test text changed.
