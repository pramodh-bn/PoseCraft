import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createFromOptions = vi.fn();
vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: vi.fn(async () => ({})) },
  PoseLandmarker: { createFromOptions: (...a: unknown[]) => createFromOptions(...a) },
}));

import {
  createPoseLandmarker, extractWithFallback, Pose_Extractor, SAMPLE_RATE, type DelegateInfo,
} from '../src/extract/poseExtractor';

const delegateOfCall = (n: number): string => createFromOptions.mock.calls[n][1].baseOptions.delegate;

function fakeLandmarker(detect: (frame: unknown, ts: number) => unknown = () => ({ worldLandmarks: [], landmarks: [] })) {
  return { detectForVideo: vi.fn(detect), close: vi.fn() };
}

/** A video whose seeks complete on the next microtask and are recorded. */
function fakeVideo(duration: number) {
  const target = new EventTarget();
  const seeks: number[] = [];
  const v = Object.assign(target, { readyState: 4, duration, pause: () => {} });
  Object.defineProperty(v, 'currentTime', {
    set(t: number) { seeks.push(t); queueMicrotask(() => target.dispatchEvent(new Event('seeked'))); },
  });
  return { video: v as unknown as HTMLVideoElement, seeks };
}

beforeEach(() => {
  createFromOptions.mockReset();
  vi.stubGlobal('HTMLMediaElement', { HAVE_METADATA: 1 });
});
afterEach(() => vi.unstubAllGlobals());

describe('createPoseLandmarker delegate selection', () => {
  it('uses the GPU delegate first and reports it', async () => {
    createFromOptions.mockResolvedValue(fakeLandmarker());
    const seen: DelegateInfo[] = [];
    await createPoseLandmarker((i) => seen.push(i));
    expect(createFromOptions).toHaveBeenCalledTimes(1);
    expect(delegateOfCall(0)).toBe('GPU');
    expect(seen).toEqual([{ delegate: 'GPU', fallbackCause: null }]);
  });

  it('falls back to CPU after a GPU rejection and passes the cause on', async () => {
    createFromOptions.mockRejectedValueOnce(new Error('WebGL not available')).mockResolvedValueOnce(fakeLandmarker());
    const seen: DelegateInfo[] = [];
    await createPoseLandmarker((i) => seen.push(i));
    expect(createFromOptions.mock.calls.map((c) => c[1].baseOptions.delegate)).toEqual(['GPU', 'CPU']);
    expect(seen).toEqual([{ delegate: 'CPU', fallbackCause: 'WebGL not available' }]);
  });

  it('skips the GPU with forceCpu', async () => {
    createFromOptions.mockResolvedValue(fakeLandmarker());
    await createPoseLandmarker(undefined, { forceCpu: true });
    expect(createFromOptions).toHaveBeenCalledTimes(1);
    expect(delegateOfCall(0)).toBe('CPU');
  });

  it('rejects when the CPU delegate also fails', async () => {
    createFromOptions.mockRejectedValueOnce(new Error('gpu')).mockRejectedValueOnce(new Error('cpu broke'));
    await expect(createPoseLandmarker()).rejects.toThrow('cpu broke');
  });
});

describe('extractWithFallback', () => {
  it('retries on CPU when the GPU fails before the first frame', async () => {
    const gpu = fakeLandmarker(() => { throw new Error('GPU frame failed'); });
    const cpu = fakeLandmarker();
    createFromOptions.mockResolvedValueOnce(gpu).mockResolvedValueOnce(cpu);
    const seen: DelegateInfo[] = [];
    const { video } = fakeVideo(1);
    const r = await extractWithFallback(video, () => {}, { onDelegate: (i) => seen.push(i) });
    expect(r.delegate).toEqual({ delegate: 'CPU', fallbackCause: 'GPU frame failed' });
    expect(r.raw.frames).toHaveLength(SAMPLE_RATE);
    expect(gpu.close).toHaveBeenCalled();
    expect(seen.map((s) => s.delegate)).toEqual(['GPU', 'CPU']);
  });

  it('does not retry when the GPU fails after the first frame', async () => {
    let n = 0;
    const gpu = fakeLandmarker(() => {
      if (n++ > 0) throw new Error('late failure');
      return { worldLandmarks: [], landmarks: [] };
    });
    createFromOptions.mockResolvedValueOnce(gpu);
    const { video } = fakeVideo(1);
    await expect(extractWithFallback(video, () => {})).rejects.toThrow('late failure');
    expect(createFromOptions).toHaveBeenCalledTimes(1);
  });
});

describe('Pose_Extractor.extract with a range', { timeout: 30000 }, () => {
  it('seeks only inside the range, starts at range.start and returns the offset', async () => {
    const { video, seeks } = fakeVideo(60);
    const lm = fakeLandmarker();
    const raw = await new Pose_Extractor(lm as never).extract(video, () => {}, { startSeconds: 45, endSeconds: 60 });
    expect(raw.frames).toHaveLength(450);
    expect(raw.startSeconds).toBe(45);
    expect(seeks[0]).toBe(45);
    expect(Math.min(...seeks)).toBeGreaterThanOrEqual(45);
    expect(Math.max(...seeks)).toBeLessThan(60);
    const ts = lm.detectForVideo.mock.calls.map((c) => c[1]);
    expect(ts[0]).toBe(0);
    expect(ts[30]).toBe(1000);
    expect(ts.every((t, i) => i === 0 || t > ts[i - 1])).toBe(true);
  });

  it('keeps the old behaviour without a range', async () => {
    const { video, seeks } = fakeVideo(2);
    const raw = await new Pose_Extractor(fakeLandmarker() as never).extract(video, () => {});
    expect(raw.frames).toHaveLength(60);
    expect(raw.startSeconds).toBe(0);
    expect(seeks[0]).toBe(0);
  });
});
