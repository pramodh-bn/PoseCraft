import { describe, expect, it } from 'vitest';
import {
  MP4_NOTE,
  NOT_SUPPORTED_MESSAGE,
  NO_FORMATS_MESSAGE,
  buildFileName,
  containerFromMimeType,
  describeProducedFormat,
  extensionFor,
  formatChoice,
  recordingSupportStatus,
  supportedRecordingFormats,
} from '../src/share/recorder';

const both = (t: string) => t.startsWith('video/webm') || t.startsWith('video/mp4');
const webmOnly = (t: string) => t.startsWith('video/webm');
const mp4Only = (t: string) => t.startsWith('video/mp4');
const none = () => false;

describe('recording formats (Requirements 34, 35)', () => {
  it('both formats: picker shown, WebM default, MP4 note, user can pick MP4', () => {
    const formats = supportedRecordingFormats(both);
    expect(formats.map((f) => f.container)).toEqual(['WebM', 'MP4']);
    const choice = formatChoice(formats);
    expect(choice.showPicker).toBe(true);
    expect(choice.selected?.container).toBe('WebM');
    expect(choice.note).toBe(MP4_NOTE);
    expect(choice.singleFormatLine).toBeNull();
    expect(formatChoice(formats, 'MP4').selected?.container).toBe('MP4');
    expect(formatChoice(formats, 'WebM').selected?.container).toBe('WebM');
  });

  it('WebM only: no picker, no note, WebM named', () => {
    const choice = formatChoice(supportedRecordingFormats(webmOnly));
    expect(choice.showPicker).toBe(false);
    expect(choice.note).toBeNull();
    expect(choice.selected?.container).toBe('WebM');
    expect(choice.singleFormatLine).toContain('WebM');
    expect(formatChoice(supportedRecordingFormats(webmOnly), 'MP4').selected?.container).toBe('WebM');
  });

  it('MP4 only (Safari-like): no picker, MP4 named', () => {
    const choice = formatChoice(supportedRecordingFormats(mp4Only));
    expect(choice.showPicker).toBe(false);
    expect(choice.selected?.container).toBe('MP4');
    expect(choice.singleFormatLine).toContain('MP4');
    expect(choice.note).toBeNull();
  });

  it('picks the first supported candidate per container', () => {
    const formats = supportedRecordingFormats((t) => t === 'video/webm;codecs=vp8' || t === 'video/mp4');
    expect(formats.map((f) => f.mimeType)).toEqual(['video/webm;codecs=vp8', 'video/mp4']);
  });

  it('no formats: empty list, no selection, control hidden with message', () => {
    const formats = supportedRecordingFormats(none);
    expect(formats).toEqual([]);
    const choice = formatChoice(formats);
    expect(choice.selected).toBeNull();
    expect(choice.showPicker).toBe(false);
    expect(choice.singleFormatLine).toBeNull();
    const status = recordingSupportStatus(true, true, () => formats);
    expect(status).toEqual({ supported: false, message: NO_FORMATS_MESSAGE });
  });

  it('a throwing isTypeSupported counts as unsupported', () => {
    const boom = () => {
      throw new Error('nope');
    };
    expect(supportedRecordingFormats(boom)).toEqual([]);
    const partial = supportedRecordingFormats((t) => {
      if (t.startsWith('video/webm')) throw new Error('nope');
      return true;
    });
    expect(partial.map((f) => f.container)).toEqual(['MP4']);
  });

  it('missing MediaRecorder or captureStream hides the control with the message', () => {
    const getFormats = () => supportedRecordingFormats(both);
    expect(recordingSupportStatus(false, true, getFormats)).toEqual({
      supported: false,
      message: NOT_SUPPORTED_MESSAGE,
    });
    expect(recordingSupportStatus(true, false, getFormats)).toEqual({
      supported: false,
      message: NOT_SUPPORTED_MESSAGE,
    });
    expect(recordingSupportStatus(false, false, getFormats).supported).toBe(false);
  });

  it('supported status carries the formats', () => {
    const status = recordingSupportStatus(true, true, () => supportedRecordingFormats(both));
    expect(status.supported).toBe(true);
    if (status.supported) expect(status.formats).toHaveLength(2);
  });

  it('parses the container from a MIME type with codecs and any case', () => {
    expect(containerFromMimeType('video/webm;codecs=vp9,opus')).toBe('WebM');
    expect(containerFromMimeType('Video/MP4; codecs="avc1.42E01E, mp4a.40.2"')).toBe('MP4');
    expect(containerFromMimeType('VIDEO/WEBM')).toBe('WebM');
    expect(containerFromMimeType('video/ogg')).toBeNull();
  });

  it('builds file names with the matching extension', () => {
    expect(extensionFor('WebM')).toBe('webm');
    expect(extensionFor('MP4')).toBe('mp4');
    expect(buildFileName('WebM')).toBe('mashup.webm');
    expect(buildFileName('MP4')).toBe('mashup.mp4');
    expect(buildFileName('MP4', 'clip')).toBe('clip.mp4');
  });

  it('produced format matches the choice: no mismatch', () => {
    const r = describeProducedFormat('WebM', 'video/webm;codecs=vp9,opus');
    expect(r.mismatch).toBe(false);
    expect(r.fileName).toBe('mashup.webm');
    expect(r.message).toContain('WebM');
  });

  it('produced format differs from the choice: both shown, file named by produced', () => {
    const r = describeProducedFormat('MP4', 'video/webm;codecs=vp8');
    expect(r.mismatch).toBe(true);
    expect(r.produced).toBe('WebM');
    expect(r.chosen).toBe('MP4');
    expect(r.extension).toBe('webm');
    expect(r.fileName).toBe('mashup.webm');
    expect(r.message).toContain('MP4');
    expect(r.message).toContain('WebM');
  });

  it('empty or unknown produced type: named by the chosen container, no mismatch', () => {
    for (const type of ['', undefined, null, 'application/octet-stream']) {
      const r = describeProducedFormat('MP4', type);
      expect(r.produced).toBeNull();
      expect(r.mismatch).toBe(false);
      expect(r.fileName).toBe('mashup.mp4');
      expect(r.message).toContain('MP4');
    }
  });
});
