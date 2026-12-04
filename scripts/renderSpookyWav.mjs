// Renders 8 bars of the Spooky beat to WAV in headless Chrome/Edge (OfflineAudioContext) and prints
// peak, RMS, crest factor and the kick onset error. Usage: node scripts/renderSpookyWav.mjs <outDir>
// Working_BPM comes from the real estimator on public/samples (never hard-coded); 120 is the second test tempo.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';

const outDir = process.argv[2];
if (!outDir) throw new Error('Usage: node scripts/renderSpookyWav.mjs <outDir>');
fs.mkdirSync(outDir, { recursive: true });

const env = process.env;
const candidates = [];
for (const base of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]) {
  if (base) candidates.push(path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
}
const exe = env.CHROME_PATH || candidates.find((p) => fs.existsSync(p));
if (!exe) throw new Error('No Edge found.');

const port = await new Promise((res, rej) => {
  const s = net.createServer();
  s.once('error', rej);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});
const server = await createServer({
  configFile: false, root: process.cwd(), logLevel: 'silent',
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { host: '127.0.0.1', port, strictPort: true, open: false },
});
await server.listen();

const load = (m) => server.ssrLoadModule(m);
const { parseSampleClip } = await load('/src/extract/sampleClip.ts');
const { fillGaps } = await load('/src/extract/smoothing.ts');
const { estimateMotionTempo } = await load('/src/extract/motionTempo.ts');
const { selectWorkingBpm } = await load('/src/tempo/workingBpm.ts');
const { buildBeatSchedule } = await load('/src/audio/beatSchedule.ts');
const clip = (name) => {
  const { raw } = parseSampleClip(fs.readFileSync(`public/samples/${name}.json`, 'utf8'), `${name}.json`);
  const { filled } = fillGaps(raw.frames);
  return { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
};
const estA = await estimateMotionTempo(clip('a'));
const estB = await estimateMotionTempo(clip('b'));
const view = (e) => ({ source: 'motion estimate', clipBpm: e.bpm, beatTimes: e.beatTimes, confidence: e.confidence });
const sampleBpm = selectWorkingBpm(view(estA), view(estB), null).bpm;

const browser = await puppeteer.launch({
  executablePath: exe, headless: true,
  args: ['--mute-audio', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${port}/test/browser/generatedBeatPage.html`);
await page.waitForFunction('window.__beatPage');

const tag = process.argv[3] || 'dark';
const rows = [];
for (const [label, bpm, a, b] of [['sample', sampleBpm, estA.beatTimes, estB.beatTimes], ['120bpm', 120, [0.2], []]]) {
  const bar = 240 / bpm;
  const length = 8 * bar;
  const schedule = buildBeatSchedule(bpm, a, b, { startSeconds: 4, endSeconds: 5 }, length);
  const r = await page.evaluate(
    (s, l, bp) => window.__beatPage.renderFull(s, l + 3, 'spooky', bp, { wantPcm: true }), schedule, length, bpm);
  const on = await page.evaluate((s, l, bp) => window.__beatPage.render(s, l, 'spooky', bp), schedule, length, bpm);
  const kicks = schedule.filter((e) => e.kind === 'kick' || e.kind === 'accent-kick').map((e) => e.timeSeconds);
  const kickOnsets = on.onsets.kick;
  const sched = schedule.filter((e) => e.kind === 'kick').map((e) => e.timeSeconds);
  const errs = kickOnsets.map((t, i) => (t - sched[i]) * 1000).filter((x) => Number.isFinite(x));
  const pcm = Buffer.from(r.pcmBase64, 'base64');
  const n = pcm.length / 4;
  const loopEnd = Math.floor(length * r.sampleRate);
  let sum = 0;
  let pk = 0;
  for (let i = 0; i < loopEnd; i++) {
    for (const ch of [0, 1]) {
      const v = pcm.readInt16LE(i * 4 + ch * 2) / 32768;
      sum += v * v;
      pk = Math.max(pk, Math.abs(v));
    }
  }
  const rms = Math.sqrt(sum / (loopEnd * 2));
  const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0); hdr.writeUInt32LE(36 + pcm.length, 4); hdr.write('WAVEfmt ', 8);
  hdr.writeUInt32LE(16, 16); hdr.writeUInt16LE(1, 20); hdr.writeUInt16LE(2, 22);
  hdr.writeUInt32LE(r.sampleRate, 24); hdr.writeUInt32LE(r.sampleRate * 4, 28);
  hdr.writeUInt16LE(4, 32); hdr.writeUInt16LE(16, 34); hdr.write('data', 36); hdr.writeUInt32LE(pcm.length, 40);
  const file = path.join(outDir, `spooky-${tag}-${label}-${bpm.toFixed(2)}bpm-8bars.wav`);
  fs.writeFileSync(file, Buffer.concat([hdr, pcm]));
  rows.push({
    file, bpm: +bpm.toFixed(3), seconds: +length.toFixed(2), peak: +pk.toFixed(4), rms: +rms.toFixed(4),
    crestDb: +(20 * Math.log10(pk / rms)).toFixed(2),
    kickOnsetErrMs: errs.length ? { maxAbs: +Math.max(...errs.map(Math.abs)).toFixed(3), mean: +(errs.reduce((x, y) => x + y, 0) / errs.length).toFixed(3), count: errs.length } : null,
    forbidden: on.forbiddenCalls.length,
  });
}
console.log(JSON.stringify(rows, null, 2));
await browser.close();
await server.close();
process.exit(0);
