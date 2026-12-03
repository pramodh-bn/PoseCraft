// THROWAWAY spike page (branch spike/rtmw, never merged). Everything runs locally; nothing is uploaded.
// Passes (run by scripts/spikeRtmw.mjs through window.__run):
//   mp:   MediaPipe Pose Landmarker (CPU or GPU delegate), image landmarks + timing
//   rtmw: RTMW-x (384x288) on the MediaPipe person box, onnxruntime-web (webgpu or wasm)
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import * as ort from 'onnxruntime-web/webgpu';
import { loadVideo } from '../extract/loadVideo';
import { MODEL_PATH, WASM_PATH } from '../extract/modelCheck';

const FPS = 30;
const IN_W = 288;
const IN_H = 384;
const MEAN = [123.675, 116.28, 103.53];
const STD = [58.395, 57.12, 57.375];
const SPLIT = 2;
const RTMW_URL = '/spike-cache/rtmw/end2end.onnx';

let video: HTMLVideoElement | null = null;
const progress = document.getElementById('progress')!;
const log = (t: string) => { progress.textContent = t; (window as any).reportProgress?.(t); };

function seekTo(v: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const ok = () => { v.removeEventListener('error', bad); resolve(); };
    const bad = () => { v.removeEventListener('seeked', ok); reject(new Error('seek')); };
    v.addEventListener('seeked', ok, { once: true });
    v.addEventListener('error', bad, { once: true });
    v.currentTime = time;
  });
}

document.getElementById('file')!.addEventListener('change', async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  video = await loadVideo(URL.createObjectURL(f));
  video.pause();
  (window as any).__videoReady = { w: video.videoWidth, h: video.videoHeight, total: Math.floor(video.duration * FPS) };
});

interface Opts { pass: 'mp' | 'rtmw'; delegate?: 'CPU' | 'GPU'; ep?: 'webgpu' | 'wasm'; boxes?: number[][]; limit?: number; }

async function runMp(delegate: 'CPU' | 'GPU') {
  const v = video!;
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
  const lm = await PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_PATH, delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
  });
  const total = Math.floor(v.duration * FPS);
  const frames: (number[][] | null)[] = [];
  const detectMs: number[] = [];
  let seekMs = 0;
  const t0 = performance.now();
  let last = -1;
  for (let i = 0; i < total; i++) {
    const s0 = performance.now();
    await seekTo(v, i / FPS);
    seekMs += performance.now() - s0;
    const ts = Math.max(last + 1, Math.round((i / FPS) * 1000));
    last = ts;
    const d0 = performance.now();
    const r = lm.detectForVideo(v, ts);
    detectMs.push(performance.now() - d0);
    const img = r.landmarks[0];
    frames.push(img ? img.map((p) => [p.x, p.y, p.visibility ?? 0]) : null);
    if (i % 10 === 0) log(`mp ${delegate} ${i}/${total}`);
    await new Promise((res) => setTimeout(res, 0));
  }
  const wallMs = performance.now() - t0;
  lm.close();
  return { frames, detectMs, seekMs, wallMs, w: v.videoWidth, h: v.videoHeight };
}

function boxFromLandmarks(lms: number[][], w: number, h: number): number[] {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of lms) {
    x0 = Math.min(x0, p[0] * w); x1 = Math.max(x1, p[0] * w);
    y0 = Math.min(y0, p[1] * h); y1 = Math.max(y1, p[1] * h);
  }
  return [x0, y0, x1, y1];
}

async function runRtmw(ep: 'webgpu' | 'wasm', boxes: (number[] | null)[]) {
  const v = video!;
  ort.env.wasm.wasmPaths = '/node_modules/onnxruntime-web/dist/';
  ort.env.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 1);
  const c0 = performance.now();
  const session = await ort.InferenceSession.create(RTMW_URL, { executionProviders: [ep], graphOptimizationLevel: 'all' });
  const loadMs = performance.now() - c0;

  const canvas = document.createElement('canvas');
  canvas.width = IN_W; canvas.height = IN_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const input = new Float32Array(3 * IN_H * IN_W);

  const total = Math.min(boxes.length, Math.floor(v.duration * FPS));
  const frames: (number[][] | null)[] = [];
  const preMs: number[] = [], runMs: number[] = [], postMs: number[] = [];
  let seekMs = 0;
  const t0 = performance.now();
  for (let i = 0; i < total; i++) {
    const s0 = performance.now();
    await seekTo(v, i / FPS);
    seekMs += performance.now() - s0;
    const box = boxes[i];
    if (!box) { frames.push(null); continue; }

    const p0 = performance.now();
    const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
    let bw = box[2] - box[0], bh = box[3] - box[1];
    // fix aspect to 288:384 then pad 1.25 (as rtmlib / MMPose top-down preprocessing)
    const aspect = IN_W / IN_H;
    if (bw > bh * aspect) bh = bw / aspect; else bw = bh * aspect;
    bw *= 1.25; bh *= 1.25;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, IN_W, IN_H);
    ctx.drawImage(v, cx - bw / 2, cy - bh / 2, bw, bh, 0, 0, IN_W, IN_H);
    const px = ctx.getImageData(0, 0, IN_W, IN_H).data;
    const plane = IN_W * IN_H;
    for (let k = 0; k < plane; k++) {
      input[k] = (px[k * 4] - MEAN[0]) / STD[0];
      input[plane + k] = (px[k * 4 + 1] - MEAN[1]) / STD[1];
      input[2 * plane + k] = (px[k * 4 + 2] - MEAN[2]) / STD[2];
    }
    const tensor = new ort.Tensor('float32', input, [1, 3, IN_H, IN_W]);
    const r0 = performance.now();
    preMs.push(r0 - p0);
    const out = await session.run({ input: tensor });
    const xs = await out.simcc_x.getData() as Float32Array;
    const ys = await out.simcc_y.getData() as Float32Array;
    const q0 = performance.now();
    runMs.push(q0 - r0);
    const K = out.simcc_x.dims[1] as number;
    const WX = out.simcc_x.dims[2] as number;
    const WY = out.simcc_y.dims[2] as number;
    const kp: number[][] = [];
    for (let j = 0; j < K; j++) {
      let bx = 0, mx = -1e9, by = 0, my = -1e9;
      for (let a = 0; a < WX; a++) { const val = xs[j * WX + a]; if (val > mx) { mx = val; bx = a; } }
      for (let a = 0; a < WY; a++) { const val = ys[j * WY + a]; if (val > my) { my = val; by = a; } }
      const lx = bx / SPLIT, ly = by / SPLIT;
      kp.push([
        (lx / IN_W) * bw + cx - bw / 2,
        (ly / IN_H) * bh + cy - bh / 2,
        0.5 * (mx + my),
      ]);
    }
    postMs.push(performance.now() - q0);
    frames.push(kp);
    if (i % 10 === 0) log(`rtmw ${ep} ${i}/${total}`);
  }
  const wallMs = performance.now() - t0;
  await session.release();
  return { frames, preMs, runMs, postMs, seekMs, wallMs, loadMs, ep, w: v.videoWidth, h: v.videoHeight };
}

(window as any).__run = async (o: Opts) => {
  try {
    if (o.pass === 'mp') return { ok: true, ...(await runMp(o.delegate ?? 'CPU')) };
    const boxes = o.boxes!.map((b) => (b && b.length ? b : null));
    return { ok: true, ...(await runRtmw(o.ep ?? 'wasm', boxes)) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
};
(window as any).__ready = true;

export { boxFromLandmarks };
