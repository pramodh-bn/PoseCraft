// Startup check for the locally served Pose_Landmarker model (Requirement 1.5).
// Same-origin request only; no video or landmark data is sent (Requirement 2.2).

// BASE_URL is '/' in dev and the configured base (BASE_PATH) in a build; it always ends with '/'.
const BASE = import.meta.env.BASE_URL;
export const MODEL_PATH = `mediapipe/model/pose_landmarker.task`;
export const WASM_PATH = `mediapipe/wasm`;
export const FETCH_COMMAND = 'npm run fetch-model';

export function missingModelMessage(path: string = MODEL_PATH): string {
  return `Pose model file missing: ${path}. Run "${FETCH_COMMAND}" and reload the page.`;
}

// Returns null when the model file is present, otherwise a message naming the
// missing file and the Fetch_Command.
export async function checkModel(path: string = MODEL_PATH): Promise<string | null> {
  try {
    const res = await fetch(path, { method: 'HEAD' });
    const type = res.headers.get('content-type') ?? '';
    // Vite's dev server answers unknown paths with index.html (200, text/html).
    if (!res.ok || type.includes('text/html')) return missingModelMessage(path);
    return null;
  } catch {
    return missingModelMessage(path);
  }
}
