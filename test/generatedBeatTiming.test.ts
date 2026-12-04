// Task 4.8 and 9.2: OfflineAudioContext timing test for the generated beat, Classic and Spooky styles
// (Requirements 28.1, 28.2, 28.3, 28.6, 44.3, 44.9, 44.13, 44.14).
// Node has no OfflineAudioContext, so the render runs in headless Chrome or Edge through
// puppeteer-core, against a Vite dev server on 127.0.0.1 (same approach as
// scripts/showMeScreenshot.mjs). With no browser installed the suite is skipped and says so.
// Checks: each drum attack lands within 1 ms of its scheduled time, the BPM measured from the
// rendered kick onsets is within the Backing_Beat_Tolerance of the Working_BPM, no request
// leaves 127.0.0.1, and the beat module loads no audio file. Only the built-in sample pose
// files and generated sound are used. No video, audio or landmark data is sent anywhere.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import { createServer, type ViteDevServer } from 'vite';
import { buildBeatSchedule, type BeatEvent } from '../src/audio/beatSchedule';
import type { Clip } from '../src/blend/types';
import { estimateMotionTempo } from '../src/extract/motionTempo';
import { parseSampleClip } from '../src/extract/sampleClip';
import { fillGaps } from '../src/extract/smoothing';
import { selectWorkingBpm } from '../src/tempo/workingBpm';
import type { ClipTempoView, TempoEstimate } from '../src/tempo/tempoTypes';
import beatSource from '../src/audio/generatedBeat.ts?raw';
import scheduleSource from '../src/audio/beatSchedule.ts?raw';
import spookyScheduleSource from '../src/audio/spookySchedule.ts?raw';
import spookyVoicesSource from '../src/audio/spookyVoices.ts?raw';
import seededRandomSource from '../src/audio/seededRandom.ts?raw';
import { buildSpookyLayer, type LayerEvent } from '../src/audio/spookySchedule';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

/** Requirement 28.3 Backing_Beat_Tolerance: 1 percent. */
const BACKING_BEAT_TOLERANCE = 0.01;
/** Requirement 28.1 / task 4.8: each attack within 1 ms of its scheduled time. */
const ATTACK_TOLERANCE_SECONDS = 0.001;
/** Rendered length of the Output_Timeline in the test. */
const LENGTH_SECONDS = 10;
/** Beat_Peak_Limit: -1 dBFS (Requirement 44.13). */
const BEAT_PEAK_LIMIT = 0.891;
/** Sound must be gone this long after a stop (Requirement 44.14). */
const SILENCE_AFTER_STOP_SECONDS = 0.1;
/** Fingerprint of the Classic voices (peak, RMS, ten window RMS values) rendered before task 9.2 changed generatedBeat.ts. */
const CLASSIC_FINGERPRINT = [0.5649, 0.0419, 0.086, 0.001, 0.0134, 0.0003, 0.0134, 0.0988, 0.0009, 0, 0, 0];
const STYLES = ['classic', 'spooky'] as const;
type Style = (typeof STYLES)[number];
const PAGE_PATH = '/test/browser/generatedBeatPage.html';

interface RenderResult {
  onsets: Record<'kick' | 'clap' | 'hihat', number[]>;
  peaks: Record<string, number>;
  forbiddenCalls: string[];
}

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

function loadSample(json: string, name: string): Clip {
  const { raw } = parseSampleClip(json, name);
  const { filled } = fillGaps(raw.frames);
  return { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
}

function view(e: TempoEstimate): ClipTempoView {
  return { source: 'motion estimate', clipBpm: e.bpm, beatTimes: e.beatTimes, confidence: e.confidence };
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const browserPath = findBrowser();
if (!browserPath) {
  console.warn('[generatedBeatTiming] SKIPPED: no Chrome or Edge found (set CHROME_PATH to run the OfflineAudioContext timing test).');
}

/** The Working_BPM values come from the real estimator for the sample pair; the sweep values are test inputs only. */
const sweepBpms = [60, 90, 120, 150, 180];

describe('generated beat module loads no audio file (static check)', () => {
  it('uses no fetch, XHR, decodeAudioData, Audio element, audio file name or dynamic import', () => {
    for (const src of [beatSource, scheduleSource, spookyScheduleSource, spookyVoicesSource, seededRandomSource]) {
      const code = stripComments(src);
      expect(code).not.toMatch(/\bfetch\s*\(/);
      expect(code).not.toMatch(/XMLHttpRequest|WebSocket|sendBeacon/);
      expect(code).not.toMatch(/decodeAudioData/);
      expect(code).not.toMatch(/new\s+Audio\s*\(|createMediaElementSource|HTMLAudioElement/);
      expect(code).not.toMatch(/\.(mp3|wav|ogg|m4a|flac|aac|webm|mp4)\b/i);
      expect(code).not.toMatch(/\bimport\s*\(/);
    }
  });
});

describe.skipIf(!browserPath)('generated beat rendered in an OfflineAudioContext', () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  let origin = '';
  const requests: string[] = [];
  const measured: string[] = [];
  let sampleWorkingBpm = 0;
  let sampleSchedule: BeatEvent[] = [];
  let sampleBeatsA: number[] = [];
  let sampleBeatsB: number[] = [];

  type BeatPageApi = {
    render: (e: unknown, l: number, style: Style, bpm: number) => Promise<unknown>;
    renderFull: (e: unknown, l: number, style: Style, bpm: number, o: unknown) => Promise<unknown>;
    classicFingerprint: () => Promise<number[]>;
    playerCheck: (bpm: number) => Promise<unknown>;
    probeLayerOnsets: (e: unknown, bpm: number) => Promise<{ errors: number[]; peaks: number[] }>;
  };

  async function renderInPage(schedule: BeatEvent[], style: Style, bpm: number): Promise<RenderResult> {
    return page.evaluate(
      (events, length, s, b) => (window as unknown as { __beatPage: BeatPageApi }).__beatPage.render(events, length, s, b),
      schedule,
      LENGTH_SECONDS + 0.5,
      style,
      bpm,
    ) as Promise<RenderResult>;
  }

  interface FullResult { peak: number; tailPeak: number }
  async function renderFullInPage(
    schedule: BeatEvent[], lengthSeconds: number, style: Style, bpm: number,
    options: { stopAt?: number; silentFrom?: number },
  ): Promise<FullResult> {
    return page.evaluate(
      (events, length, s, b, o) => (window as unknown as { __beatPage: BeatPageApi }).__beatPage.renderFull(events, length, s, b, o),
      schedule, lengthSeconds, style, bpm, options,
    ) as Promise<FullResult>;
  }

  beforeAll(async () => {
    const [estA, estB] = [
      await estimateMotionTempo(loadSample(sampleA, 'a.json')),
      await estimateMotionTempo(loadSample(sampleB, 'b.json')),
    ];
    expect(estA).not.toBeNull();
    expect(estB).not.toBeNull();
    const w = selectWorkingBpm(view(estA!), view(estB!), null);
    expect(w.bpm).not.toBeNull();
    sampleWorkingBpm = w.bpm!;
    sampleBeatsA = estA!.beatTimes;
    sampleBeatsB = estB!.beatTimes;
    sampleSchedule = buildBeatSchedule(
      sampleWorkingBpm, estA!.beatTimes, estB!.beatTimes, { startSeconds: 4, endSeconds: 5 }, LENGTH_SECONDS,
    );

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
      args: ['--mute-audio', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required'],
    });
    page = await browser.newPage();
    page.on('request', (r) => requests.push(r.url()));
    await page.goto(`${origin}${PAGE_PATH}`, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean((window as unknown as { __beatPage?: unknown }).__beatPage), { timeout: 15000 });
  }, 30000);

  afterAll(async () => {
    console.log(`[generatedBeatTiming] measured BPM (Working_BPM -> measured): ${measured.join('; ')}`);
    await browser?.close().catch(() => {});
    await server?.close().catch(() => {});
  });

  function check(label: string, workingBpm: number, schedule: BeatEvent[], result: RenderResult): void {
    expect(result.forbiddenCalls).toEqual([]);
    verifyOnsets(label, workingBpm, schedule, result);
  }

  function verifyOnsets(label: string, workingBpm: number, schedule: BeatEvent[], result: RenderResult): void {
    expect(result.forbiddenCalls).toEqual([]);
    for (const kind of ['kick', 'clap', 'hihat'] as const) {
      const scheduled = schedule.filter((e) => e.kind === kind).map((e) => e.timeSeconds);
      const found = result.onsets[kind];
      expect(found.length, `${label}: ${kind} onset count`).toBe(scheduled.length);
      let worst = 0;
      scheduled.forEach((t, i) => { worst = Math.max(worst, Math.abs(found[i] - t)); });
      expect(worst, `${label}: worst ${kind} attack error in seconds`).toBeLessThanOrEqual(ATTACK_TOLERANCE_SECONDS);
    }
    const kicks = result.onsets.kick;
    expect(kicks.length).toBeGreaterThanOrEqual(8);
    const bpm = 60 / ((kicks[kicks.length - 1] - kicks[0]) / (kicks.length - 1));
    measured.push(`${label} ${workingBpm.toFixed(2)} -> ${bpm.toFixed(3)} (${(((bpm - workingBpm) / workingBpm) * 100).toFixed(3)} %)`);
    expect(Math.abs(bpm - workingBpm) / workingBpm, `${label}: measured ${bpm} BPM`).toBeLessThanOrEqual(BACKING_BEAT_TOLERANCE);
  }

  describe.each(STYLES)('%s style', (style) => {
    it('sample pair: attacks on the schedule and measured BPM within 1 percent of the estimated Working_BPM', async () => {
      const before = requests.length;
      const result = await renderInPage(sampleSchedule, style, sampleWorkingBpm);
      check(`${style} sample pair`, sampleWorkingBpm, sampleSchedule, result);
      expect(requests.length).toBe(before); // no request at all during the render
    }, 25000);

    it.each(sweepBpms)('sweep %i BPM: attacks on the schedule and measured BPM within 1 percent', async (bpm) => {
      const before = requests.length;
      const schedule = buildBeatSchedule(bpm, [0.2], [], { startSeconds: 4, endSeconds: 5 }, LENGTH_SECONDS);
      const result = await renderInPage(schedule, style, bpm);
      check(`${style} sweep`, bpm, schedule, result);
      expect(requests.length).toBe(before);
    }, 25000);

    it('is silent 100 ms after a stop in the middle of a bar', async () => {
      const bar = (4 * 60) / sampleWorkingBpm;
      const schedule = buildBeatSchedule(
        sampleWorkingBpm, sampleBeatsA, sampleBeatsB, { startSeconds: 4, endSeconds: 5 }, 4 * bar,
      );
      const first = schedule.find((e) => e.kind === 'kick')!.timeSeconds;
      const stopAt = first + 1.5 * bar; // the middle of bar 2, while organ, bass, reverb and snare tail are sounding
      const result = await renderFullInPage(schedule, 4 * bar + 3, style, sampleWorkingBpm, {
        stopAt,
        silentFrom: stopAt + SILENCE_AFTER_STOP_SECONDS,
      });
      expect(result.peak, `${style}: sound existed before the stop`).toBeGreaterThan(0.1);
      expect(result.tailPeak, `${style}: level after the stop`).toBeLessThan(1e-6);
    }, 25000);
  });

  it('Spooky 16-bar render at the estimated Working_BPM peaks at or below the Beat_Peak_Limit', async () => {
    const length = (16 * 4 * 60) / sampleWorkingBpm;
    const schedule = buildBeatSchedule(
      sampleWorkingBpm, sampleBeatsA, sampleBeatsB, { startSeconds: 4, endSeconds: 5 }, length,
    );
    const result = await renderFullInPage(schedule, length + 3, 'spooky', sampleWorkingBpm, {});
    console.log(`[generatedBeatTiming] Spooky 16-bar peak at ${sampleWorkingBpm} BPM: ${result.peak.toFixed(4)}`);
    expect(result.peak).toBeGreaterThan(0.1); // not a silent render
    expect(result.peak).toBeLessThanOrEqual(BEAT_PEAK_LIMIT);
  }, 150000);

  it.each([['sample pair', 0], ['120 BPM', 120]])('Spooky organ, bass, stab, chord and crash attacks land within 1 ms of their scheduled time (%s)', async (_label, fixed) => {
    const b = fixed || sampleWorkingBpm;
    const schedule = buildBeatSchedule(b, [0.2], [], { startSeconds: 4, endSeconds: 5 }, LENGTH_SECONDS);
    const layer = buildSpookyLayer(b, schedule, LENGTH_SECONDS);
    const probe: LayerEvent[] = [];
    for (const kind of ['riff', 'bass', 'stab', 'chord', 'crash'] as const) {
      const ofKind = layer.filter((e) => e.kind === kind);
      expect(ofKind.length, `${kind} events`).toBeGreaterThan(0);
      const step = Math.max(1, Math.floor(ofKind.length / 5));
      probe.push(...ofKind.filter((_, i) => i % step === 0));
    }
    const { errors, peaks } = await page.evaluate(
      (events, bpm) => (window as unknown as { __beatPage: BeatPageApi }).__beatPage.probeLayerOnsets(events, bpm),
      probe,
      b,
    );
    expect(errors).toHaveLength(probe.length);
    errors.forEach((err, i) => {
      expect(Number.isNaN(err), `${probe[i].kind} ${i} is silent`).toBe(false);
      expect(Math.abs(err), `${probe[i].kind} ${i} attack error in seconds`).toBeLessThanOrEqual(ATTACK_TOLERANCE_SECONDS);
      expect(peaks[i]).toBeGreaterThan(0.02);
      expect(peaks[i]).toBeLessThanOrEqual(BEAT_PEAK_LIMIT);
    });
  }, 40000);

  it('Classic voices are unchanged: the render matches the fingerprint taken before task 9.2', async () => {
    const got = await page.evaluate(
      () => (window as unknown as { __beatPage: BeatPageApi }).__beatPage.classicFingerprint(),
    );
    expect(got).toHaveLength(CLASSIC_FINGERPRINT.length);
    got.forEach((v, i) => expect(Math.abs(v - CLASSIC_FINGERPRINT[i]), `fingerprint value ${i}`).toBeLessThanOrEqual(0.002));
  });

  it('Spooky player: not silent after a start or a seek into the middle of a chord, silent within 150 ms of stop()', async () => {
    const r = (await page.evaluate(
      (b) => (window as unknown as { __beatPage: BeatPageApi }).__beatPage.playerCheck(b),
      sampleWorkingBpm,
    )) as { state: string; errors: string[]; rmsAfterStart: number; rmsAfterSeek: number; peakAfterStop: number };
    expect(r.errors).toEqual([]);
    expect(r.state).toBe('running');
    expect(r.rmsAfterStart).toBeGreaterThan(0.005);
    expect(r.rmsAfterSeek).toBeGreaterThan(0.005);
    expect(r.peakAfterStop).toBeLessThan(1e-6);
  }, 20000);
  it('sends no request outside 127.0.0.1 and requests no audio file', () => {
    expect(requests.length).toBeGreaterThan(0);
    for (const url of requests) {
      expect(url.startsWith(`${origin}/`) || url.startsWith('data:') || url.startsWith('blob:'), `request to ${url}`).toBe(true);
      expect(url).not.toMatch(/\.(mp3|wav|ogg|m4a|flac|aac|webm|mp4)(\?|$)/i);
    }
  });
});
