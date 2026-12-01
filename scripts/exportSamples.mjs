// Export command (Requirement 16.13): extracts two local videos with the same
// Pose_Extractor the page uses, inside a headless Chrome/Edge driven by
// puppeteer-core, and writes public/samples/a.json and b.json.
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL_FILE = path.join(root, 'public', 'mediapipe', 'model', 'pose_landmarker.task');
const SAMPLES_DIR = path.join(root, 'public', 'samples');
const USAGE = 'Usage: npm run export-samples -- <videoA> <videoB>';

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
  throw new UserError(
    'No Chrome or Edge executable found. Chrome or Edge is needed to run the export; ' +
    'install one or set CHROME_PATH to its executable.',
  );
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

async function writeAtomic(file, text) {
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, text, 'utf8');
  await fs.rename(tmp, file);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 2) throw new UserError(USAGE);
  const [pathA, pathB] = args.slice(0, 2).map((p) => path.resolve(p));
  for (const [given, resolved] of [[args[0], pathA], [args[1], pathB]]) {
    if (!(await exists(resolved))) throw new UserError(`Video file not found: ${given}`);
  }

  const browserPath = await findBrowser();
  if (!(await exists(MODEL_FILE))) {
    throw new UserError('Pose_Landmarker model missing: run npm run fetch-model first.');
  }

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
      protocolTimeout: 0,
      args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
    });
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error(`Page error: ${e.message}`));

    let lastLine = '';
    await page.exposeFunction('reportProgress', (text) => {
      if (text !== lastLine) {
        lastLine = text;
        process.stdout.write(`\r${text}   `);
      }
    });
    await page.goto(`http://127.0.0.1:${port}/export.html`);

    const results = {};
    for (const [slot, file] of [['a', pathA], ['b', pathB]]) {
      const input = await page.waitForSelector(`#file-${slot}`);
      await input.uploadFile(file);
      await page.waitForFunction((s) => Boolean(window.__export && window.__export[s]), { timeout: 0 }, slot);
      results[slot] = await page.evaluate((s) => window.__export[s], slot);
      process.stdout.write('\n');
      const r = results[slot];
      if (r.ok) console.log(`Clip ${slot.toUpperCase()}: ${r.frames} frames, ${r.missing} Missing_Frames`);
      else console.error(r.error);
    }

    if (!results.a.ok || !results.b.ok) {
      throw new UserError('Export failed; no sample files were written.');
    }

    await fs.mkdir(SAMPLES_DIR, { recursive: true });
    await writeAtomic(path.join(SAMPLES_DIR, 'a.json'), results.a.json);
    await writeAtomic(path.join(SAMPLES_DIR, 'b.json'), results.b.json);
    console.log('Wrote public/samples/a.json and public/samples/b.json');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await server.close().catch(() => {});
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof UserError ? e.message : `Export failed: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  },
);
