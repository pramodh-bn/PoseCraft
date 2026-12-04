// GPU vs CPU delegate comparison: `npm run compare-delegates -- clips/a.mp4 [--seconds 6]`
// (Requirements 47.4, 47.5). Starts Vite on loopback, opens headless Chrome/Edge, extracts one
// local clip with the GPU delegate and with the CPU delegate, and prints the landmark differences,
// the extraction time per frame of each delegate and the BPM comparison. The clip is read from
// this machine through the local dev server only. Nothing is sent anywhere. Never commit the clip.
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function exists(p) { try { await fs.access(p); return true; } catch { return false; } }

async function findBrowser() {
  const env = process.env;
  if (env.CHROME_PATH) return env.CHROME_PATH;
  const list = [];
  for (const base of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]) {
    if (!base) continue;
    list.push(path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  list.push('/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium');
  for (const c of list) if (await exists(c)) return c;
  throw new Error('No Chrome or Edge executable found. Install one or set CHROME_PATH.');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

const args = process.argv.slice(2);
const secIdx = args.indexOf('--seconds');
const seconds = secIdx >= 0 ? Number(args.splice(secIdx, 2)[1]) : 0; // 0 = whole clip
const clipArg = args[0];
if (!clipArg) { console.error('Usage: npm run compare-delegates -- <clip.mp4> [--seconds N]'); process.exit(2); }
const clipPath = path.resolve(root, clipArg);
if (!(await exists(clipPath))) { console.error(`Clip not found: ${clipPath}`); process.exit(2); }
const clipUrl = '/' + path.relative(root, clipPath).split(path.sep).join('/');

const port = await freePort();
const server = await createServer({ root, server: { host: '127.0.0.1', port, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await puppeteer.launch({
  executablePath: await findBrowser(),
  headless: true,
  args: process.env.COMPARE_ARGS ? process.env.COMPARE_ARGS.split(' ') : [],
});
let failed = false;
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[page ${m.type()}] ${m.text()}`); });
  const requests = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.goto(`http://127.0.0.1:${port}/export.html`, { waitUntil: 'load' });

  const result = await page.evaluate(async (url, secs) => {
    const { createPoseLandmarker, Pose_Extractor } = await import('/src/extract/poseExtractor.ts');
    const { loadVideo } = await import('/src/extract/loadVideo.ts');
    const { compareLandmarkSets, withinGpuTolerance } = await import('/src/extract/delegateCompare.ts');
    const { fillGaps, smoothClip } = await import('/src/extract/smoothing.ts');
    const { estimateMotionTempo } = await import('/src/extract/motionTempo.ts');

    const video = await loadVideo(url);
    const range = secs > 0 ? { startSeconds: 0, endSeconds: Math.min(secs, video.duration) } : undefined;
    const keep = (l) => l.map((p) => ({ x: p.x, y: p.y, z: p.z }));

    async function run(forceCpu) {
      let info = null;
      const lm = await createPoseLandmarker((i) => { info = i; }, { forceCpu });
      const captured = [];
      const detect = lm.detectForVideo.bind(lm);
      lm.detectForVideo = (v, ts) => {
        const r = detect(v, ts);
        captured.push(r.landmarks[0] && r.worldLandmarks[0]
          ? { image: keep(r.landmarks[0]), world: keep(r.worldLandmarks[0]) } : null);
        return r;
      };
      const t0 = performance.now();
      const raw = await new Pose_Extractor(lm).extract(video, () => {}, range);
      const ms = performance.now() - t0;
      lm.close();
      const { filled } = fillGaps(smoothClip(raw.frames));
      const clip = { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
      const tempo = clip.frames.length ? await estimateMotionTempo(clip) : null;
      return { info, captured, frames: raw.frames.length, ms, msPerFrame: ms / Math.max(1, raw.frames.length), bpm: tempo ? tempo.bpm : null };
    }

    const gpu = await run(false);
    const cpu = await run(true);
    const cmp = compareLandmarkSets(gpu.captured, cpu.captured);
    const bpmDiff = gpu.bpm && cpu.bpm ? Math.abs(gpu.bpm - cpu.bpm) / cpu.bpm : null;
    const strip = ({ captured, ...rest }) => rest;
    return { gpu: strip(gpu), cpu: strip(cpu), cmp, withinTolerance: withinGpuTolerance(cmp), bpmDiff };
  }, clipUrl, seconds);

  console.log(JSON.stringify(result, null, 2));
  const external = requests.filter((u) => !u.startsWith(`http://127.0.0.1:${port}/`) && !u.startsWith('data:') && !u.startsWith('blob:'));
  console.log(`Requests to other origins: ${external.length}`);
  if (result.gpu.info?.delegate !== 'GPU') {
    console.log(`GPU delegate was NOT used in this browser (${result.gpu.info?.fallbackCause ?? 'no cause'}). The comparison above is CPU against CPU.`);
  }
  console.log(`Landmarks within GPU_Tolerance: ${result.withinTolerance}`);
  console.log(`BPM difference: ${result.bpmDiff === null ? 'n/a (no estimate)' : (result.bpmDiff * 100).toFixed(2) + ' % (limit 3 %)'}`);
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
