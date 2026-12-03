// Share panel wiring (task 5.5, Requirements 33.9, 34.4 to 34.6, 35.1, 35.2) under the fake DOM.
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeDom, FakeElement } from './fakeDom';
import { mountSharePanel, type SharePanelHost } from '../src/ui/sharePanel';
import { formatChoice, recordingSupportStatus, type RecordingFormat } from '../src/share/recorder';

let dom: ReturnType<typeof installFakeDom> | null = null;
afterEach(() => { dom?.uninstall(); dom = null; });

function host(locks: boolean[] = []): SharePanelHost {
  return {
    canvas: {} as HTMLCanvasElement,
    outputLengthSeconds: () => 5,
    blocker: () => null,
    openAudioTap: () => ({ error: 'no audio in this test' }),
    audioClockMs: () => 0,
    restartPlayback: () => {},
    lockControls: (l) => { locks.push(l); },
  };
}

const WEBM: RecordingFormat = { container: 'WebM', extension: 'webm', mimeType: 'video/webm' };
const MP4: RecordingFormat = { container: 'MP4', extension: 'mp4', mimeType: 'video/mp4' };

describe('share panel', () => {
  it('under the fake DOM (no MediaRecorder) shows the not-supported message and hides Record', () => {
    dom = installFakeDom();
    const root = new FakeElement();
    const panel = mountSharePanel(root as unknown as HTMLElement, host());
    expect(root.querySelector('#share-support-message').textContent).toBe(recordingSupportStatus(false, false).supported ? '' : 'Recording is not supported in this browser.');
    expect(root.querySelector('#share-controls').hidden).toBe(true);
    expect(panel.isRecording()).toBe(false);
  });

  it('shows the picker and the MP4 note only when both formats are supported', () => {
    dom = installFakeDom();
    const both = new FakeElement();
    mountSharePanel(both as unknown as HTMLElement, host(), { support: { supported: true, formats: [WEBM, MP4] } });
    expect(both.querySelector('#share-format').hidden).toBe(false);
    expect(both.querySelector('#share-format-note').textContent).toBe(formatChoice([WEBM, MP4]).note);
    const one = new FakeElement();
    mountSharePanel(one as unknown as HTMLElement, host(), { support: { supported: true, formats: [MP4] } });
    expect(one.querySelector('#share-format').hidden).toBe(true);
    expect(one.querySelector('#share-format-single').textContent).toContain('MP4');
  });

  it('disables Record and shows the reason when the page cannot record, and a failed audio tap is visible', () => {
    dom = installFakeDom();
    const root = new FakeElement();
    const h = { ...host(), blocker: () => 'Set a tempo first.' };
    mountSharePanel(root as unknown as HTMLElement, h, { support: { supported: true, formats: [WEBM] } });
    expect(root.querySelector('#btn-record').disabled).toBe(true);
    expect(root.querySelector('#share-record-note').textContent).toBe('Set a tempo first.');

    const root2 = new FakeElement();
    mountSharePanel(root2 as unknown as HTMLElement, host(), { support: { supported: true, formats: [WEBM] } });
    root2.querySelector('#btn-record').dispatch('click');
    expect(root2.querySelector('#share-error').textContent).toBe('no audio in this test');
  });

  it('locks the controls while recording and unlocks them on a recorder error', () => {
    dom = installFakeDom();
    const root = new FakeElement();
    const locks: boolean[] = [];
    let fail: ((m: string) => void) | null = null;
    const h: SharePanelHost = {
      ...host(locks),
      openAudioTap: () => ({ destination: {} as MediaStreamAudioDestinationNode, release: () => {} }),
    };
    mountSharePanel(root as unknown as HTMLElement, h, {
      support: { supported: true, formats: [WEBM, MP4] },
      createRecorder: () => ({
        start: () => {},
        stop: () => {},
        cancel: () => {},
        onProgress: () => {},
        onComplete: () => {},
        onError: (cb) => { fail = cb; },
      }),
    });
    root.querySelector('#btn-record').dispatch('click');
    expect(locks).toEqual([true]);
    expect(root.querySelector('#rad-format-webm').disabled).toBe(true);
    expect(root.querySelector('#rad-format-mp4').disabled).toBe(true);
    fail!('Recording failed: boom');
    expect(locks).toEqual([true, false]);
    expect(root.querySelector('#rad-format-webm').disabled).toBe(false);
    expect(root.querySelector('#share-error').textContent).toBe('Recording failed: boom');
  });
});
