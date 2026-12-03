import { describe, expect, it } from 'vitest';
import {
  MAX_RECORDING_MS,
  createRecorder,
  verifyRecording,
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
    const r = await verifyRecording(blob, 5, okDeps({ loadVideo: async () => { throw new Error('codec'); } }));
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
