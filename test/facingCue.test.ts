// Facing cue tests (mashup-video task 7.4; Requirement 43.2, the back of the skull when the dancer turns away).
// computeFacing decides whether the back is toward the camera, with hysteresis so a figure that is side-on
// does not flicker between front and back. Checked on the turn of Clip B and on synthetic sequences.
import { describe, expect, it } from 'vitest';
import type { PoseFrame } from '../src/blend/types';
import { computeFacing, facingScoreOf, FACING_AWAY_BELOW, FACING_TOWARD_ABOVE } from '../src/ui/projection';
import { baseFrame, clipA, clipB, syntheticClip } from './figureFixtures';

/** A pose whose shoulder and hip lines vote `v` (+1 front, -1 back, 0 side-on) and whose nose vote is 0, so the score is 0.75 * v. */
function facingPose(v: number): PoseFrame {
  const f = baseFrame();
  const dx = -v; // a figure that faces the camera has its right shoulder at smaller x than its left
  const dz = Math.sqrt(Math.max(0, 1 - v * v));
  for (const [l, r] of [['leftShoulder', 'rightShoulder'], ['leftHip', 'rightHip']] as const) {
    const mid = f.joints[l];
    const half = 0.1;
    f.joints[r] = { x: mid.x + dx * half, y: mid.y, z: mid.z + dz * half };
    f.joints[l] = { x: mid.x - dx * half, y: mid.y, z: mid.z - dz * half };
  }
  f.joints.head.z = (f.joints.leftShoulder.z + f.joints.rightShoulder.z) / 2;
  return f;
}

describe('computeFacing on Clip B (the turn of the running man)', () => {
  it('has the back toward the camera on frames 90 to 102', () => {
    for (let i = 90; i <= 102; i++) {
      const f = computeFacing(clipB.frames, clipB.sources, i);
      expect(f.away, `frame ${i}`).toBe(true);
      expect(f.score, `frame ${i}`).toBeLessThan(FACING_AWAY_BELOW);
    }
  });

  it('has the face toward the camera on frames 30, 164 and 203', () => {
    for (const i of [30, 164, 203]) {
      const f = computeFacing(clipB.frames, clipB.sources, i);
      expect(f.away, `frame ${i}`).toBe(false);
      expect(f.score, `frame ${i}`).toBeGreaterThan(FACING_TOWARD_ABOVE);
    }
  });

  it('does not flicker: every run of one facing lasts at least 10 frames', () => {
    const states = clipB.frames.map((_, i) => computeFacing(clipB.frames, clipB.sources, i).away);
    const runs: number[] = [];
    let run = 1;
    for (let i = 1; i < states.length; i++) {
      if (states[i] === states[i - 1]) run++;
      else { runs.push(run); run = 1; }
    }
    runs.push(run);
    expect(runs.length).toBeGreaterThan(1); // the turn is found
    for (const r of runs) expect(r).toBeGreaterThanOrEqual(10);
  });

  it('is the same answer for a scrub straight to a frame as for the same frame reached by playing', () => {
    for (const i of [60, 95, 120, 203]) {
      const direct = computeFacing(clipB.frames, clipB.sources, i);
      for (let k = Math.max(0, i - 60); k < i; k++) computeFacing(clipB.frames, clipB.sources, k);
      expect(computeFacing(clipB.frames, clipB.sources, i)).toEqual(direct);
    }
  });

  it('keeps Clip A, which faces the camera throughout, toward', () => {
    for (let i = 0; i < clipA.frames.length; i++) expect(computeFacing(clipA.frames, clipA.sources, i).away).toBe(false);
  });

  it('scores a front frame above 0.5 and a back frame below minus 0.5', () => {
    expect(facingScoreOf(clipB.frames[30])).toBeGreaterThan(0.5);
    expect(facingScoreOf(clipB.frames[95])).toBeLessThan(-0.5);
  });
});

describe('computeFacing hysteresis on synthetic sequences', () => {
  const FRONT = 1;
  const BACK = -1;
  const SIDE_BACKISH = -0.25 / 0.75; // score -0.25, inside the dead band
  const SIDE_FRONTISH = 0.05 / 0.75; // score 0.05, inside the dead band
  const block = (v: number, n: number): number[] => Array(n).fill(v);
  // Front, side-on wobble, back, side-on wobble, front. Each wobble swaps between the two dead-band scores every 6 frames.
  const wobble = [...block(SIDE_BACKISH, 6), ...block(SIDE_FRONTISH, 6), ...block(SIDE_BACKISH, 6), ...block(SIDE_FRONTISH, 6), ...block(SIDE_BACKISH, 6)];
  const votes = [...block(FRONT, 15), ...wobble, ...block(BACK, 15), ...wobble, ...block(FRONT, 15)];
  const clip = syntheticClip(votes.length, (f, i) => {
    Object.assign(f.joints, facingPose(votes[i]).joints);
  });
  const away = (i: number): boolean => computeFacing(clip.frames, clip.sources, i).away;
  const front1 = [0, 15];
  const wobble1 = [15, 15 + wobble.length];
  const back = [wobble1[1], wobble1[1] + 15];
  const wobble2 = [back[1], back[1] + wobble.length];
  const front2 = [wobble2[1], wobble2[1] + 15];

  it('has the scores it is built to have', () => {
    expect(facingScoreOf(clip.frames[0])).toBeCloseTo(0.75, 6);
    expect(facingScoreOf(clip.frames[back[0] + 5])).toBeCloseTo(-0.75, 6);
    expect(facingScoreOf(clip.frames[wobble1[0] + 3])).toBeCloseTo(-0.25, 6);
    expect(facingScoreOf(clip.frames[wobble1[0] + 9])).toBeCloseTo(0.05, 6);
  });

  it('stays toward through a side-on wobble that follows a front view', () => {
    // The last 2 frames of the wobble already have the back frames in their 5-frame window.
    for (let i = front1[0]; i < wobble1[1] - 2; i++) expect(away(i), `frame ${i}`).toBe(false);
  });

  it('turns away once the back is clearly toward the camera, and stays away through a side-on wobble', () => {
    for (let i = back[0] + 4; i < wobble2[1] - 2; i++) expect(away(i), `frame ${i}`).toBe(true);
  });

  it('turns back toward once the front is clearly toward the camera, and flips only twice in all', () => {
    for (let i = front2[0] + 4; i < votes.length; i++) expect(away(i), `frame ${i}`).toBe(false);
    let flips = 0;
    for (let i = 1; i < votes.length; i++) if (away(i) !== away(i - 1)) flips++;
    expect(flips).toBe(2);
  });

  it('leaves unfilled frames out of the smoothed score', () => {
    const sources = clip.sources.map((s, i) => (i === back[0] + 8 ? ('unfilled' as const) : s));
    const garbage = structuredClone(clip.frames);
    Object.assign(garbage[back[0] + 8].joints, facingPose(FRONT).joints);
    for (let i = back[0] + 4; i < back[0] + 14; i++) {
      expect(computeFacing(garbage, sources, i)).toEqual(computeFacing(clip.frames, sources, i));
    }
  });
});

