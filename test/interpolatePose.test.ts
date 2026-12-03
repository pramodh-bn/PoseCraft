// Feature: posecraft-mashup-video, Property 21 and 22: interpolation (Requirement 49; task 9.1).
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { interpolatePose, poseAt } from '../src/blend/interpolatePose';
import { boneDirection, boneLength, dot } from '../src/blend/geometry';
import { SKELETON_BONES, type JointName } from '../src/blend/skeleton';
import type { FrameSource, PoseFrame } from '../src/blend/types';
import { baseFrame, clipA, clipB, deepFreeze } from './figureFixtures';

const TOL = 1e-6;

function maxJointDiff(a: PoseFrame, b: PoseFrame): number {
  let m = 0;
  for (const j of Object.keys(a.joints) as JointName[]) {
    m = Math.max(m, Math.abs(a.joints[j].x - b.joints[j].x), Math.abs(a.joints[j].y - b.joints[j].y), Math.abs(a.joints[j].z - b.joints[j].z));
  }
  return m;
}

/** Random pose built from the root by random unit directions and lengths. */
const poseArb: fc.Arbitrary<PoseFrame> = fc
  .record({
    root: fc.tuple(fc.double({ min: -1, max: 1, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true })),
    hip: fc.tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true })),
    bones: fc.array(
      fc.record({
        dir: fc.tuple(fc.double({ min: -1, max: 1, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true })),
        len: fc.double({ min: 0.05, max: 0.6, noNaN: true }),
      }),
      { minLength: SKELETON_BONES.length, maxLength: SKELETON_BONES.length },
    ),
  })
  .map(({ root, hip, bones }) => {
    const joints = { pelvis: { x: root[0], y: root[1], z: root[2] } } as PoseFrame['joints'];
    SKELETON_BONES.forEach((bone, i) => {
      const [x, y, z] = bones[i].dir;
      const l = Math.hypot(x, y, z) || 1;
      const p = joints[bone.parent];
      joints[bone.child] = { x: p.x + (x / l) * bones[i].len, y: p.y + (y / l) * bones[i].len, z: p.z + (z / l) * bones[i].len };
    });
    return { joints, hipScreen: { x: hip[0], y: hip[1] } };
  });

describe('interpolatePose', () => {
  it('returns the exact endpoint frames at t = 0 and t = 1 (49.7)', () => {
    fc.assert(
      fc.property(poseArb, poseArb, (a, b) => {
        expect(maxJointDiff(interpolatePose(a, b, 0), a)).toBeLessThanOrEqual(TOL);
        expect(maxJointDiff(interpolatePose(a, b, 1), b)).toBeLessThanOrEqual(TOL);
        expect(interpolatePose(a, b, -3)).toBe(a);
        expect(interpolatePose(a, b, 7)).toBe(b);
      }),
      { numRuns: 100 },
    );
  });

  it('keeps every bone length linear between the frames for all t (49.4)', () => {
    fc.assert(
      fc.property(poseArb, poseArb, fc.double({ min: 0, max: 1, noNaN: true }), (a, b, t) => {
        const r = interpolatePose(a, b, t);
        for (const bone of SKELETON_BONES) {
          const expected = (1 - t) * boneLength(a, bone) + t * boneLength(b, bone);
          expect(Math.abs(boneLength(r, bone) - expected)).toBeLessThanOrEqual(TOL);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('keeps the Reference_Length when both frames share it', () => {
    const a = baseFrame();
    const b = structuredClone(a);
    b.joints.leftElbow = { x: b.joints.leftShoulder.x, y: b.joints.leftShoulder.y + boneLength(a, { parent: 'leftShoulder', child: 'leftElbow' }), z: b.joints.leftShoulder.z };
    // rebuild the forearm from the new elbow with the same length
    const fore = { parent: 'leftElbow', child: 'leftWrist' } as const;
    const len = boneLength(a, fore);
    b.joints.leftWrist = { x: b.joints.leftElbow.x + len, y: b.joints.leftElbow.y, z: b.joints.leftElbow.z };
    for (const t of [0.1, 0.5, 0.9]) {
      const r = interpolatePose(a, b, t);
      expect(Math.abs(boneLength(r, fore) - len)).toBeLessThanOrEqual(TOL);
    }
  });

  it('interpolates the root and hipScreen linearly (49.5)', () => {
    const a = baseFrame();
    const b = structuredClone(a);
    for (const j of Object.keys(b.joints) as JointName[]) b.joints[j] = { x: a.joints[j].x + 1, y: a.joints[j].y + 2, z: a.joints[j].z - 1 };
    b.hipScreen = { x: a.hipScreen.x + 0.2, y: a.hipScreen.y - 0.4 };
    const r = interpolatePose(a, b, 0.25);
    expect(r.joints.pelvis.x).toBeCloseTo(a.joints.pelvis.x + 0.25, 9);
    expect(r.joints.pelvis.y).toBeCloseTo(a.joints.pelvis.y + 0.5, 9);
    expect(r.joints.pelvis.z).toBeCloseTo(a.joints.pelvis.z - 0.25, 9);
    expect(r.hipScreen.x).toBeCloseTo(a.hipScreen.x + 0.05, 9);
    expect(r.hipScreen.y).toBeCloseTo(a.hipScreen.y - 0.1, 9);
  });

  it('never averages opposite bone directions and picks the nearer frame (49.2, 49.3)', () => {
    const a = baseFrame();
    const bone = { parent: 'leftElbow', child: 'leftWrist' } as const;
    const len = boneLength(a, bone);
    const b = structuredClone(a);
    const d = boneDirection(a, bone);
    b.joints.leftWrist = { x: b.joints.leftElbow.x - d.x * len, y: b.joints.leftElbow.y - d.y * len, z: b.joints.leftElbow.z - d.z * len };
    for (const t of [0.1, 0.3, 0.5]) {
      expect(dot(boneDirection(interpolatePose(a, b, t), bone), d)).toBeCloseTo(1, 9);
    }
    for (const t of [0.51, 0.7, 0.9]) {
      expect(dot(boneDirection(interpolatePose(a, b, t), bone), d)).toBeCloseTo(-1, 9);
    }
  });

  it('turns by the shorter arc: the angle to A grows steadily with t', () => {
    const a = baseFrame();
    const bone = { parent: 'leftElbow', child: 'leftWrist' } as const;
    const len = boneLength(a, bone);
    const b = structuredClone(a);
    const d = boneDirection(a, bone);
    // 90 degrees away in the plane spanned by d and a perpendicular vector
    const perp = Math.abs(d.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const k = dot(perp, d);
    const u = { x: perp.x - k * d.x, y: perp.y - k * d.y, z: perp.z - k * d.z };
    const ul = Math.hypot(u.x, u.y, u.z);
    b.joints.leftWrist = { x: b.joints.leftElbow.x + (u.x / ul) * len, y: b.joints.leftElbow.y + (u.y / ul) * len, z: b.joints.leftElbow.z + (u.z / ul) * len };
    const mid = boneDirection(interpolatePose(a, b, 0.5), bone);
    expect(dot(mid, d)).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it('is deterministic and does not modify its inputs (49.17)', () => {
    fc.assert(
      fc.property(poseArb, poseArb, fc.double({ min: 0, max: 1, noNaN: true }), (a, b, t) => {
        const fa = structuredClone(a);
        const fb = structuredClone(b);
        deepFreeze(fa);
        deepFreeze(fb);
        expect(interpolatePose(fa, fb, t)).toEqual(interpolatePose(a, b, t));
      }),
      { numRuns: 100 },
    );
  });

  it('is deterministic on opposite-direction inputs', () => {
    const a = baseFrame();
    const b = structuredClone(a);
    for (const bone of SKELETON_BONES) {
      const p = b.joints[bone.parent];
      const c = a.joints[bone.child];
      const pa = a.joints[bone.parent];
      b.joints[bone.child] = { x: p.x - (c.x - pa.x), y: p.y - (c.y - pa.y), z: p.z - (c.z - pa.z) };
    }
    expect(interpolatePose(a, b, 0.37)).toEqual(interpolatePose(a, b, 0.37));
  });
});

describe('poseAt', () => {
  const det = (n: number): FrameSource[] => Array.from({ length: n }, () => 'detected');

  it('returns the exact frame at integer positions and clamps out-of-range positions', () => {
    const frames = clipA.frames.slice(0, 5);
    const sources = det(5);
    expect(poseAt(frames, sources, 2).pose).toBe(frames[2]);
    expect(poseAt(frames, sources, -4).pose).toBe(frames[0]);
    expect(poseAt(frames, sources, 99).pose).toBe(frames[4]);
    expect(poseAt(frames, sources, 2).unfilled).toBe(false);
  });

  it('interpolates between neighbours at a fractional position', () => {
    const frames = clipA.frames.slice(0, 5);
    const r = poseAt(frames, det(5), 1.25);
    expect(r.unfilled).toBe(false);
    expect(maxJointDiff(r.pose, interpolatePose(frames[1], frames[2], 0.25))).toBe(0);
    expect(r.pose.hipScreen.x).toBeCloseTo(0.75 * frames[1].hipScreen.x + 0.25 * frames[2].hipScreen.x, 9);
  });

  it('returns the nearer neighbour, marked unfilled, when a neighbour is unfilled (49.8)', () => {
    const frames = clipA.frames.slice(0, 5);
    const sources = det(5);
    sources[2] = 'unfilled';
    expect(poseAt(frames, sources, 1.25)).toEqual({ pose: frames[1], unfilled: true });
    expect(poseAt(frames, sources, 1.75)).toEqual({ pose: frames[2], unfilled: true });
    expect(poseAt(frames, sources, 1.5)).toEqual({ pose: frames[1], unfilled: true });
    expect(poseAt(frames, sources, 2.25).pose).toBe(frames[2]);
    expect(poseAt(frames, sources, 2.25).unfilled).toBe(true);
    // an exact detected frame next to an unfilled one is still shown as that frame
    expect(poseAt(frames, sources, 1)).toEqual({ pose: frames[1], unfilled: false });
    expect(poseAt(frames, sources, 2).unfilled).toBe(true);
  });

  it('never blends across the break index (49.18)', () => {
    const frames = [...clipA.frames.slice(0, 3), ...clipB.frames.slice(0, 3)];
    const sources = det(6);
    for (const p of [2.01, 2.5, 2.99]) {
      expect(poseAt(frames, sources, p, 3).pose).toBe(frames[2]);
    }
    expect(poseAt(frames, sources, 3, 3).pose).toBe(frames[3]);
    expect(poseAt(frames, sources, 3.5, 3).pose).not.toBe(frames[3]); // blends inside clip B
    expect(poseAt(frames, sources, 1.5, 3).pose).not.toBe(frames[1]); // blends inside clip A
  });

  it('is deterministic for the same position', () => {
    const sources = det(clipB.frames.length);
    expect(poseAt(clipB.frames, sources, 10.4)).toEqual(poseAt(clipB.frames, sources, 10.4));
  });
});
