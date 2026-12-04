// Final-release capture (task 9.7): node capture4.mjs [baseUrl]. Local only, sample pair and generated sound only.
// Writes final-*.png next to this file and prints the readouts it saw as JSON.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.argv[2] ?? 'http://localhost:5173/';
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (page, s) => page.$eval(s, (e) => e.textContent.trim()).catch(() => null);
const out = {};
const browser = await puppeteer.launch({ executablePath: edge, headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
try {
  for (const [w, h] of [[1366, 768], [390, 844]]) {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => console.error('pageerror', e.message));
    const foreign = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (u.origin !== new URL(base).origin && u.protocol.startsWith('http')) foreign.push(r.url()); });
    await page.goto(base, { waitUntil: 'load' });
    await sleep(400);
    await page.screenshot({ path: path.join(here, `final-empty-${w}.png`) });
    await page.click('#sample-button');
    await page.waitForFunction(() => document.querySelector('#btn-play') && getComputedStyle(document.querySelector('#app')).display !== 'none', { timeout: 60000 });
    await page.waitForFunction(() => /\d+\.\d BPM/.test(document.querySelector('#audio-beat-line')?.textContent ?? ''), { timeout: 30000 });
    await sleep(2500);
    out[w] = {
      trimNoteA: await text(page, '#trim-note-a'),
      trimNoteB: await text(page, '#trim-note-b'),
      statusA: await text(page, '#status-a'),
      statusB: await text(page, '#status-b'),
      beatLine: await text(page, '#audio-beat-line'),
      beatStyle: await page.$eval('#sel-beat-style', (e) => e.value),
      beatNote: await text(page, '#audio-beat-note'),
      figure: await text(page, '#btn-figure'),
      proposed: await text(page, '#proposed'),
      windowReadout: await text(page, '#share-window-readout'),
      fps: await text(page, '#share-fps'),
    };
    await page.screenshot({ path: path.join(here, `final-sample-fold-${w}.png`) });
    // Paused at the middle of the transition: drawn hands and feet on the Skeleton.
    await page.evaluate(() => {
      const m = /Transition_Start \d+\.\d+ s \((\d+) frames\), Transition_Length \d+\.\d+ s \((\d+) frames\)/.exec(document.querySelector('#settings-readout')?.textContent ?? '');
      const mid = m ? Number(m[1]) + Math.floor(Number(m[2]) / 2) : 0;
      const s = document.querySelector('#scrub');
      s.value = String(mid);
      s.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(500);
    await page.evaluate(() => document.querySelector('#views').scrollIntoView({ block: 'start' }));
    await sleep(300);
    await page.screenshot({ path: path.join(here, `final-skeleton-mid-${w}.png`) });
    await page.evaluate(() => { document.querySelector('#more-options').open = true; });
    await sleep(300);
    out[w].handsNote = await page.evaluate(() => [...document.querySelectorAll('body *')].map((e) => e.children.length === 0 ? e.textContent : '').find((t) => /drawn/i.test(t) && /tracked/i.test(t)) ?? null);
    await page.screenshot({ path: path.join(here, `final-more-open-${w}.png`), fullPage: true });
    await page.evaluate(() => { document.querySelector('#more-options').open = false; });
    if (w === 1366) {
      await page.evaluate(() => document.querySelector('#btn-record').scrollIntoView({ block: 'center' }));
      await page.click('#btn-record');
      await page.waitForFunction(() => !document.querySelector('#lnk-share-download').hidden || document.querySelector('#share-error').textContent, { timeout: 60000 }).catch(() => {});
      out[w].record = {
        report: await text(page, '#share-report'), check: await text(page, '#share-check'), error: await text(page, '#share-error'),
        progress: await text(page, '#share-progress'), downloadShown: await page.$eval('#lnk-share-download', (e) => !e.hidden),
        fpsAfter: await text(page, '#share-fps'),
      };
      await page.evaluate(() => document.querySelector('#lnk-share-download').scrollIntoView({ block: 'nearest' }));
      await sleep(300);
      await page.screenshot({ path: path.join(here, `final-recorded-${w}.png`) });
    }
    out[w].foreignRequests = foreign;
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify(out, null, 2));
