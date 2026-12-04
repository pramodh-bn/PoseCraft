// Regression: MediaRecorder.start() returns before the browser records. The first recording in a
// fresh headless Edge fired 'start' 2.2 to 2.6 s late (over 4 s under the test runner). The browser
// keeps the frames until then, but a stop() before 'start' throws them away, so a 3 s recording
// came out as a 110-byte header-only WebM. A kept stop now waits for 'start'.
import { describe, expect, it } from 'vitest';
import { createRecorder, START_WAIT_MS, type RecordingResult } from '../src/share/recorder';

function setup(fileSeconds = 4) {
  let clock = 0;
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const calls: string[] = [];
  // Has an onstart property, like a real MediaRecorder; the test fires it by hand.
  const rec: any = { state: 'inactive', mimeType: 'video/webm', onstart: null };
  rec.start = () => {
    rec.state = 'recording';
    calls.push('start');
  };
  rec.stop = () => {
    calls.push('stop');
    rec.state = 'inactive';
    rec.ondataavailable?.({ data: new Blob([new Uint8Array([1])]) });
    rec.onstop?.();
  };
  const canvas: any = { captureStream: () => ({ getVideoTracks: () => [{ stop() {} }] }) };
  const dest: any = { stream: { getAudioTracks: () => [{}] } };
  const handle = createRecorder(canvas, dest, 'video/webm', {
    outputLengthSeconds: 10,
    captureFps: 60,
    chosen: 'WebM',
    restartPlayback: () => calls.push('restart'),
    now: () => clock,
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms, live: true });
      return timers.length - 1;
    },
    clearTimeout: (id) => {
      if (typeof id === 'number' && timers[id]) timers[id].live = false;
    },
    setInterval: () => 0,
    clearInterval: () => {},
    createMediaRecorder: () => rec,
    createStream: (t) => ({ tracks: t }) as any,
    verifyDeps: {
      createObjectURL: () => 'blob:x',
      revokeObjectURL: () => {},
      loadVideo: async () => ({ videoWidth: 10, duration: fileSeconds }),
      decodeAudio: async () => ({ length: 1, duration: fileSeconds }),
    },
  });
  const done = new Promise<RecordingResult>((res) => handle.onComplete(res));
  return { handle, rec, calls, timers, done, advance: (ms: number) => (clock += ms) };
}

describe('recorder and a late MediaRecorder start event', () => {
  it('a stop before start waits for start, then reports the real length', async () => {
    const h = setup(0.2);
    h.handle.start();
    h.advance(3000);
    h.handle.stop();
    expect(h.calls).toEqual(['start', 'restart']); // MediaRecorder.stop() not called yet
    h.advance(1000);
    h.rec.onstart();
    expect(h.calls).toEqual(['start', 'restart', 'stop']);
    const r = await h.done;
    // The file starts at the start event, so the 4 s before it do not count.
    expect(r.recordedSeconds).toBe(0);
    expect(r.verification.overall).toBe('passed');
  });

  it('measures length, progress and the cap from the start event, not from start()', async () => {
    const h = setup(2);
    const progress: number[] = [];
    h.handle.onProgress((ms) => progress.push(ms));
    h.handle.start();
    h.advance(3000); // start event arrives 3 s late
    expect(h.timers.some((t) => t.live && t.ms === 10_000)).toBe(false); // cap not armed yet
    h.rec.onstart();
    expect(h.timers.some((t) => t.live && t.ms === 10_000)).toBe(true); // cap armed at the start event
    h.advance(2000);
    h.handle.stop();
    const r = await h.done;
    expect(r.recordedSeconds).toBe(2);
    expect(r.verification.overall).toBe('passed'); // file is 2 s, not 5 s
    expect(Math.max(...progress)).toBeLessThanOrEqual(10_000);
  });

  it('a recorder without onstart counts from the start() call', async () => {
    const h = setup(3);
    delete h.rec.onstart;
    h.handle.start();
    h.advance(3000);
    h.handle.stop();
    expect((await h.done).recordedSeconds).toBe(3);
  });

  it('a stop after start stops at once, as before', async () => {
    const h = setup();
    h.handle.start();
    h.advance(200);
    h.rec.onstart();
    h.advance(2800);
    h.handle.stop();
    expect(h.calls).toEqual(['start', 'restart', 'stop']);
    expect((await h.done).recordedSeconds).toBe(2.8); // counted from the start event
  });

  it('cancel does not wait for start', () => {
    const h = setup();
    h.handle.start();
    h.handle.cancel();
    expect(h.calls).toEqual(['start', 'restart', 'stop']);
  });

  it('a pending stop goes through when start never fires', () => {
    const h = setup();
    h.handle.start();
    h.handle.stop();
    const fallback = h.timers.find((t) => t.live && t.ms === START_WAIT_MS)!;
    fallback.fn();
    expect(h.calls).toEqual(['start', 'restart', 'stop']);
  });
});

describe('encoder warm-up at load', () => {
  function fakeEnv() {
    const log: string[] = [];
    const timeouts: (() => void)[] = [];
    const rec: any = { state: 'inactive', onstart: null, onerror: null };
    rec.start = () => { rec.state = 'recording'; log.push('start'); };
    rec.stop = () => { rec.state = 'inactive'; log.push('stop'); };
    const env = {
      createCanvas: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ fillStyle: '', fillRect: () => {} }),
        captureStream: (fps: number) => {
          log.push(`capture@${fps}`);
          return { getTracks: () => [{ stop: () => log.push('track-stop') }] };
        },
      }),
      createMediaRecorder: (_s: unknown, t: string) => { log.push(`recorder ${t}`); return rec; },
      setTimeout: (fn: () => void) => { timeouts.push(fn); return timeouts.length; },
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => log.push('paint-stop'),
    };
    return { env, rec, log, timeouts };
  }

  it('records a blank canvas once, stops when the browser starts, and runs only once per page', async () => {
    const { warmUpVideoEncoder, resetWarmUpForTests } = await import('../src/share/recorder');
    resetWarmUpForTests();
    const f = fakeEnv();
    expect(warmUpVideoEncoder('video/webm;codecs=vp9,opus', f.env)).toBe(true);
    expect(f.log).toEqual(['capture@30', 'recorder video/webm;codecs=vp9,opus', 'start']);
    f.rec.onstart();
    expect(f.log.slice(3)).toEqual(['paint-stop', 'stop', 'track-stop']);
    expect(warmUpVideoEncoder('video/webm', fakeEnv().env)).toBe(false);
  });

  it('gives up after WARM_UP_MAX_MS when start never fires', async () => {
    const { warmUpVideoEncoder, resetWarmUpForTests } = await import('../src/share/recorder');
    resetWarmUpForTests();
    const f = fakeEnv();
    warmUpVideoEncoder('video/mp4', f.env);
    f.timeouts[0]();
    expect(f.log).toContain('stop');
  });

  it('recordingSupportStatus warms up the default format only when recording is supported', async () => {
    const { recordingSupportStatus } = await import('../src/share/recorder');
    const warmed: string[] = [];
    const formats = [
      { container: 'WebM' as const, extension: 'webm' as const, mimeType: 'video/webm;codecs=vp9,opus' },
      { container: 'MP4' as const, extension: 'mp4' as const, mimeType: 'video/mp4' },
    ];
    recordingSupportStatus(true, true, () => formats, (t) => warmed.push(t));
    recordingSupportStatus(false, true, () => formats, (t) => warmed.push(t));
    expect(warmed).toEqual(['video/webm;codecs=vp9,opus']);
  });
});
