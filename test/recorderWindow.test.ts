import { describe, expect, it } from 'vitest';
import { createRecorder, type RecordingResult } from '../src/share/recorder';

function setup(opts: {
  window?: { startSeconds: number; endSeconds: number };
  captureFps?: number;
  accept?: (fps: number) => boolean;
  outputLengthSeconds?: number;
}) {
  const timers: { fn: () => void; ms: number }[] = [];
  const events: string[] = [];
  const rates: number[] = [];
  const rec: any = { state: 'inactive', mimeType: 'video/webm' };
  rec.start = () => { rec.state = 'recording'; events.push('mr-start'); };
  rec.stop = () => {
    rec.state = 'inactive';
    rec.ondataavailable?.({ data: new Blob([new Uint8Array([1])]) });
    rec.onstop?.();
  };
  const accept = opts.accept ?? (() => true);
  const canvas: any = {
    captureStream: (fps: number) => {
      rates.push(fps);
      if (!accept(fps)) throw new Error('rate refused');
      return { getVideoTracks: () => [{ stop() {} }] };
    },
  };
  const dest: any = { stream: { getAudioTracks: () => [{}] } };
  const starts: number[] = [];
  const errors: string[] = [];
  const handle = createRecorder(canvas, dest, 'video/webm', {
    outputLengthSeconds: opts.outputLengthSeconds ?? 90,
    window: opts.window,
    captureFps: opts.captureFps,
    chosen: 'WebM',
    restartPlayback: (s) => { starts.push(s); events.push('restart'); },
    now: () => 0,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    createMediaRecorder: () => rec,
    createStream: (t) => ({ tracks: t }) as any,
    verifyDeps: {
      createObjectURL: () => 'blob:x',
      revokeObjectURL: () => {},
      loadVideo: async () => ({ videoWidth: 10, duration: (opts.window ? opts.window.endSeconds - opts.window.startSeconds : 20) }),
      decodeAudio: async () => ({ length: 1, duration: 1 }),
    },
  });
  handle.onError((m) => errors.push(m));
  return { handle, timers, events, rates, starts, errors };
}

describe('recorder window option (45.5, 33.2, 36.2)', () => {
  it('restartPlayback gets the window start after the MediaRecorder starts; stop timer equals the window length', async () => {
    const h = setup({ window: { startSeconds: 12.5, endSeconds: 27.5 } });
    const done = new Promise<RecordingResult>((res) => h.handle.onComplete(res));
    h.handle.start();
    expect(h.starts).toEqual([12.5]);
    expect(h.events).toEqual(['mr-start', 'restart']);
    expect(h.timers[0].ms).toBe(15000);
    h.timers[0].fn();
    const r = await done;
    expect(r.recordedSeconds).toBe(15);
    expect(r.endedBy).toBe('timeline-end');
    expect(r.verification.overall).toBe('passed');
  });
  it('caps a longer window at 20 s', async () => {
    const h = setup({ window: { startSeconds: 0, endSeconds: 30 } });
    const done = new Promise<RecordingResult>((res) => h.handle.onComplete(res));
    h.handle.start();
    expect(h.timers[0].ms).toBe(20000);
    h.timers[0].fn();
    expect((await done).endedBy).toBe('max-length');
  });
  it('without a window the old behaviour holds: start at 0, output length', () => {
    const h = setup({ outputLengthSeconds: 7 });
    h.handle.start();
    expect(h.starts).toEqual([0]);
    expect(h.timers[0].ms).toBe(7000);
  });
  it('an empty window reports an error and starts nothing', () => {
    const h = setup({ window: { startSeconds: 5, endSeconds: 5 } });
    h.handle.start();
    expect(h.errors.length).toBe(1);
    expect(h.events).toEqual([]);
  });
});

describe('recorder capture rate (49.11, 49.12)', () => {
  it('uses 60 fps by default', () => {
    const h = setup({});
    h.handle.start();
    expect(h.rates[h.rates.length - 1]).toBe(60);
  });
  it('falls back to the highest accepted rate', () => {
    const h = setup({ accept: (f) => f <= 25 });
    h.handle.start();
    expect(h.rates[h.rates.length - 1]).toBe(25);
    expect(h.errors).toEqual([]);
  });
  it('passes an explicit captureFps through without probing', () => {
    const h = setup({ captureFps: 30 });
    h.handle.start();
    expect(h.rates).toEqual([30]);
  });
  it('reports an error when no rate works', () => {
    const h = setup({ accept: () => false });
    h.handle.start();
    expect(h.errors[0]).toContain('Recording failed');
  });
});
