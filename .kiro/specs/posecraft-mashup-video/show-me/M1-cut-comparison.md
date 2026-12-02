# M1 cut comparison (task 2.36, measurable part)

**Status: owner judgement recorded (from the numbers, not by watching). Beat-aware wins 3 of 3. `BEAT_AWARE_DEFAULT` is now `true`.**

## Important caveat: weaker evidence

The owner chose "Reuse the clips I have" instead of supplying new videos. All three pairs are built from the same two committed sample pose files, `public/samples/a.json` and `public/samples/b.json`. They are therefore **not three independent pairs**. This is weaker evidence than three independent pairs for setting the default.

| Pair | Construction |
| --- | --- |
| 1 | A into B: `a.json` then `b.json` (the sample pair) |
| 2 | B into A: roles swapped, `b.json` then `a.json` |
| 3 | A into B with a later cut window: `a.json` without its first third (73 frames dropped, 147 left) and `b.json` without its last third (91 frames dropped, 182 left). Trim made by a throwaway script into the OS temp folder (outside `public/`), then deleted. No trimmed file is committed. |

Trim 3 was chosen because removing the start of A and the end of B moves where the cut windows fall. A side effect: the motion tempo estimate changes on the trimmed files (A 66.0 to 114.0 BPM, B 94.0 to 94.5 BPM), so pair 3 also has a different beat grid, not only a later window.

Command per pair: `npm run compare-cuts -- <poseA.json> <poseB.json>` (script `scripts/compareCuts.mjs`). Every BPM comes from the motion estimate; none is hard-coded. In all three pairs the tempo match fell outside the Speed_Scale_Range 0.85 to 1.15, so both clips stay at scale 1.

BEAT_WEIGHT_RATIO was left at its current value of 0.5. Tuning it was not part of this step.

## Pair 1: A into B (sample pair)

**Tempo**

| Clip | Frames | Source | Clip_BPM | Confidence |
| --- | --- | --- | --- | --- |
| A (a.json) | 220 | motion estimate | 66.0 | 0.69 |
| B (b.json) | 273 | motion estimate | 94.0 | 0.42 |

- Working_BPM: 66.0 (origin fallback, from A)
- Speed_Scale: A 1.000, B 1.000
- Out-of-range fallback: computed scales A 0.712, B 1.000 are outside 0.85 to 1.15, so both clips stay at scale 1
- Beat term active: yes
- BEAT_WEIGHT_RATIO 0.5, BEAT_WEIGHT 0.272
- Beat interval: 27.27 frames (909 ms)

| Cut | Transition_Settings | Pose_Terms | Beat_Phase_Term | Nearest beat A | Nearest beat B |
| --- | --- | --- | --- | --- | --- |
| Current_Cut | Transition_Start 172, Transition_Length 30, B_Start 39 | 0.142 | 0.178 | 55 ms | 243 ms |
| Beat_Aware_Cut | Transition_Start 172, Transition_Length 30, B_Start 42 | 0.155 | 0.118 | 55 ms | 143 ms |
| Bar_Boundary_Cut | Transition_Start 10, Transition_Length 30, B_Start 238 | 0.498 | 0.004 | 0 ms | 7 ms |

- Beat_Aware_Cut differs from the Current_Cut (same start in A, B_Start 3 frames later).
- Bar_Boundary_Cut is printed because the selection fell back to scale 1.

### Owner judgement (pair 1)

- Which cut looks and sounds better (Current or Beat-aware): Beat-aware. Basis: judged by the owner from the numbers, not by watching. The owner did not watch the page.
Beat-aware cut is closer to the beat on B (243 to 143 ms); Pose_Terms 0.142 to 0.155 (about 9 percent worse), inside the 10 percent limit.

How to view: run `npm start`, open the page, press **Try with sample dancers**, then switch the **Cut style** selector between "Current" and "Beat-aware" and play the result.

## Pair 2: B into A (roles swapped)

**Tempo**

| Clip | Frames | Source | Clip_BPM | Confidence |
| --- | --- | --- | --- | --- |
| A (b.json) | 273 | motion estimate | 94.0 | 0.42 |
| B (a.json) | 220 | motion estimate | 66.0 | 0.69 |

- Working_BPM: 66.0 (origin fallback, from B)
- Speed_Scale: A 1.000, B 1.000
- Out-of-range fallback: computed scales A 1.000, B 0.712 are outside 0.85 to 1.15, so both clips stay at scale 1
- Beat term active: yes
- BEAT_WEIGHT_RATIO 0.5, BEAT_WEIGHT 0.354
- Beat interval: 27.27 frames (909 ms)

| Cut | Transition_Settings | Pose_Terms | Beat_Phase_Term | Nearest beat A | Nearest beat B |
| --- | --- | --- | --- | --- | --- |
| Current_Cut | Transition_Start 230, Transition_Length 30, B_Start 9 | 0.193 | 0.228 | 260 ms | 33 ms |
| Beat_Aware_Cut | Transition_Start 236, Transition_Length 30, B_Start 8 | 0.203 | 0.098 | 60 ms | 67 ms |
| Bar_Boundary_Cut | Transition_Start 238, Transition_Length 30, B_Start 10 | 0.498 | 0.006 | 7 ms | 0 ms |

- Beat_Aware_Cut differs from the Current_Cut.

### Owner judgement (pair 2)

- Which cut looks and sounds better (Current or Beat-aware): Beat-aware. Basis: judged by the owner from the numbers, not by watching. The owner did not watch the page.
Beat-aware cut is closer to the beat on A (260 to 60 ms); Pose_Terms 0.193 to 0.203 (about 5 percent worse), inside the 10 percent limit.

How to view: the page has no way to swap the sample slots. The Clip inputs accept video files only, not pose JSON, so the owner cannot load `b.json` into slot A by upload. Options:

1. **Judge pair 2 from the numbers only** (simplest, and what this note assumes unless the owner says otherwise).
2. Optional, local only: temporarily swap the contents of `public/samples/a.json` and `public/samples/b.json` on disk, run `npm start`, press **Try with sample dancers**, and switch **Cut style**. Restore the files afterwards with `git checkout public/samples`. Never commit the swap.

## Pair 3: A into B, later cut window (trimmed)

**Tempo**

| Clip | Frames | Source | Clip_BPM | Confidence |
| --- | --- | --- | --- | --- |
| A (a.json minus first third) | 147 | motion estimate | 114.0 | 0.43 |
| B (b.json minus last third) | 182 | motion estimate | 94.5 | 0.40 |

- Working_BPM: 114.0 (origin fallback, from A)
- Speed_Scale: A 1.000, B 1.000
- Out-of-range fallback: computed scales A 1.000, B 1.206 are outside 0.85 to 1.15, so both clips stay at scale 1
- Beat term active: yes
- BEAT_WEIGHT_RATIO 0.5, BEAT_WEIGHT 0.272
- Beat interval: 15.79 frames (526 ms)

| Cut | Transition_Settings | Pose_Terms | Beat_Phase_Term | Nearest beat A | Nearest beat B |
| --- | --- | --- | --- | --- | --- |
| Current_Cut | Transition_Start 99, Transition_Length 30, B_Start 39 | 0.142 | 0.279 | 9 ms | 262 ms |
| Beat_Aware_Cut | Transition_Start 99, Transition_Length 30, B_Start 42 | 0.155 | 0.176 | 9 ms | 162 ms |
| Bar_Boundary_Cut | Transition_Start 130, Transition_Length 17, B_Start 9 | 1.163 | 0.019 | 11 ms | 8 ms |

- Beat_Aware_Cut differs from the Current_Cut.
- The Bar_Boundary_Cut has a much higher Pose_Term (1.163), so it is a poor pose match here.

### Owner judgement (pair 3)

- Which cut looks and sounds better (Current or Beat-aware): Beat-aware. Basis: judged by the owner from the numbers, not by watching. The owner did not watch the page.
Beat-aware cut is closer to the beat on B (262 to 162 ms); Pose_Terms 0.142 to 0.155 (about 9 percent worse), inside the 10 percent limit.

How to view: the trimmed pose files were deleted and are not in the repo, and the page cannot load pose JSON by upload. **Pair 3 is judged from the numbers only**, unless the owner asks for the trim to be regenerated for a local, uncommitted swap into `public/samples` as in pair 2 option 2.

## Summary of the numbers

| Pair | Cut | Pose_Terms | Beat_Phase_Term | Nearest beat A / B |
| --- | --- | --- | --- | --- |
| 1 A into B | Current | 0.142 | 0.178 | 55 / 243 ms |
| 1 A into B | Beat-aware | 0.155 | 0.118 | 55 / 143 ms |
| 2 B into A | Current | 0.193 | 0.228 | 260 / 33 ms |
| 2 B into A | Beat-aware | 0.203 | 0.098 | 60 / 67 ms |
| 3 trimmed | Current | 0.142 | 0.279 | 9 / 262 ms |
| 3 trimmed | Beat-aware | 0.155 | 0.176 | 9 / 162 ms |

In every pair the Beat_Aware_Cut lowers the Beat_Phase_Term (0.060, 0.130 and 0.103 lower) at a small Pose_Terms cost (+0.013, +0.010, +0.013). That is the expected trade-off. Which one looks and sounds better is for the owner to decide.

## Done-when rule and default

Rule from task 2.36: if the Beat_Aware_Cut is judged better on at least 2 of 3 pairs, set `BEAT_AWARE_DEFAULT` to true. Otherwise set it to false and keep the Beat_Aware_Cut as an option.

- Judgements recorded: 3 of 3, all Beat-aware, judged by the owner from the numbers, not by watching.
- **Result: Beat-aware wins 3 of 3, so `BEAT_AWARE_DEFAULT` is `true` (set in `src/extract/beatPhase.ts`).** The pairs are not independent (see the caveat), so this is weaker evidence than three independent pairs.
- Consistency: with a beat term active, the proposed cut, the Cut style selector initial value and "Restore proposed" all give the Beat_Aware_Cut. With no tempo source the Current_Cut is kept.
- Final BEAT_WEIGHT_RATIO: 0.5. It was not tuned.
