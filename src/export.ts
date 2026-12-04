// Page driven by scripts/exportSamples.mjs (Requirement 16.13). Extracts one
// video per file input and stores the Sample_Clip_File text on window.__export.
import { checkModel } from './extract/modelCheck';
import { createPoseLandmarker, Pose_Extractor } from './extract/poseExtractor';
import { loadVideo, releaseVideo } from './extract/loadVideo';
import { serializeSampleClip } from './extract/sampleClip';

type Slot = 'a' | 'b';
type ExportResult =
  | { ok: true; json: string; frames: number; missing: number }
  | { ok: false; error: string };

declare global {
  interface Window {
    __export: { a?: ExportResult; b?: ExportResult };
    reportProgress?: (text: string) => void;
  }
}

window.__export = {};

const progressEl = document.getElementById('progress');

function report(text: string): void {
  if (progressEl) progressEl.textContent = text;
  window.reportProgress?.(text);
}

// Error text never contains the video file name or path (Requirement 16.20).
async function exportClip(slot: Slot, file: File): Promise<ExportResult> {
  const name = `Clip ${slot.toUpperCase()}`;
  const url = URL.createObjectURL(file);
  let video: HTMLVideoElement | null = null;
  try {
    const modelError = await checkModel();
    if (modelError) return { ok: false, error: modelError };

    try {
      video = await loadVideo(url);
    } catch {
      return { ok: false, error: `${name}: the video could not be decoded.` };
    }

    let landmarker;
    try {
      landmarker = await createPoseLandmarker();
    } catch (e) {
      return { ok: false, error: `Pose_Landmarker initialisation failed: ${e instanceof Error ? e.message : String(e)}` };
    }

    try {
      const raw = await new Pose_Extractor(landmarker).extract(video, (p) => {
        report(`${name}: ${p.processed} / ${p.total} frames`);
      });
      const frames = raw.frames.length;
      const missing = raw.frames.filter((f) => f === null).length;
      if (frames === 0 || missing === frames) {
        return { ok: false, error: `${name}: no pose was detected in any frame.` };
      }
      const json = serializeSampleClip(raw, { videoWidth: video.videoWidth, videoHeight: video.videoHeight });
      return { ok: true, json, frames, missing };
    } catch (e) {
      return { ok: false, error: `${name}: extraction failed: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      landmarker.close();
    }
  } finally {
    if (video) releaseVideo(video);
    URL.revokeObjectURL(url);
  }
}

let queue: Promise<void> = Promise.resolve();

function bind(slot: Slot): void {
  const input = document.getElementById(`file-${slot}`) as HTMLInputElement;
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    queue = queue.then(async () => {
      try {
        window.__export[slot] = await exportClip(slot, file);
      } catch (e) {
        window.__export[slot] = { ok: false, error: `Clip ${slot.toUpperCase()}: ${e instanceof Error ? e.message : String(e)}` };
      }
    });
  });
}

bind('a');
bind('b');
