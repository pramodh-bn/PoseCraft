// THROWAWAY spike driver (branch spike/rtmw). Usage: node scripts/spikeRtmw.mjs <clipPath> <name> [passes]
// passes: comma list of mp-cpu, mp-gpu, rtmw-webgpu, rtmw-wasm (default all). Needs mp-cpu results for boxes.
// Writes spike-cache/<name>-<pass>.json (git-ignored, local only).
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = path.join(root, 'spike-cache');
const [clip, name, passArg] = process.argv.slice(2);
const passes = (passArg ?? 'mp-cpu,rtmw-webgpu,rtmw-wasm,mp-gpu').split(',');
const limit = Number(process.argv[6] ?? process.argv[5] ?? 0);

const edge = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']]
  .filter(Boolean).map((b) => path.join(b, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
let exe;
for (const c of edge) { try { await fs.access(c); exe = c; break; } catch { /* next */ } }
if (!exe) throw new Error('Edge not found');

const port = await new Promise((res) => {
  const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});
const server = await createServer({
  root, logLevel: 'warn',
  server: {
    host: '127.0.0.1', port, strictPort: true, open: false,
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
    fs: { strict: false },
  },
});
await server.listen();
const browser = await puppeteer.launch({
  executablePath: exe, headless: true, protocolTimeout: 0,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--enable-unsafe-webgpu', '--enable-features=WebGPU', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('Page error:', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.error('console:', m.text()); });
  // Any request that leaves localhost is a bug in this spike.
  page.on('request', (r) => { if (!r.url().startsWith(`http://127.0.0.1:${port}`) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) console.error('NON-LOCAL REQUEST', r.url()); });
  await page.goto(`http://127.0.0.1:${port}/spike.html`);
  await page.waitForFunction('window.__ready === true');
  if (await page.evaluate(() => crossOriginIsolated)) console.log('crossOriginIsolated: true');
  const gpu = await page.evaluate(async () => {
    if (!navigator.gpu) return 'no navigator.gpu';
    const a = await navigator.gpu.requestAdapter();
    if (!a) return 'no adapter';
    const i = a.info ?? {};
    return `${i.vendor ?? ''} ${i.architecture ?? ''} ${i.description ?? ''}`.trim() || 'adapter ok';
  });
  console.log('WebGPU:', gpu);
  const input = await page.waitForSelector('#file');
  await input.uploadFile(path.resolve(clip));
  await page.waitForFunction('window.__videoReady', { timeout: 60000 });
  console.log('video', await page.evaluate(() => window.__videoReady));
  let last = '';
  await page.exposeFunction('reportProgress', (t) => { if (t !== last) { last = t; process.stdout.write(`\r${t}   `); } });

  const mpFile = path.join(cache, `${name}-mp-cpu.json`);
  for (const p of passes) {
    let opts;
    if (p === 'mp-cpu') opts = { pass: 'mp', delegate: 'CPU' };
    else if (p === 'mp-gpu') opts = { pass: 'mp', delegate: 'GPU' };
    else {
      const mp = JSON.parse(await fs.readFile(mpFile, 'utf8'));
      let boxes = mp.frames.map((f) => {
        if (!f) return null;
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        for (const q of f) { x0 = Math.min(x0, q[0] * mp.w); x1 = Math.max(x1, q[0] * mp.w); y0 = Math.min(y0, q[1] * mp.h); y1 = Math.max(y1, q[1] * mp.h); }
        return [x0, y0, x1, y1];
      });
      if (limit) boxes = boxes.slice(0, limit);
      opts = { pass: 'rtmw', ep: p.replace('rtmw-', ''), boxes };
    }
    const t = Date.now();
    const res = await page.evaluate((o) => window.__run(o), opts);
    process.stdout.write('\n');
    if (!res.ok) { console.error(`${p} failed: ${res.error}`); continue; }
    await fs.writeFile(path.join(cache, `${name}-${p}.json`), JSON.stringify(res));
    console.log(`${p}: done in ${((Date.now() - t) / 1000).toFixed(1)} s, wall ${(res.wallMs / 1000).toFixed(1)} s`);
  }
} finally {
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
}
