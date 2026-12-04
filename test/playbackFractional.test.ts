// Fractional playback time (Requirement 49.1, 49.6, 49.10, 49.13; task 9.1).
import { describe, expect, it } from 'vitest';
import {
  advance,
  createPlaybackState,
  followClock,
  nearestFrame,
  pause,
  play,
  playbackPosition,
  scrub,
  viewFrameIndexA,
  viewFrameIndexB,
  viewPositionA,
  viewPositionB,
} from '../src/ui/playback';
import { computeDepthCue, computeDepthCueAt } from '../src/ui/projection';
import { syntheticClip } from './figureFixtures';
import { clipA, clipB } from './figureFixtures';

describe('playbackPosition and nearestFrame', () => {
  it('is the exact integer frame while paused or scrubbed', () => {
    const s = scrub(createPlaybackState(100), 40);
    expect(playbackPosition(s)).toBe(40);
    expect(nearestFrame(s)).toBe(40);
  });

  it('adds the carry while playing and clamps to the last frame', () => {
    let s = play(createPlaybackState(100));
    s = advance(s, 50); // 1 frame + 16.67 ms
    expect(s.frame).toBe(1);
    expect(playbackPosition(s)).toBeCloseTo(1.5, 9);
    expect(nearestFrame({ ...s, carryMs: 20 })).toBe(2);
    expect(playbackPosition({ ...s, frame: 99, carryMs: 30 })).toBe(99);
  });

  it('handles an empty timeline', () => {
    const s = createPlaybackState(0);
    expect(playbackPosition(s)).toBe(0);
    expect(nearestFrame(s)).toBe(0);
  });
});

describe('pause', () => {
  it('snaps to the nearest Pose_Frame', () => {
    const s = { ...play(createPlaybackState(100)), frame: 10, carryMs: 25 };
    const p = pause(s);
    expect(p.frame).toBe(11);
    expect(p.carryMs).toBe(0);
    expect(p.playing).toBe(false);
  });

  it('is unchanged for a state with no carry', () => {
    const s = { ...play(createPlaybackState(100)), frame: 10 };
    expect(pause(s)).toEqual({ frame: 10, playing: false, length: 100, carryMs: 0 });
  });
});

describe('followClock', () => {
  it('splits the clock into frame and carry', () => {
    const s = followClock(play(createPlaybackState(100)), 1.0 + 1 / 60);
    expect(s.frame).toBe(30);
    expect(playbackPosition(s)).toBeCloseTo(30.5, 6);
    expect(s.playing).toBe(true);
  });

  it('stops at the last frame', () => {
    const s = followClock(play(createPlaybackState(100)), 10);
    expect(s).toMatchObject({ frame: 99, playing: false, carryMs: 0 });
  });

  it('does nothing while paused', () => {
    const s = createPlaybackState(100);
    expect(followClock(s, 1)).toBe(s);
  });
});

describe('viewPositionA and viewPositionB', () => {
  const settings = { transitionStart: 20, transitionLength: 10, bStart: 5 };

  it('equal the integer versions at integer positions', () => {
    for (const i of [0, 3, 20, 25, 300]) {
      expect(viewPositionA(i, clipA)).toBe(viewFrameIndexA(i, clipA));
      expect(viewPositionB(i, clipB, settings)).toBe(viewFrameIndexB(i, clipB, settings));
    }
  });

  it('keep the fraction and use the same clamps', () => {
    expect(viewPositionA(3.4, clipA)).toBeCloseTo(3.4, 9);
    expect(viewPositionA(9999.5, clipA)).toBe(clipA.frames.length - 1);
    expect(viewPositionB(22.25, clipB, settings)).toBeCloseTo(7.25, 9);
    expect(viewPositionB(1.5, clipB, settings)).toBe(0);
  });
});

describe('computeDepthCueAt', () => {
  const clip = syntheticClip(8, (f, i) => {
    for (const j of Object.keys(f.joints) as (keyof typeof f.joints)[]) f.joints[j].z += (j === 'leftWrist' ? 0.4 : 0) * (i % 2);
  });

  it('equals computeDepthCue at integer positions', () => {
    expect(computeDepthCueAt(clip.frames, clip.sources, 3)).toEqual(computeDepthCue(clip.frames, clip.sources, 3));
  });

  it('does not step by more than the step cap across a frame boundary', () => {
    let prev = computeDepthCueAt(clip.frames, clip.sources, 3.0);
    for (let p = 3.05; p <= 4.0001; p += 0.05) {
      const cur = computeDepthCueAt(clip.frames, clip.sources, p);
      for (const k of Object.keys(cur.widthMul)) expect(Math.abs(cur.widthMul[k] - prev.widthMul[k])).toBeLessThan(0.1);
      prev = cur;
    }
  });
});
