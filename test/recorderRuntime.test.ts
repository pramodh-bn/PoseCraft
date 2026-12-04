import { describe, expect, it } from 'vitest';
import {
  MAX_RECORDING_MS,
  createRecorder,
  verifyRecording,
  VerifyUnavailableError,
  MIN_PLAYABLE_BYTES,
  type RecordingResult,
  type VerifyDeps,
} from '../src/share/recorder';

const okDeps = (over: Partial<VerifyDeps> = {}): VerifyDeps => ({
  createObjectURL: () => 'blob:x',
  revokeObjectURL: () => {},
  loadVideo: async () => ({ videoWidth: 640, duration: 5 }),
  decodeAudio: async () => ({ length: 100, duration: 5 }),
  ...over,
});
const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'video/webm' });

describe('verifyRecording (36.3)', () => {
  it('passes when all three checks pass', async () => {
    expect((await verifyRecording(blob, 5.2, okDeps())).overall).toBe('passed');
  });
  it('names the failed check', async () => {
    const r = await verifyRecording(blob, 5, okDeps({ decodeAudio: async () => { throw new Error('bad'); } }));
    expect(r.overall).toBe('failed');
    expect(r.message).toContain('audio decodes');
  });
  it('flags duration off by more than 0.5 s and zero width', async () => {
    expect((await verifyRecording(blob, 6, okDeps())).message).toContain('duration');
    const r = await verifyRecording(blob, 5, okDeps({ loadVideo: async () => ({ videoWidth: 0, duration: 5 }) }));
    expect(r.message).toContain('video loads');
  });
  it('says the check could not run instead of reporting a missing track', async () => {
    const r = await verifyRecording(blob, 5, okDeps({ loadVideo: async () => { throw new VerifyUnavailableError('no document'); } }));
    expect(r.overall).toBe('not-run');
    expect(r.message).toContain('could not run');
    expect(r.checks.every((c) => c.status === 'not-run')).toBe(true);
  });
});

function harness(lengthSeconds: number) {
  const timers: { fn: () => void; ms: number }[] = [];
  let clock = 0;
  const rec: any = { state: 'inactive', mimeType: 'video/webm;codecs=vp9,opus' };
  rec.start = () => { rec.state = 'recording'; };
  rec.stop = () => {
    rec.state = 'inactive';
    rec.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2])]) });
    rec.onstop?.();
  };
  const track = { stop() {} };
  const canvas: any = { captureStream: () => ({ getVideoTracks: () => [track] }) };
  const dest: any = { stream: { getAudioTracks: () => [{}] } };
  let restarted = 0;
  const handle = createRecorder(canvas, dest, 'video/webm', {
    outputLengthSeconds: lengthSeconds,
    chosen: 'WebM',
    restartPlayback: () => { restarted++; },
    now: () => clock,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    createMediaRecorder: () => rec,
    createStream: (t) => ({ tracks: t }) as any,
    verifyDeps: okDeps({ loadVideo: async () => ({ videoWidth: 10, duration: Math.min(lengthSeconds, 20) }) }),
  });
  return { handle, timers, rec, setClock: (n: number) => (clock = n), restarted: () => restarted };
}

describe('createRecorder', () => {
  it('caps at 20 s and completes with a download URL', async () => {
    const h = harness(45);
    const progress: number[][] = [];
    h.handle.onProgress((e, m) => progress.push([e, m]));
    const done = new Promise<RecordingResult>((res) => h.handle.onComplete(res));
    h.handle.start();
    expect(h.timers[0].ms).toBe(MAX_RECORDING_MS);
    expect(h.restarted()).toBe(1);
    expect(progress[0]).toEqual([0, MAX_RECORDING_MS]);
    h.timers[0].fn();
    const r = await done;
    expect(r.endedBy).toBe('max-length');
    expect(r.recordedSeconds).toBe(20);
    expect(r.fileName).toBe('mashup.webm');
    expect(r.objectUrl).toBe('blob:x');
  });
  it('cancel discards the blob', async () => {
    const h = harness(5);
    let completed = false;
    h.handle.onComplete(() => { completed = true; });
    h.handle.start();
    h.handle.cancel();
    await new Promise((r) => setTimeout(r, 5));
    expect(completed).toBe(false);
  });
  it('reports a recorder error with the cause', () => {
    const h = harness(5);
    const msgs: string[] = [];
    h.handle.onError((m) => msgs.push(m));
    h.handle.start();
    h.rec.onerror({ error: { message: 'encoder died' } });
    expect(msgs).toEqual(['Recording failed: encoder died']);
  });
});

/** EBML header + an empty Segment of unknown size: what Edge produced when MediaRecorder started slowly. No clusters. */
function headerOnlyWebm(): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(300);
  bytes.set([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81, 0x04]);
  bytes.set([0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, 0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], 17);
  return bytes;
}

function recordWith(chunk: Uint8Array<ArrayBuffer>, deps: VerifyDeps) {
  const rec: any = { state: 'inactive', mimeType: 'video/webm;codecs=vp9,opus' };
  rec.start = () => { rec.state = 'recording'; };
  rec.stop = () => {
    rec.state = 'inactive';
    rec.ondataavailable?.({ data: new Blob([chunk], { type: 'video/webm' }) });
    rec.onstop?.();
  };
  const timers: (() => void)[] = [];
  const canvas: any = { captureStream: () => ({ getVideoTracks: () => [{ stop() {} }] }) };
  const dest: any = { stream: { getAudioTracks: () => [{}] } };
  const handle = createRecorder(canvas, dest, 'video/webm', {
    outputLengthSeconds: 2,
    chosen: 'WebM',
    now: () => 0,
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    createMediaRecorder: () => rec,
    createStream: (t) => ({ tracks: t }) as any,
    verifyDeps: deps,
  });
  const done = new Promise<RecordingResult>((res) => handle.onComplete(res));
  handle.start();
  timers[0]();
  return done;
}

describe('unplayable recordings count as failed, not "could not run"', () => {
  it('a header-only WebM fails and is not offered for download', async () => {
    const created: string[] = [];
    const revoked: string[] = [];
    const r = await recordWith(headerOnlyWebm(), {
      createObjectURL: () => { const u = `blob:${created.length}`; created.push(u); return u; },
      revokeObjectURL: (u) => { revoked.push(u); },
      minBytes: MIN_PLAYABLE_BYTES,
      // A browser rejects such a file; the size check alone must also catch it.
      loadVideo: async () => { throw new Error('DEMUXER_ERROR_COULD_NOT_OPEN'); },
      decodeAudio: async () => { throw new Error('unreachable'); },
    });
    expect(r.verification.overall).toBe('failed');
    expect(r.verification.message).toContain('could not be played back');
    expect(r.objectUrl).toBeNull();
    expect(created).toEqual(revoked); // every URL made was revoked
  });

  it('a header-only file fails on size alone even if the element would load it', async () => {
    const r = await verifyRecording(new Blob([headerOnlyWebm()]), 2, okDeps({ minBytes: MIN_PLAYABLE_BYTES }));
    expect(r.overall).toBe('failed');
  });

  it('fails when the video element reports an error, no duration, or no picture', async () => {
    const big = new Blob([new Uint8Array(MIN_PLAYABLE_BYTES + 1)]);
    for (const probe of [
      { videoWidth: 640, duration: Infinity },
      { videoWidth: 640, duration: NaN },
      { videoWidth: 640, duration: 0 },
      { videoWidth: 0, duration: 2 },
    ]) {
      const r = await verifyRecording(big, 2, okDeps({ minBytes: MIN_PLAYABLE_BYTES, loadVideo: async () => probe }));
      expect(r.overall).toBe('failed');
    }
    const timedOut = await verifyRecording(big, 2, okDeps({ loadVideo: async () => { throw new Error('timed out'); } }));
    expect(timedOut.overall).toBe('failed');
  });

  it('a playable recording still passes and gets a download link', async () => {
    const r = await recordWith(new Uint8Array(MIN_PLAYABLE_BYTES * 4), okDeps({
      minBytes: MIN_PLAYABLE_BYTES,
      loadVideo: async () => ({ videoWidth: 640, duration: 2 }),
    }));
    expect(r.verification.overall).toBe('passed');
    expect(r.objectUrl).toBe('blob:x');
  });
});
