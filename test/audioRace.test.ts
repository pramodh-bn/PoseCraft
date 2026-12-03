// Regression: only the latest audio request of a slot may change its tempo, messages and audio flag
// (review of PR #7, blendPage analyseAudio). Drives createBlendPage with injected audio functions.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installFakeDom } from './fakeDom';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';
import { createBlendPage, type BlendPage } from '../src/ui/blendPage';
import { parseSampleClip } from '../src/extract/sampleClip';
import { fillGaps, smoothClip } from '../src/extract/smoothing';
import type { Clip } from '../src/blend/types';
import type { AudioOutcome } from '../src/audio/audioBeat';
import type { AudioBeatDetector } from '../src/audio/beatCore';

function toClip(json: string, name: string): Clip {
  const { filled } = fillGaps(smoothClip(parseSampleClip(json, name).raw.frames));
  return { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
}

const estimate = (bpm: number): AudioOutcome => ({
  status: 'estimate',
  estimate: { bpm, beatTimes: [0.5, 1, 1.5, 2], accentPoints: [], source: 'audio', confidence: 0.9 },
});
const failed = (message: string): AudioOutcome => ({ status: 'failed', kind: 'decode-failed', message, offerSeparateFile: true });

interface Pending {
  slot: string;
  resolve(o: AudioOutcome): void;
  reject(e: Error): void;
  detector: AudioBeatDetector & { disposed: boolean };
}

describe('audio request generation per slot', () => {
  let dom: ReturnType<typeof installFakeDom>;
  let page: BlendPage;
  let clipA: Clip;
  let clipB: Clip;
  let video: Pending[]; // decodeClipAudio calls, in call order
  let separate: Pending[]; // detectSeparateAudioFile calls, in call order
  let detectors: Array<AudioBeatDetector & { disposed: boolean }>;

  const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  const file = (name: string): File => new File([new Uint8Array(8)], name);
  const bpm = (slot: 'a' | 'b'): string => dom.byId(`tempo-${slot}-bpm`).textContent;
  const live = (): string => dom.byId('tempo-live-text').textContent;
  const pickSeparate = (slot: 'a' | 'b', name: string): void => {
    dom.byId(`tempo-${slot}-audio`).files = [file(name)];
    dom.byId(`tempo-${slot}-audio`).dispatch('change');
  };

  beforeEach(() => {
    dom = installFakeDom();
    video = [];
    separate = [];
    detectors = [];
    clipA = toClip(sampleA, 'a.json');
    clipB = toClip(sampleB, 'b.json');
    const record = (list: Pending[]) => (_f: File, label: string, deps: { detector: AudioBeatDetector }) =>
      new Promise<AudioOutcome>((resolve, reject) => {
        list.push({ slot: label, resolve, reject, detector: deps.detector as Pending['detector'] });
      });
    page = createBlendPage(dom.byId('app') as unknown as HTMLElement, () => ({ a: null, b: null }), {
      audioSupported: () => true,
      createDetector: () => {
        const d = { disposed: false, detect: async () => ({ bpm: 0, beatTimes: [], confidence: 0 }), dispose() { d.disposed = true; } };
        detectors.push(d);
        return d;
      },
      decodeClipAudio: record(video) as never,
      detectSeparateAudioFile: record(separate) as never,
    });
  });
  afterEach(() => {
    page.clear();
    dom.uninstall();
  });

  it('keeps the newer separate-file result when the older one completes last', async () => {
    page.show(clipA, clipB);
    pickSeparate('a', 'x.wav');
    pickSeparate('a', 'y.wav');
    expect(separate).toHaveLength(2);
    separate[1].resolve(estimate(130));
    await settle();
    expect(bpm('a')).toContain('130.0');
    separate[0].resolve(estimate(90));
    await settle();
    expect(bpm('a')).toContain('130.0');
    expect(bpm('a')).not.toContain('90.0');
    expect(live()).toBe('');
    expect(detectors.every((d) => d.disposed)).toBe(true); // stale request disposed its worker too
  });

  it('lets an initial clip-audio analysis that finishes late not overwrite a separate-file result', async () => {
    page.show(clipA, clipB, { A: file('a.mp4'), B: null });
    expect(video).toHaveLength(1);
    pickSeparate('a', 'y.wav');
    separate[0].resolve(estimate(130));
    await settle();
    video[0].resolve(estimate(90));
    await settle();
    expect(bpm('a')).toContain('130.0');
    expect(live()).toBe('');
    expect(detectors.every((d) => d.disposed)).toBe(true);
  });

  it('does not show an older failure (returned or thrown) over a newer success', async () => {
    page.show(clipA, clipB, { A: file('a.mp4'), B: null });
    pickSeparate('a', 'y.wav');
    separate[0].resolve(estimate(130));
    await settle();
    video[0].resolve(failed('Old video audio failed.'));
    await settle();
    expect(live()).toBe('');
    expect(bpm('a')).toContain('130.0');

    pickSeparate('a', 'z.wav');
    pickSeparate('a', 'w.wav');
    separate[2].resolve(estimate(110));
    await settle();
    separate[1].reject(new Error('old boom'));
    await settle();
    expect(live()).toBe('');
    expect(bpm('a')).toContain('110.0');
    expect(detectors.every((d) => d.disposed)).toBe(true);
  });

  it('does not let an older success clear a newer failure message or set the audio flag', async () => {
    page.show(clipA, clipB, { A: file('a.mp4'), B: null });
    pickSeparate('a', 'y.wav');
    separate[0].resolve(failed('Newer failure.'));
    await settle();
    expect(live()).toContain('Newer failure.');
    video[0].resolve(estimate(90));
    await settle();
    expect(live()).toContain('Newer failure.');
    expect(bpm('a')).not.toContain('90.0'); // no audio estimate was applied, so no audio flag either
  });

  it('does not let an older failure replace a newer thrown-error message', async () => {
    page.show(clipA, clipB, { A: file('a.mp4'), B: null });
    pickSeparate('a', 'y.wav');
    separate[0].reject(new Error('newer boom'));
    await settle();
    video[0].resolve(failed('Old failure.'));
    await settle();
    expect(live()).toContain('newer boom');
    expect(live()).not.toContain('Old failure.');
  });

  it('leaves the other slot unaffected by requests on this slot', async () => {
    page.show(clipA, clipB, { A: file('a.mp4'), B: file('b.mp4') });
    expect(video.map((p) => p.slot)).toEqual(['Clip A', 'Clip B']);
    pickSeparate('a', 'y.wav');
    separate[0].resolve(estimate(130));
    await settle();
    video[1].resolve(estimate(100)); // Clip B's only request, not superseded by the Clip A request
    await settle();
    video[0].resolve(estimate(90)); // stale Clip A request
    await settle();
    expect(bpm('a')).toContain('130.0');
    expect(bpm('b')).toContain('100.0');
  });

  it('does not re-show a dismissed message when the other clip fails later', async () => {
    page.show(clipA, clipB, { A: file('a.mp4'), B: file('b.mp4') });
    video[0].resolve(failed('A audio failed.'));
    await settle();
    expect(live()).toContain('A audio failed.');
    dom.byId('tempo-dismiss').dispatch('click');
    expect(live()).toBe('');
    video[1].resolve(failed('B audio failed.'));
    await settle();
    expect(live()).toContain('B audio failed.');
    expect(live()).not.toContain('A audio failed.');
  });

  it('shows a new failure on the same clip after dismissal', async () => {
    page.show(clipA, clipB, { A: file('a.mp4'), B: null });
    video[0].resolve(failed('First failure.'));
    await settle();
    dom.byId('tempo-dismiss').dispatch('click');
    expect(live()).toBe('');
    pickSeparate('a', 'y.wav');
    separate[0].resolve(failed('Second failure.'));
    await settle();
    expect(live()).toContain('Second failure.');
    expect(live()).not.toContain('First failure.');
  });

  it('still drops results from an earlier show()', async () => {
    page.show(clipA, clipB, { A: file('a.mp4'), B: null });
    page.show(clipA, clipB);
    video[0].resolve(estimate(90));
    await settle();
    expect(bpm('a')).not.toContain('90.0');
    expect(detectors.every((d) => d.disposed)).toBe(true);
  });
});
