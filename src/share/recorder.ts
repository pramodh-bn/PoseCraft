// Recording format logic for Stage M4 (Requirements 34 and 35).
// Pure: no DOM access at import time, no network. Browser probes are injectable
// so the logic can run in Node. The recorder itself (task 5.4) is added below later.

export type Container = 'WebM' | 'MP4';

export interface RecordingFormat {
  container: Container;
  extension: 'webm' | 'mp4';
  /** The first supported candidate MIME type for this container. */
  mimeType: string;
}

/** Candidate MIME types per container, best first. */
export const CANDIDATES: Readonly<
  Record<Container, { extension: 'webm' | 'mp4'; mimeTypes: readonly string[] }>
> = {
  WebM: {
    extension: 'webm',
    mimeTypes: [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ],
  },
  MP4: {
    extension: 'mp4',
    mimeTypes: [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/mp4;codecs=h264,aac',
      'video/mp4;codecs=avc1.42E01E,opus',
      'video/mp4;codecs=avc1,opus',
      'video/mp4;codecs=h264,opus',
      'video/mp4;codecs=avc1',
      'video/mp4',
    ],
  },
};

export const MP4_NOTE = 'MP4 is the better choice for uploading to TikTok or playing on an iPhone.';
export const NOT_SUPPORTED_MESSAGE = 'Recording is not supported in this browser.';
export const NO_FORMATS_MESSAGE =
  'Recording is not supported: this browser offers neither WebM nor MP4.';

type IsTypeSupported = (mimeType: string) => boolean;

function defaultIsTypeSupported(mimeType: string): boolean {
  const mr = (globalThis as { MediaRecorder?: { isTypeSupported?: IsTypeSupported } }).MediaRecorder;
  return typeof mr?.isTypeSupported === 'function' ? mr.isTypeSupported(mimeType) : false;
}

/** 34.2: WebM first when present, then MP4. An empty array means nothing can be recorded (35.2). */
export function supportedRecordingFormats(
  isTypeSupported: IsTypeSupported = defaultIsTypeSupported,
): RecordingFormat[] {
  const formats: RecordingFormat[] = [];
  for (const container of ['WebM', 'MP4'] as const) {
    const { extension, mimeTypes } = CANDIDATES[container];
    const mimeType = mimeTypes.find((t) => {
      try {
        return isTypeSupported(t) === true;
      } catch {
        return false;
      }
    });
    if (mimeType !== undefined) formats.push({ container, extension, mimeType });
  }
  return formats;
}

export interface FormatChoice {
  formats: RecordingFormat[];
  /** True only when both WebM and MP4 are supported (34.4). */
  showPicker: boolean;
  /** WebM when available unless the user picked MP4; the only format otherwise; null when none. */
  selected: RecordingFormat | null;
  /** The MP4 note of 34.5, only when the picker is shown. */
  note: string | null;
  /** The single-format line of 34.6, only when exactly one format is supported. */
  singleFormatLine: string | null;
}

export function formatChoice(formats: RecordingFormat[], userPick?: Container): FormatChoice {
  const webm = formats.find((f) => f.container === 'WebM');
  const mp4 = formats.find((f) => f.container === 'MP4');
  const showPicker = webm !== undefined && mp4 !== undefined;
  let selected: RecordingFormat | null;
  if (showPicker) selected = userPick === 'MP4' ? mp4! : webm!;
  else selected = webm ?? mp4 ?? null;
  return {
    formats,
    showPicker,
    selected,
    note: showPicker ? MP4_NOTE : null,
    singleFormatLine:
      !showPicker && selected
        ? `Recording format: ${selected.container} (the only format this browser can record)`
        : null,
  };
}

export type RecordingSupport =
  | { supported: true; formats: RecordingFormat[] }
  | { supported: false; message: string };

function defaultHasMediaRecorder(): boolean {
  return typeof (globalThis as { MediaRecorder?: unknown }).MediaRecorder !== 'undefined';
}

function defaultHasCaptureStream(): boolean {
  const canvas = (globalThis as { HTMLCanvasElement?: { prototype?: { captureStream?: unknown } } })
    .HTMLCanvasElement;
  return typeof canvas?.prototype?.captureStream === 'function';
}

/** 35.1 and 35.2: decide whether the record control is shown. */
export function recordingSupportStatus(
  hasMediaRecorder: boolean = defaultHasMediaRecorder(),
  hasCaptureStream: boolean = defaultHasCaptureStream(),
  getFormats: () => RecordingFormat[] = () => supportedRecordingFormats(),
): RecordingSupport {
  if (!hasMediaRecorder || !hasCaptureStream) {
    return { supported: false, message: NOT_SUPPORTED_MESSAGE };
  }
  const formats = getFormats();
  if (formats.length === 0) return { supported: false, message: NO_FORMATS_MESSAGE };
  return { supported: true, formats };
}

/**
 * Reads the produced container from a Blob `type` or a recorder `mimeType`
 * (for example "video/webm;codecs=vp9,opus"). Returns null when it is neither WebM nor MP4.
 */
export function containerFromMimeType(mimeType: string | null | undefined): Container | null {
  if (!mimeType) return null;
  const base = mimeType.split(';')[0].trim().toLowerCase();
  if (base === 'video/webm' || base === 'audio/webm') return 'WebM';
  if (base === 'video/mp4' || base === 'audio/mp4') return 'MP4';
  return null;
}

export function extensionFor(container: Container): 'webm' | 'mp4' {
  return CANDIDATES[container].extension;
}

/** 34.3: file name with the extension that matches the container. */
export function buildFileName(container: Container, baseName = 'mashup'): string {
  return `${baseName}.${extensionFor(container)}`;
}

export interface ProducedFormatReport {
  /** Container the recorder produced; null if the reported mimeType was not WebM or MP4. */
  produced: Container | null;
  /** Container the user chose (or the single format used). */
  chosen: Container;
  /** Extension for the download: the produced one, or the chosen one when production is unknown. */
  extension: 'webm' | 'mp4';
  fileName: string;
  /** True when produced is known and differs from chosen (34.7). */
  mismatch: boolean;
  /** Text for the report (34.1, 34.7). */
  message: string;
}

/** 34.1, 34.3, 34.7: describe what the recorder actually produced. */
export function describeProducedFormat(
  chosen: Container,
  mimeType: string | null | undefined,
  baseName = 'mashup',
): ProducedFormatReport {
  const produced = containerFromMimeType(mimeType);
  if (produced === null) {
    const extension = extensionFor(chosen);
    return {
      produced: null,
      chosen,
      extension,
      fileName: `${baseName}.${extension}`,
      mismatch: false,
      message: `The browser did not report the recorded format. The file is named as ${chosen}.`,
    };
  }
  const mismatch = produced !== chosen;
  return {
    produced,
    chosen,
    extension: extensionFor(produced),
    fileName: buildFileName(produced, baseName),
    mismatch,
    message: mismatch
      ? `You chose ${chosen}; the browser produced ${produced}.`
      : `Recorded as ${produced}`,
  };
}
