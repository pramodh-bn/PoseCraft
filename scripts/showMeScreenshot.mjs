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
const USAGE = 'Usage: npm run show-me -- <stage>   (stages: M1)';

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

const STAGES = {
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
    await page.setViewport({ width: 1280, height: 1000, deviceScaleFactor: 1 });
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
