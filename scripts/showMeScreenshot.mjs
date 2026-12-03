// Show-me screenshots: `npm run show-me -- M1`.
// Starts Vite on loopback, opens the page in headless Chrome/Edge (puppeteer-core), runs the
// steps of the named stage and saves PNGs into .kiro/specs/posecraft-mashup-video/show-me/.
// Only the built-in sample pose files are used (no private footage, no music). The page runs
// locally, and this script sends nothing anywhere. It prints the text the page shows so a
// show-me note can quote the running app.
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(root, '.kiro', 'specs', 'posecraft-mashup-video', 'show-me');
const USAGE = 'Usage: npm run show-me -- <stage>   (stages: M1, M1-layout, M2-figure, M2-compare, M3-audio, M4-share, M4-skeleton)';

class UserError extends Error {}

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

function browserCandidates() {
  const env = process.env;
  const list = [];
  if (process.platform === 'win32') {
    for (const base of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]) {
      if (!base) continue;
      list.push(
        path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      );
    }
  } else if (process.platform === 'darwin') {
    list.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    );
  } else {
    list.push(
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium',
      '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge',
      '/usr/bin/microsoft-edge-stable',
    );
  }
  return list;
}

async function findBrowser() {
  const explicit = process.env.CHROME_PATH;
  if (explicit) {
    if (await exists(explicit)) return explicit;
    throw new UserError(`CHROME_PATH is set but no file exists at: ${explicit}`);
  }
  for (const candidate of browserCandidates()) {
    if (await exists(candidate)) return candidate;
  }
  throw new UserError('No Chrome or Edge executable found. Install one or set CHROME_PATH.');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Screenshot one element, or the page when the selector is missing. */
async function shoot(page, selector, file) {
  const handle = await page.$(selector);
  if (!handle) throw new UserError(`Element not found for screenshot: ${selector}`);
  await handle.scrollIntoView();
  await handle.screenshot({ path: path.join(OUT_DIR, file) });
  console.log(`Saved ${path.relative(root, path.join(OUT_DIR, file))}`);
}

/** Presses the Figure_Style_Toggle until its label is the wanted one (at most three presses). Returns the label. */
async function selectFigureStyle(page, wanted) {
  for (let n = 0; n < 4; n++) {
    const label = await page.$eval('#btn-figure', (b) => b.textContent.trim());
    if (label === wanted) return label;
    await page.click('#btn-figure');
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new UserError(`Figure style toggle never showed "${wanted}".`);
}

const STAGES = {
  // Layout check at a laptop viewport (1366x768): are Play and all three views visible without scrolling?
  async 'M1-layout'(page) {
    await page.click('#sample-button');
    await page.waitForFunction(() => document.querySelector('#cv-blend') && getComputedStyle(document.querySelector('#app')).display !== 'none' && document.querySelector('#btn-play'), { timeout: 60000 });
    await new Promise((r) => setTimeout(r, 800));
    await page.evaluate(() => document.querySelector('.views')?.scrollIntoView({ block: 'start' }));
    await new Promise((r) => setTimeout(r, 200));
    const report = await page.evaluate(() => {
      const vh = window.innerHeight;
      const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; };
      const ids = ['#btn-play', '#cv-a', '#cv-b', '#cv-blend', '#scrub'];
      const out = { viewport: [window.innerWidth, vh] };
      for (const s of ids) { const b = box(s); out[s] = { ...b, fullyVisible: b.top >= 0 && b.bottom <= vh && b.right <= window.innerWidth }; }
      return out;
    });
    console.log(JSON.stringify(report, null, 2));
    await page.screenshot({ path: path.join(OUT_DIR, 'M1-layout.png') });
    console.log('Saved .kiro/specs/posecraft-mashup-video/show-me/M1-layout.png');
  },
  // M2: the three views with the Frankenstein figure selected explicitly, partway through the Transition_Window.
  async 'M2-figure'(page) {
    await page.click('#sample-button');
    await page.waitForFunction(() => document.querySelector('#cv-blend') && getComputedStyle(document.querySelector('#app')).display !== 'none' && document.querySelector('#btn-figure'), { timeout: 60000 });
    await new Promise((r) => setTimeout(r, 800));
    const pressed = await selectFigureStyle(page, 'Figure: Frankenstein');
    // Scrub to the middle of the Transition_Window (paused), read from the scrub bar background is not needed:
    // the settings readout names Transition_Start and Transition_Length.
    const frame = await page.evaluate(() => {
      const m = /Transition_Start \d+\.\d+ s \((\d+) frames\), Transition_Length \d+\.\d+ s \((\d+) frames\)/.exec(document.querySelector('#settings-readout')?.textContent ?? '');
      const mid = m ? Number(m[1]) + Math.floor(Number(m[2]) / 2) : 0;
      const s = document.querySelector('#scrub');
      s.value = String(mid);
      s.dispatchEvent(new Event('input', { bubbles: true }));
      return mid;
    });
    await new Promise((r) => setTimeout(r, 400));
    console.log(`Scrubbed to frame ${frame}; toggle label=${pressed}`);
    await page.evaluate(() => document.querySelector('.views')?.scrollIntoView({ block: 'start' }));
    await new Promise((r) => setTimeout(r, 200));
    await page.screenshot({ path: path.join(OUT_DIR, 'M2-figure.png') });
    console.log('Saved .kiro/specs/posecraft-mashup-video/show-me/M2-figure.png');
  },
  // M2: "Compare cuts" view (Hard cut, Plain interpolation, Beat-aware blend) scrubbed to mid-transition.
  async 'M2-compare'(page) {
    await page.click('#sample-button');
    await page.waitForFunction(() => document.querySelector('#cv-blend') && getComputedStyle(document.querySelector('#app')).display !== 'none' && document.querySelector('#btn-view-compare'), { timeout: 60000 });
    // Let the motion estimate and the debounced beat-aware cut settle before switching.
    await new Promise((r) => setTimeout(r, 1500));
    await page.click('#btn-view-compare');
    await new Promise((r) => setTimeout(r, 400));
    const info = await page.evaluate(() => {
      const m = /Transition_Start \d+\.\d+ s \((\d+) frames\), Transition_Length \d+\.\d+ s \((\d+) frames\)/.exec(document.querySelector('#settings-readout')?.textContent ?? '');
      const mid = m ? Number(m[1]) + Math.floor(Number(m[2]) / 2) : 0;
      const s = document.querySelector('#scrub');
      s.value = String(mid);
      s.dispatchEvent(new Event('input', { bubbles: true }));
      return { mid, max: s.max };
    });
    await new Promise((r) => setTimeout(r, 400));
    const labels = await page.evaluate(() => ['#lbl-a', '#lbl-b', '#lbl-blend'].map((s) => document.querySelector(s)?.textContent));
    console.log(`Compare cuts: scrubbed to frame ${info.mid} of ${info.max}; labels: ${labels.join(' | ')}`);
    console.log(`Readout: ${await page.$eval('#frame-readout', (e) => e.textContent)}`);
    await page.evaluate(() => document.querySelector('.views')?.scrollIntoView({ block: 'start' }));
    await new Promise((r) => setTimeout(r, 200));
    await page.screenshot({ path: path.join(OUT_DIR, 'M2-compare.png') });
    console.log('Saved .kiro/specs/posecraft-mashup-video/show-me/M2-compare.png');
  },
  // M3: the audio panel after Play on the sample pair. Checks the AudioContext is running and that the
  // generated beat hands kicks to Web Audio at the Working_BPM (kicks are the only oscillators it starts).
  async 'M3-audio'(page) {
    await page.click('#sample-button');
    await page.waitForFunction(() => document.querySelector('#audio-panel') && getComputedStyle(document.querySelector('#app')).display !== 'none' && document.querySelector('#btn-play'), { timeout: 60000 });
    // Wait for the motion estimate, so a Working_BPM exists.
    await page.waitForFunction(() => /\d+\.\d BPM/.test(document.querySelector('#audio-beat-line')?.textContent ?? ''), { timeout: 60000 });
    // Accent kicks are extra oscillators, so measure the regular kick grid with them off.
    await page.click('#chk-accents');
    await page.click('#btn-play');
    await new Promise((r) => setTimeout(r, 4500));
    const report = await page.evaluate(() => {
      const w = window.__m3;
      const kicks = w.kicks.slice().sort((a, b) => a - b);
      const gaps = kicks.slice(1).map((t, i) => t - kicks[i]).filter((g) => g > 0.05);
      gaps.sort((a, b) => a - b);
      const interval = gaps.length ? gaps[Math.floor(gaps.length / 2)] : null;
      return {
        contexts: w.contexts.length,
        state: w.contexts[0]?.state ?? 'none',
        kickCount: kicks.length,
        medianKickIntervalSeconds: interval,
        measuredBpm: interval ? 60 / interval : null,
        panelBpmLine: document.querySelector('#audio-beat-line')?.textContent ?? '',
        error: document.querySelector('#audio-error')?.textContent ?? '',
        frameReadout: document.querySelector('#frame-readout')?.textContent ?? '',
      };
    });
    console.log(JSON.stringify(report, null, 2));
    const shown = /([\d.]+) BPM/.exec(report.panelBpmLine);
    if (report.state !== 'running') throw new UserError(`AudioContext state is ${report.state}, expected running.`);
    if (!shown || !report.measuredBpm || Math.abs(report.measuredBpm - Number(shown[1])) / Number(shown[1]) > 0.01) {
      throw new UserError(`Generated beat BPM ${report.measuredBpm} does not match the panel (${report.panelBpmLine}) within 1 percent.`);
    }
    await shoot(page, '#audio-panel', 'M3-audio.png');
  },
  // M4: record the sample pair with the generated beat for about 3 seconds, press Stop, wait for the
  // report, and print the produced format, the size and the verification result. The clip stays in the page.
  async 'M4-share'(page) {
    await page.click('#sample-button');
    await page.waitForFunction(() => document.querySelector('#share-panel') && getComputedStyle(document.querySelector('#app')).display !== 'none' && document.querySelector('#btn-record'), { timeout: 60000 });
    // A Working_BPM is needed for the generated beat, so wait for the motion estimate.
    await page.waitForFunction(() => /\d+\.\d BPM/.test(document.querySelector('#audio-beat-line')?.textContent ?? ''), { timeout: 60000 });
    const state = await page.evaluate(() => ({
      controlsHidden: document.querySelector('#share-controls')?.hidden ?? null,
      support: document.querySelector('#share-support-message')?.textContent ?? '',
      pickerShown: !(document.querySelector('#share-format')?.hidden ?? true),
      recordDisabled: document.querySelector('#btn-record')?.disabled ?? null,
      note: document.querySelector('#share-record-note')?.textContent ?? '',
    }));
    console.log(`Share panel before recording: ${JSON.stringify(state)}`);
    if (state.controlsHidden) throw new UserError(`Recording is unsupported here: ${state.support}`);
    if (state.recordDisabled) throw new UserError(`Record is disabled: ${state.note}`);
    await page.click('#btn-record');
    await new Promise((r) => setTimeout(r, 3000));
    const during = await page.evaluate(() => ({
      progress: document.querySelector('#share-progress')?.textContent ?? '',
      startDisabled: document.querySelector('#in-start')?.disabled,
      lengthDisabled: document.querySelector('#in-length')?.disabled,
      bStartDisabled: document.querySelector('#in-bstart')?.disabled,
      formatDisabled: document.querySelector('#rad-format-webm')?.disabled,
      error: document.querySelector('#share-error')?.textContent ?? '',
    }));
    console.log(`While recording: ${JSON.stringify(during)}`);
    await page.click('#btn-record-stop');
    await page.waitForFunction(
      () => (document.querySelector('#share-check')?.textContent ?? '').length > 0 || (document.querySelector('#share-error')?.textContent ?? '').length > 0,
      { timeout: 60000 },
    );
    await new Promise((r) => setTimeout(r, 300));
    const after = await page.evaluate(() => {
      const a = document.querySelector('#lnk-share-download');
      return {
        report: document.querySelector('#share-report')?.textContent ?? '',
        check: document.querySelector('#share-check')?.textContent ?? '',
        error: document.querySelector('#share-error')?.textContent ?? '',
        downloadShown: Boolean(a && !a.hidden),
        fileName: a?.getAttribute('download') ?? '',
        href: a?.href ? a.href.slice(0, 5) : '',
        settingsDisabledAfter: document.querySelector('#in-start')?.disabled,
      };
    });
    console.log(JSON.stringify(after, null, 2));
    await shoot(page, '#share-panel', 'M4-share.png');
    const size = /,\s*([\d.]+\s*(?:KB|MB))/.exec(after.report)?.[1] ?? 'unknown';
    console.log(`Produced format: ${after.report}`);
    console.log(`Size: ${size}`);
    console.log(`Verification: ${after.check}`);
    if (after.error) throw new UserError(`The page showed an error: ${after.error}`);
  },
  // M4: the three views mid-transition with the Skeleton default; checks the toggle cycle and that a press leaves playback alone.
  async 'M4-skeleton'(page) {
    await page.click('#sample-button');
    await page.waitForFunction(() => document.querySelector('#cv-blend') && getComputedStyle(document.querySelector('#app')).display !== 'none' && document.querySelector('#btn-figure'), { timeout: 60000 });
    await new Promise((r) => setTimeout(r, 800));
    const first = await page.$eval('#btn-figure', (b) => b.textContent.trim());
    if (first !== 'Figure: Skeleton') throw new UserError(`Default figure style is "${first}", expected Figure: Skeleton.`);
    const frame = await page.evaluate(() => {
      const m = /Transition_Start \d+\.\d+ s \((\d+) frames\), Transition_Length \d+\.\d+ s \((\d+) frames\)/.exec(document.querySelector('#settings-readout')?.textContent ?? '');
      const mid = m ? Number(m[1]) + Math.floor(Number(m[2]) / 2) : 0;
      const s = document.querySelector('#scrub');
      s.value = String(mid);
      s.dispatchEvent(new Event('input', { bubbles: true }));
      return mid;
    });
    await new Promise((r) => setTimeout(r, 400));
    const before = await page.$eval('#frame-readout', (e) => e.textContent);
    const cycle = [first];
    for (let n = 0; n < 3; n++) { await page.click('#btn-figure'); cycle.push(await page.$eval('#btn-figure', (b) => b.textContent.trim())); }
    const after = await page.$eval('#frame-readout', (e) => e.textContent);
    console.log(`Scrubbed to frame ${frame}; cycle: ${cycle.join(' -> ')}`);
    if (cycle.join('|') !== 'Figure: Skeleton|Figure: Frankenstein|Figure: Stick figure|Figure: Skeleton') throw new UserError('Figure style cycle is wrong.');
    if (before !== after) throw new UserError(`Playback readout changed: "${before}" -> "${after}".`);
    await page.evaluate(() => document.querySelector('.views')?.scrollIntoView({ block: 'start' }));
    await new Promise((r) => setTimeout(r, 200));
    await page.screenshot({ path: path.join(OUT_DIR, 'M4-skeleton.png') });
    console.log('Saved .kiro/specs/posecraft-mashup-video/show-me/M4-skeleton.png');
  },
  async M1(page) {
    await page.click('#sample-button');
    // Tempo panel with both estimates, the pair fallback explanation, and the cut area.
    await page.waitForFunction(
      () => {
        const fb = document.querySelector('#tempo-fallback');
        const shown = fb && !fb.hidden && fb.textContent.trim().length > 0;
        const root = document.querySelector('#tempo-root');
        return Boolean(shown && root && /BPM/.test(root.textContent ?? ''));
      },
      { timeout: 60000 },
    );
    await new Promise((r) => setTimeout(r, 500));
    const text = await page.evaluate(() => ({
      tempoPanel: document.querySelector('#tempo-root')?.innerText ?? '',
      cutArea: [
        '#proposed', '#cut-status', '#cut-info', '#cut-message', '#bar-cut-message',
      ].map((s) => document.querySelector(s)?.innerText ?? '').filter(Boolean).join('\n'),
    }));
    console.log('--- Tempo panel text ---');
    console.log(text.tempoPanel);
    console.log('--- Cut area text ---');
    console.log(text.cutArea);
    await shoot(page, '#tempo-root', 'M1-tempo-panel.png');
    const cutSection = await page.$('section.panel:has(#sel-cut-style)');
    if (!cutSection) throw new UserError('Cut section not found.');
    await cutSection.scrollIntoView();
    await cutSection.screenshot({ path: path.join(OUT_DIR, 'M1-cut-area.png') });
    console.log('Saved .kiro/specs/posecraft-mashup-video/show-me/M1-cut-area.png');
  },
};

async function main() {
  const stage = process.argv[2];
  if (!stage || !STAGES[stage]) throw new UserError(USAGE);
  const browserPath = await findBrowser();
  await fs.mkdir(OUT_DIR, { recursive: true });

  let server;
  let browser;
  try {
    const port = await freePort();
    server = await createServer({
      root,
      logLevel: 'warn',
      server: { host: '127.0.0.1', port, strictPort: true, open: false },
    });
    await server.listen();
    browser = await puppeteer.launch({
      executablePath: browserPath,
      headless: true,
      args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
    });
    const page = await browser.newPage();
    const size = stage === 'M1-layout' ? { width: 1366, height: 768 } : { width: 1280, height: 1000 };
    await page.setViewport({ ...size, deviceScaleFactor: 1 });
    if (stage === 'M3-audio') {
      // Records contexts and oscillator start times (kicks) without changing behaviour.
      await page.evaluateOnNewDocument(() => {
        const rec = { contexts: [], kicks: [] };
        window.__m3 = rec;
        const Native = window.AudioContext;
        window.AudioContext = class extends Native {
          constructor(...args) { super(...args); rec.contexts.push(this); }
        };
        const start = OscillatorNode.prototype.start;
        OscillatorNode.prototype.start = function (when) { rec.kicks.push(when ?? 0); return start.call(this, when); };
      });
    }
    page.on('pageerror', (e) => console.error(`Page error: ${e.message}`));
    await page.goto(`http://127.0.0.1:${port}/`);
    await STAGES[stage](page);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await server.close().catch(() => {});
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof UserError ? e.message : `Screenshot failed: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  },
);
