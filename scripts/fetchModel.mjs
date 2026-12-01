// Fetch_Command: `npm run fetch-model`.
// Downloads the Pose_Landmarker task file into public/mediapipe/model/ and copies
// the WebAssembly files from @mediapipe/tasks-vision into public/mediapipe/wasm/,
// so Vite serves both locally and the page needs no network after this step.
import { copyFile, mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';
// POSE_MODEL_URL overrides the default (used to verify the failure path).
const modelUrl = process.env.POSE_MODEL_URL || DEFAULT_MODEL_URL;
const modelDir = join(root, 'public', 'mediapipe', 'model');
const modelPath = join(modelDir, 'pose_landmarker.task');
const wasmSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const wasmDir = join(root, 'public', 'mediapipe', 'wasm');

function fail(url, err) {
  const detail = err instanceof Error ? (err.cause ? `${err.message} (${err.cause.message ?? err.cause})` : err.message) : String(err);
  console.error(`fetch-model failed.\nURL: ${url}\nError: ${detail}`);
  process.exit(1);
}

async function downloadModel() {
  let res;
  try {
    res = await fetch(modelUrl);
  } catch (err) {
    fail(modelUrl, err);
  }
  if (!res.ok) fail(modelUrl, new Error(`HTTP ${res.status} ${res.statusText}`));
  try {
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0) throw new Error('downloaded file is empty');
    await mkdir(modelDir, { recursive: true });
    const tmp = `${modelPath}.part`;
    await writeFile(tmp, bytes);
    await rename(tmp, modelPath);
    console.log(`Model saved: ${modelPath} (${bytes.length} bytes)`);
  } catch (err) {
    fail(modelUrl, err);
  }
}

async function copyWasm() {
  try {
    await mkdir(wasmDir, { recursive: true });
    const files = await readdir(wasmSrc);
    for (const f of files) await copyFile(join(wasmSrc, f), join(wasmDir, f));
    console.log(`WASM files copied: ${files.length} to ${wasmDir}`);
  } catch (err) {
    fail(wasmSrc, new Error(`${err.message}. Run "npm install" first.`));
  }
}

await downloadModel();
await copyWasm();
