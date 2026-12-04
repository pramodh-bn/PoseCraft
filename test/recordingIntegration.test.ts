// Task 5.6: recording integration test (Requirements 33.2, 33.3, 36.1, 36.2, 36.3).
// Runs the real page in headless Chrome or Edge through puppeteer-core against a Vite dev server
// on 127.0.0.1 (same approach as test/generatedBeatTiming.test.ts). It loads the sample dancers,
// records about 3 seconds with the Share panel for each supported format, stops, and checks from
// the page: the produced format is reported, the verification passed, the decoded audio is not
// silent, the download link has the right extension, the settings controls are enabled again, and
// no request leaves 127.0.0.1. With no browser installed the suite is skipped and says so.
// Only the built-in sample pose files and generated sound are used. The recorded file stays in
// the page; nothing is sent anywhere.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import { createServer, type ViteDevServer } from 'vite';

const RECORD_MS = 3000;
/** Decoded peak below this counts as silence. The generated beat peaks far above it. */
const SILENCE_PEAK = 0.01;

// The project has no @types/node, so Node modules are loaded through a variable specifier and typed here.
const nodeImport = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const fs = (await nodeImport('node:fs')) as { existsSync(p: string): boolean };
const path = (await nodeImport('node:path')) as { join(...parts: string[]): string };
const net = (await nodeImport('node:net')) as {
  createServer(): {
    once(ev: 'error', cb: (e: Error) => void): void;
    listen(port: number, host: string, cb: () => void): void;
    address(): { port: number };
    close(cb: () => void): void;
  };
};
const process = (globalThis as unknown as {
  process: { env: Record<string, string | undefined>; platform: string; cwd(): string };
}).process;

function findBrowser(): string | null {
  const explicit = process.env.CHROME_PATH;
  if (explicit) return fs.existsSync(explicit) ? explicit : null;
  const env = process.env;
  const list: string[] = [];
  if (process.platform === 'win32') {
    for (const base of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]) {
      if (!base) continue;
      list.push(
        path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      );
    }
  } else if (process.platform === 'darwin') {
    list.push(
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    );
  } else {
    list.push(
      '/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
    );
  }
  return list.find((p) => fs.existsSync(p)) ?? null;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const browserPath = findBrowser();
if (!browserPath) {
  console.warn('[recordingIntegration] SKIPPED: no Chrome or Edge found (set CHROME_PATH to run the recording test).');
}

/**
 * The first MediaRecorder of a fresh browser fires 'start' seconds late while it sets up its
 * encoder. One throwaway recording per supported format (canvas plus a silent tone, as the real
 * recorder uses) keeps that cold start out of the measured tests. The results are discarded.
 */
async function warmUpEncoders(browser: Browser, origin: string): Promise<void> {
  const page = await browser.newPage();
  try {
    await page.goto(`${origin}/index.html`, { waitUntil: 'load' });
    await page.evaluate(async () => {
      const R = (window as unknown as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
      if (!R) return;
      const sets = [
        ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'],
        ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4'],
      ];
      for (const types of sets) {
        const type = types.find((t) => R.isTypeSupported(t));
        if (!type) continue;
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const g = canvas.getContext('2d')!;
        const ac = new AudioContext();
        const dest = ac.createMediaStreamDestination();
        const osc = ac.createOscillator();
        osc.connect(dest);
        osc.start();
        const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
        const rec = new R(stream, { mimeType: type });
        const paint = setInterval(() => {
          g.fillStyle = Math.random() < 0.5 ? '#000' : '#222';
          g.fillRect(0, 0, 256, 256);
        }, 33);
        const stopped = new Promise<void>((resolve) => {
          rec.onstop = () => resolve();
          rec.onerror = () => resolve();
        });
        const started = new Promise<void>((resolve) => {
          rec.onstart = () => resolve();
          setTimeout(resolve, 30000);
        });
        rec.start();
        await started;
        await new Promise((r) => setTimeout(r, 500));
        if (rec.state !== 'inactive') rec.stop();
        await Promise.race([stopped, new Promise((r) => setTimeout(r, 5000))]);
        clearInterval(paint);
        osc.stop();
        stream.getTracks().forEach((t) => t.stop());
        await ac.close();
      }
    });
  } finally {
    await page.close().catch(() => {});
  }
}
interface PageResult {
  report: string;
  check: string;
  error: string;
  linkHref: string;
  linkDownload: string;
  linkHidden: boolean;
  videoWidth: number;
  duration: number;
  peak: number;
  audioChannels: number;
  disabledAfter: string[];
  recordedSeconds: number;
  captureFps: number;
  sizeBytes: number;
}

describe.skipIf(!browserPath)('recording contains video and audio (headless browser)', () => {
  let server: ViteDevServer;
  let browser: Browser;
  let origin = '';

  beforeAll(async () => {
    const port = await freePort();
    server = await createServer({
      configFile: false,
      root: process.cwd(),
      logLevel: 'silent',
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { host: '127.0.0.1', port, strictPort: true, open: false },
    });
    await server.listen();
    origin = `http://127.0.0.1:${port}`;
    browser = await puppeteer.launch({
      executablePath: browserPath!,
      headless: true,
      args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check'],
    });
    await warmUpEncoders(browser, origin);
  }, 120000);

  afterAll(async () => {
    await browser?.close().catch(() => {});
    await server?.close().catch(() => {});
  });

  async function recordOnce(page: Page, format: 'WebM' | 'MP4'): Promise<{ result: PageResult; requests: string[] }> {
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    await page.goto(`${origin}/index.html`, { waitUntil: 'load' });
    await page.waitForSelector('#sample-button', { timeout: 15000 });
    await page.click('#sample-button');
    await page.waitForFunction(
      () => {
        const b = document.querySelector<HTMLButtonElement>('#btn-record');
        return Boolean(b) && !b!.disabled;
      },
      { timeout: 20000 },
    );
    const picker = await page.$eval('#share-format', (el) => !(el as HTMLElement).hidden);
    // The format picker sits inside the collapsed "More options" section since the UX pass.
    if (picker) await page.evaluate(() => { document.querySelector<HTMLDetailsElement>('#more-options')?.setAttribute('open', ''); });
    if (picker) await page.click(format === 'MP4' ? '#rad-format-mp4' : '#rad-format-webm');

    // Only requests made from here to the end of the recording matter for the network check.
    const before = requests.length;
    await page.click('#btn-record');
    await page.waitForFunction(
      () => document.querySelector<HTMLButtonElement>('#btn-record-stop')!.disabled === false,
      { timeout: 5000 },
    );
    await new Promise((r) => setTimeout(r, RECORD_MS));
    await page.click('#btn-record-stop');
    await page.waitForFunction(
      () => {
        const link = document.querySelector<HTMLAnchorElement>('#lnk-share-download')!;
        const err = document.querySelector('#share-error')!.textContent;
        const check = document.querySelector('#share-check')!.textContent;
        return !link.hidden || Boolean(err) || Boolean(check);
      },
      { timeout: 15000 },
    );
    const during = requests.slice(before);

    const result = await page.evaluate(async (): Promise<PageResult> => {
      const text = (id: string) => document.querySelector(id)!.textContent ?? '';
      const link = document.querySelector<HTMLAnchorElement>('#lnk-share-download')!;
      const out: PageResult = {
        report: text('#share-report'),
        check: text('#share-check'),
        error: text('#share-error'),
        linkHref: link.href,
        linkDownload: link.download,
        linkHidden: link.hidden,
        videoWidth: 0,
        duration: 0,
        peak: 0,
        audioChannels: 0,
        disabledAfter: [],
        recordedSeconds: Number(/, ([\d.]+) s\)/.exec(text('#share-report'))?.[1] ?? NaN),
        captureFps: (window as unknown as { __captureFps?: number }).__captureFps ?? NaN,
        sizeBytes: 0,
      };
      const ids = ['in-start', 'in-length', 'sel-cut-style', 'btn-play', 'btn-view-clips', 'btn-view-compare', 'scrub',
        'rad-format-webm', 'rad-format-mp4', 'btn-record'];
      out.disabledAfter = ids.filter((id) => {
        const el = document.getElementById(id) as HTMLInputElement | null;
        // The hidden radio of a single-format browser may be disabled by nobody; only visible ones count.
        return el !== null && el.disabled && !el.closest('[hidden]');
      });
      if (link.hidden) return out;
      const blob = await (await fetch(link.href)).blob();
      out.sizeBytes = blob.size;
      const video = document.createElement('video');
      video.muted = true;
      video.src = URL.createObjectURL(blob);
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error('video element failed to load'));
      });
      out.videoWidth = video.videoWidth;
      out.duration = video.duration;
      const ctx = new AudioContext();
      const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
      out.audioChannels = decoded.numberOfChannels;
      for (let c = 0; c < decoded.numberOfChannels; c++) {
        for (const v of decoded.getChannelData(c)) out.peak = Math.max(out.peak, Math.abs(v));
      }
      await ctx.close();
      return out;
    });
    return { result, requests: during };
  }

  for (const format of ['WebM', 'MP4'] as const) {
    it(`${format}: records video and audio, verifies, offers a download`, async (ctx) => {
      const page = await browser.newPage();
      // Notes the frame rate of the last canvas capture so the log shows the Recording_Frame_Rate (49.11).
      await page.evaluateOnNewDocument(() => {
        const orig = HTMLCanvasElement.prototype.captureStream;
        HTMLCanvasElement.prototype.captureStream = function (fps?: number) {
          const s = orig.call(this, fps);
          (window as unknown as { __captureFps?: number }).__captureFps = s.getVideoTracks()[0]?.getSettings().frameRate;
          return s;
        };
      });
      try {
        await page.goto(`${origin}/index.html`, { waitUntil: 'load' });
        const supported = await page.evaluate((f) => {
          const R = (window as unknown as { MediaRecorder?: { isTypeSupported(t: string): boolean } }).MediaRecorder;
          if (!R) return false;
          const types = f === 'WebM' ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] : ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4'];
          return types.some((t) => R.isTypeSupported(t));
        }, format);
        if (!supported) {
          console.warn(`[recordingIntegration] ${format}: SKIPPED, the browser cannot record it.`);
          ctx.skip();
          return;
        }
        const { result: r, requests } = await recordOnce(page, format);
        console.log(`[recordingIntegration] ${format}: report="${r.report}" check="${r.check}" width=${r.videoWidth} duration=${r.duration.toFixed(2)} bytes=${r.sizeBytes} fps=${r.captureFps} peak=${r.peak.toFixed(3)}`);

        expect(r.error, 'share error').toBe('');
        expect(r.report).toContain(`Recorded as ${format}`);
        expect(r.check).toContain('Recording check passed');
        expect(r.linkHidden).toBe(false);
        expect(r.linkDownload.toLowerCase().endsWith(format === 'WebM' ? '.webm' : '.mp4')).toBe(true);
        expect(r.videoWidth).toBeGreaterThan(0);
        expect(Number.isFinite(r.recordedSeconds)).toBe(true);
        expect(Math.abs(r.duration - r.recordedSeconds)).toBeLessThanOrEqual(0.5);
        expect(r.audioChannels).toBeGreaterThan(0);
        expect(r.peak, 'decoded audio peak').toBeGreaterThan(SILENCE_PEAK);
        expect(r.disabledAfter, 'controls still disabled').toEqual([]);
        for (const url of requests) {
          expect(url.startsWith(`${origin}/`) || url.startsWith('data:') || url.startsWith('blob:'), `request to ${url}`).toBe(true);
        }
      } finally {
        await page.close().catch(() => {});
      }
    }, 60000);
  }
});
