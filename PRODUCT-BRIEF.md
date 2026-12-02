# PoseCraft: product brief for Kiro (Dec 1, 2026)

Source document for spec-driven development. Read it fully, then create the spec described in section 9. Do not write code until the requirements are reviewed.

## 1. One line

Upload two dance clips and get a short, beat-matched video of a patchwork "Frankenstein" figure dancing from one clip into the other, with music, ready to download and share.

## 2. Where the project stands (verified in the repo, Dec 1)

Already built under `.kiro/specs/posecraft-blend-test-page/` (Requirements 1 to 17, Stage 1 tasks done):

- Browser-only static app: TypeScript, Vite, `@mediapipe/tasks-vision`. No backend.
- Load two local videos, extract pose at a fixed frame rate, smooth and fill gaps, build a skeleton from MediaPipe landmarks.
- Blend A into B by bone direction (ease-in-out, bone lengths fixed from A), with hip-motion mapping.
- `Cut_Point_Search` (`src/extract/cutPointSearch.ts`) finds the join point; manual adjustment exists.
- Stick-figure playback, scrub, follow camera.
- "Try with sample dancers" loads `public/samples/a.json` and `b.json` through the same clip pipeline.
- Deployment workflow for GitHub Pages (Requirement 17). Not yet verified at a live URL.
- Open: task 8 (the "page works" checkpoint). Stage 2 property tests (Requirements 11 to 15, task 9) are optional and stay optional.

Do not change the existing spec, its requirement numbers or its task numbers. The new work is a new spec.

## 3. Product

Users: short-form dance creators and choreographers who want to try a transition between two routines in seconds. The write-up should name one of these as the primary user.

Core loop: load two clips (or click the sample pair), see the blend as a Frankenstein figure, hear the music move from A to B on the beat, download a short clip.

## 4. Hard constraints

1. Everything runs in the browser. Static site only. No server, no accounts, no database.
2. No network request may carry video, audio or landmark data. The existing test for this must keep passing.
3. Sample dancers work in one click. Sample audio is the generated backing beat (original, synthesised in the browser) unless the owner supplies audio they own. No copyrighted music anywhere in the repo, the demo or the samples.
4. Original design. The figure must not copy any studio's film character (no flat head, no neck bolts as a brand look). A generic patchwork or stitched-together style.
5. The judged app must stay unchanged and free to test through Jan 29, 2027. Any later work (including the separate Relate project) goes in a different repo or branch and URL.
6. `/.kiro` stays at the repo root and is never added to `.gitignore`.
7. Keyboard-operable controls and visible messages for every failure (audio decode, unsupported format, recording failure).

## 5. Stages (build in this order)

Each stage ends with a show-me check: a screenshot or short recording and a plain-English note on what was built and what was decided. A stage is not done because tests pass.

### Stage M1: Beat alignment
- Owner decision (Dec 1): the beat is generated from the dancer's moves. Motion is the primary tempo source for the generated beat, so the sample pair and any clip without audio get a beat that follows the movement. Clip audio, when present, is an alternative the user can choose.
- Estimate tempo and beat times for each clip using this chain, in order. Say on screen which source was used and how confident it is:
  1. Motion-based estimate (default): find the periodic rhythm in the skeleton's joint speed (for example peaks and slowdowns of hip, knee and wrist speed) and derive BPM, beat times and accent points. Label it as an estimate. Choose the method in the design phase after a spike on the sample clips.
  2. Audio beat detection, if the clip has a usable audio track and the user selects it, or if the motion estimate has low confidence and audio is available.
  3. Manual tempo: a tap-tempo button or a BPM field, plus the beat-offset control.
  4. No beat term: keep the current cut and say so.
- The beat always comes from the clip or the user. Never invent a tempo that contradicts the dancer.
- Add a beat-phase term to the cut-point score so the transition lands on a beat.
- Scale clip B's playback speed by BPM_A / BPM_B, limited to 0.85x to 1.15x. Outside that range, show a warning and offer a bar-boundary cut instead.
- x2 and /2 tempo toggle for half-time and double-time errors. Manual beat-offset control.
- If a clip's audio cannot be decoded, also accept a separate audio file before falling back to the motion-based estimate.
- Choose the beat library in the design phase after a spike on the sample clips, comparing `web-audio-beat-detector` and `@audio/beat`. Record the choice and the reason.
- Done when: on at least 3 clip pairs, the beat-aware cut is compared with the current cut and the better one is the default.

### Stage M2: Frankenstein figure and comparison view
- Draw a stitched patchwork figure on the canvas from the same skeleton data (visible seams and stitches, mismatched limb panels). Toggle back to the plain stick figure.
- Comparison view of the same clip pair three ways: hard cut, plain interpolation, beat-aware blend.
- Done when: all three views play in sync from one control.

### Stage M3: Audio crossfade
- Audio source options: the clips' own audio, an uploaded track, or a generated backing beat. The user picks one.
- Generated backing beat: a simple drum loop (kick, clap, hi-hat) synthesised in the browser with the Web Audio API at the working BPM. Original, no samples, no recordings, no vocals. It is basic by design and the UI should not oversell it. It is the default for the sample pair and for any clip without audio. Its tempo comes from the dancer's motion estimate, and its accents (for example kick hits) may be placed on the clip's detected movement accents. Beats are generated from the moves, never from an external track.
- With clip audio or an uploaded track: play A's audio, crossfade to B's audio at the transition, with B tempo-matched at the cut. A simple crossfade, not a full mix.
- With the generated beat: the loop follows A's tempo and ramps to B's tempo across the transition (within the 0.85x to 1.15x limit).
- Done when: a listener hears no jump in the beat at the cut on the sample pair, with both the generated beat and a clip-audio source.

### Stage M4: Share video
- Record the canvas and the audio into a downloadable clip with `MediaRecorder`, up to 20 seconds, with progress.
- Report the format the browser produced (WebM, or MP4 if supported). If recording is unsupported, say so and hide the button.
- Done when: the clip contains video and audio and plays in a clean browser profile.

### Stage M5: Packaging
- The MIT `LICENSE` is already on `main` (done). README with setup steps (`npm install`, `npm run fetch-model`, `npm start`, and a short note on how Kiro was used), working GitHub Pages URL checked in a clean browser, merge to `main`, tag the submission.
- Close task 8 of the existing spec.

## 6. Cut order if time runs short

1. Share video (M4)
2. Placing beat accents on detected movement accents (keep the plain tempo-driven loop)
3. Comparison view (part of M2)
4. Audio beat detection and audio crossfade between clip audio (M3; the motion-driven generated beat stays)
Never cut the motion-based tempo estimate, manual tempo, the generated beat, or the Frankenstein figure.

## 7. Out of scope (do not add)

Video diffusion or any GPU render, FBX or MP4 export beyond M4, avatars, OpenPose, accounts, a database, a backend, a scorecard, Napster, and the Relate graph-memory work. These are decided; do not reopen them.

## 8. Acceptance checks to keep or add

- With A used as both inputs and matching cut points, the blend equals A within tolerance (existing).
- Bone lengths stay constant on every blend frame (existing).
- Tempo scaling never leaves 0.85x to 1.15x; out-of-range pairs show a warning.
- Every clip ends with a stated tempo source (motion estimate, audio, manual, or none) and the UI shows it.
- On the sample pair, the motion-based estimate lands within a stated tolerance of a hand-counted tempo. Record the hand count in the spec.
- The generated beat plays at the working BPM within a stated tolerance, and contains no external audio samples.
- The beat-aware cut does not worsen the pose terms of the cut score by more than a tolerance stated in the requirements.
- No network request carries video, audio or landmark data (existing).
- The recorded clip contains both video and audio.

## 9. What to do now

1. Create a new spec named `posecraft-mashup-video`. Start with requirements only, in EARS style, numbered so existing ids are unaffected.
2. Group requirements by stage M1 to M5 and mark each requirement with its stage.
3. List open questions at the end for the owner to answer.
4. Stop for review. Do not write the design or tasks until the requirements are approved. Then write the design, then the tasks, then build in stage order.
5. Use steering and hooks where they help, and keep specs in `.kiro`. The Kiro write-up is a scored deliverable.

## 10. Open items for the owner (do not guess)

Decided by the owner on Dec 1:
- Category: Frankenstein. Present the app as a chimera of three stitched technologies: pose extraction, motion blending, and a beat generated from the moves.
- Licence: MIT. Done: `LICENSE` is on `main` of the public repo `pramodh-bn/PoseCraft` and GitHub detects it as MIT (checked Dec 1).
- Beat: generated from the dancer's moves (see M1 and M3).

Still open:
- Primary user to name in the write-up.

## 11. Deadlines

Personal deadline Dec 3 midnight. Official close Fri Dec 4, 2:00 PM PT, with no changes after it. Required at submission: public app URL, public repo with the licence visible in About, `/.kiro` at the root, description, Kiro write-up, public YouTube video under 3 minutes.
