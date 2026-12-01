# PoseCraft: blend test (Stage 0)

One question: **does a blend of two dances look like one dance?** Answer it before building anything else.

Time box: 3 hours.

## 1. Record two clips (you, about 15 minutes)

- Two different routines, about 10 seconds each, one dancer.
- Same music tempo for both. Count in, or play a metronome.
- Phone on a stand, camera still, whole body in frame the entire time, feet included.
- Facing the camera, plain background, fitted clothing, good light. Avoid spins and floor work.
- Use only your own footage, or footage from someone who has agreed. Do not commit the clips to the public repo without their consent.
- Save as `clips/a.mp4` and `clips/b.mp4` and add `clips/` to `.gitignore`.

## 2. Paste this into Kiro (spec mode), with this folder open

```
Build a throwaway-quality but working test page for PoseCraft. The only goal is to judge
whether a blend of two dance clips looks like one continuous dance.

Constraints
- Static web app, runs entirely in the browser. No backend, no video upload to any server.
- Pose extraction with MediaPipe Pose Landmarker (@mediapipe/tasks-vision), video mode.
  Do not use OpenPose.
- No video diffusion, no FBX, no avatars, no accounts, no database, no scorecard.

Behaviour
1. Pick two local video files, A and B.
2. Extract pose landmarks at a fixed frame rate from each, with a progress indicator.
   Use world landmarks for the pose and image landmarks for where the hips move on screen.
3. Smooth jitter and fill short detection gaps. Report how many frames had no detection.
4. Play A, B and the blend as stick figures on a canvas.
5. Blend A into B over an adjustable number of seconds:
   - interpolate the direction of each bone, working outward from the hips, with an
     ease-in-out curve, and keep bone lengths fixed (take them from A);
   - do not linearly interpolate joint positions;
   - search the end of A and the start of B for the most similar pose and movement
     speed, and put the transition there. Allow manual adjustment.
6. Controls: play, pause, scrub, transition start and length.

Acceptance checks
- Bone lengths stay constant on every frame of the blend (automated test).
- With A used as both inputs and matching cut points, the blend equals A within a small
  tolerance (automated test).
- No network request carries video or landmark data.

Out of scope: styling, upload polish, deployment. Stop after the acceptance checks pass.
```

## 3. Judge it

Show the blend, without explanation, to one or two people. Ask: "What do you see? Did anything look wrong?"

- **Pass:** they see one dance, or a deliberate change of style. Build PoseCraft.
- **Fail:** limbs flip, feet skate badly, or it reads as a glitch. Try one more pair of calmer clips. If it still fails, change course today.

Write the result and the date here:

> Result:

## If it passes

| By | Deliverable |
|---|---|
| Tue Dec 1, night | Blend test passed |
| Wed Dec 2 | Upload flow, beat-aligned transition, the Frankenstein look, deployed URL |
| Thu Dec 3, midnight | Video under 3 minutes, Kiro write-up, licence, submission sent |
| Fri Dec 4, 2:00 PM PT | Official deadline. Spare time only |

Rules to keep in mind (confirm on kiroween.devpost.com): new work only, public repo with an open-source licence, `/.kiro` at the root and never ignored, working app URL, video under 3 minutes, write-up on how you used Kiro.
