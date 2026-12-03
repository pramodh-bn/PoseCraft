// THROWAWAY spike image (branch spike/rtmw). Draws skeletons only (no video pixels, no face points) on a plain background.
// Usage: node scripts/spikeImage.mjs <out.png> <frame,frame,...> [threshold]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [outPath, frameArg, thrArg] = process.argv.slice(2);
const frames = frameArg.split(',').map(Number);
const THR = Number(thrArg ?? 0.3);
const mp = JSON.parse(fs.readFileSync(path.join(root, 'spike-cache', 'b-mp-cpu.json'), 'utf8'));
const rw = JSON.parse(fs.readFileSync(path.join(root, 'spike-cache', 'b-rtmw-webgpu.json'), 'utf8'));
const W = mp.w, H = mp.h;

const BODY = [[5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12], [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [15, 17], [15, 18], [15, 19], [16, 20], [16, 21], [16, 22]];
const HAND = []; for (let f = 0; f < 5; f++) { const b = 1 + f * 4; HAND.push([0, b], [b, b + 1], [b + 1, b + 2], [b + 2, b + 3]); }
const MPB = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32]];

const PW = 360, PH = 640;
let svg = '';
frames.forEach((t, k) => {
  const ox = k * PW;
  const m = mp.frames[t].map((p) => [p[0] * W, p[1] * H]);
  const r = rw.frames[t];
  // fixed scale per panel from the MediaPipe body box, centred
  const xs = m.slice(11).map((p) => p[0]), ys = m.slice(11).map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1.25;
  const s = (PH - 60) / span;
  const X = (p) => ox + PW / 2 + (p[0] - cx) * s, Y = (p) => 30 + (PH - 60) / 2 + (p[1] - cy) * s;
  svg += `<rect x="${ox + 4}" y="4" width="${PW - 8}" height="${PH - 8}" fill="#16181d" stroke="#2a2d35"/>`;
  svg += `<text x="${ox + 14}" y="26" fill="#cfd3dc" font-size="15" font-family="sans-serif">Clip B frame ${t}</text>`;
  const line = (a, b, col, w, op = 1) => `<line x1="${X(a)}" y1="${Y(a)}" x2="${X(b)}" y2="${Y(b)}" stroke="${col}" stroke-width="${w}" stroke-linecap="round" opacity="${op}"/>`;
  const dot = (a, col, rad, op = 1) => `<circle cx="${X(a)}" cy="${Y(a)}" r="${rad}" fill="${col}" opacity="${op}"/>`;
  // MediaPipe body (blue)
  MPB.forEach(([a, b]) => { svg += line(m[a], m[b], '#4aa3ff', 5, 0.8); });
  [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32].forEach((i) => { svg += dot(m[i], '#4aa3ff', 4.5, 0.9); });
  // RTMW body + feet (orange), hands (green left, magenta right); keypoints under the score threshold are skipped
  const ok = (i) => r[i][2] > THR;
  BODY.forEach(([a, b]) => { if (ok(a) && ok(b)) svg += line(r[a], r[b], '#ff9b3d', 2.2); });
  [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].forEach((i) => { if (ok(i)) svg += dot(r[i], '#ff9b3d', 3); });
  [[91, '#5be37d'], [112, '#ff5fd2']].forEach(([base, col]) => {
    HAND.forEach(([a, b]) => { if (ok(base + a) && ok(base + b)) svg += line(r[base + a], r[base + b], col, 1.6); });
    for (let i = 0; i < 21; i++) if (ok(base + i)) svg += dot(r[base + i], col, 2.2);
  });
});
const w = PW * frames.length;
svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${PH + 40}" viewBox="0 0 ${w} ${PH + 40}"><rect width="100%" height="100%" fill="#0e0f12"/>${svg}
<g font-family="sans-serif" font-size="14" fill="#cfd3dc" transform="translate(14 ${PH + 24})">
<circle cx="4" cy="-4" r="5" fill="#4aa3ff"/><text x="14" y="0">MediaPipe body (33 landmarks, image x,y)</text>
<circle cx="330" cy="-4" r="5" fill="#ff9b3d"/><text x="340" y="0">RTMW body + toes + heels</text>
<circle cx="560" cy="-4" r="5" fill="#5be37d"/><text x="570" y="0">RTMW left hand</text>
<circle cx="710" cy="-4" r="5" fill="#ff5fd2"/><text x="720" y="0">RTMW right hand</text>
<text x="860" y="0">RTMW points with score &lt;= ${THR} and all 68 face points are not drawn. Skeleton only.</text></g></svg>`;
const exe = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']].filter(Boolean).map((b) => path.join(b, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true });
const page = await browser.newPage();
await page.setViewport({ width: w, height: PH + 40 });
await page.setContent(`<body style="margin:0;background:#0e0f12">${svg}</body>`);
await page.screenshot({ path: outPath });
await browser.close();
console.log('wrote', outPath);
