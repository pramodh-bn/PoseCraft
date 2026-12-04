// UX review capture: node capture.mjs <before|after> [baseUrl]
// Local only. Uses the built-in sample pose files and a text file renamed .mp4 for the error state.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const prefix = process.argv[2] ?? 'before';
const base = process.argv[3] ?? 'http://localhost:5173/';
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => fs.existsSync(p));
const sizes = [[1366, 768], [1920, 1080], [390, 844]];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bad = path.join(os.tmpdir(), 'not-a-video.mp4');
fs.writeFileSync(bad, 'this is plain text, not a video');
const metrics = {};

async function snap(page, name, w) {
  await page.screenshot({ path: path.join(here, `${prefix}-${name}-${w}.png`), fullPage: true });
}
async function loaded(page) {
  await page.click('#sample-button');
  await page.waitForFunction(() => document.querySelector('#btn-play') && getComputedStyle(document.querySelector('#app')).display !== 'none', { timeout: 60000 });
  await page.waitForFunction(() => /\d+\.\d BPM/.test(document.querySelector('#audio-beat-line')?.textContent ?? ''), { timeout: 60000 });
  await sleep(1200);
}

const browser = await puppeteer.launch({ executablePath: edge, headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
try {
  for (const [w, h] of sizes) {
   for (let attempt = 0; attempt < 3; attempt++) { try {
    const open = async () => {
      const page = await browser.newPage();
      await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
      page.on('pageerror', (e) => console.error('pageerror', e.message));
      await page.goto(base, { waitUntil: 'load' });
      await sleep(400);
      return page;
    };
    let page = await open();
    await snap(page, 'empty', w);
    await page.screenshot({ path: path.join(here, `${prefix}-empty-fold-${w}.png`) });
    // error: not a video
    const input = await page.$('#file-a');
    await input.uploadFile(bad);
    await sleep(1500);
    await snap(page, 'error', w);
    await page.close();

    page = await open();
    await loaded(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(here, `${prefix}-sample-fold-${w}.png`) });
    await snap(page, 'sample', w);
    metrics[w] = await page.evaluate(() => {
      const small = [...document.querySelectorAll('button, input, select, a, summary')].filter((e) => e.offsetParent !== null).map((e) => { const r = e.getBoundingClientRect(); return { id: e.id || e.tagName, w: Math.round(r.width), h: Math.round(r.height) }; }).filter((r) => r.h < 32 || r.w < 32);
      const playTop = Math.round(document.querySelector('#btn-play').getBoundingClientRect().top + scrollY);
      return {
        scrollHeight: document.documentElement.scrollHeight,
        scrollWidth: document.documentElement.scrollWidth,
        playTop,
        smallTargets: small.length,
        smallSample: small.slice(0, 8),
        h2: [...document.querySelectorAll('h1,h2,h3')].map((e) => e.textContent.trim()),
      };
    });
    await page.click('#btn-play');
    await sleep(1500);
    await snap(page, 'playing', w);
    await page.click('#btn-pause').catch(() => {});
    for (const [label, key] of [['Frankenstein', 'frankenstein'], ['Stick figure', 'stick'], ['Skeleton', 'skeleton']]) {
      for (let n = 0; n < 4; n++) {
        const t = await page.$eval('#btn-figure', (b) => b.textContent.trim());
        if (t.includes(label)) break;
        await page.click('#btn-figure'); await sleep(200);
      }
      await sleep(300);
      await snap(page, `figure-${key}`, w);
    }
    await page.click('#btn-view-compare');
    await sleep(900);
    await snap(page, 'compare', w);
    await page.click('#btn-view-clips');
    await sleep(500);
    await page.evaluate(() => document.querySelector('#share-panel').scrollIntoView());
    await snap(page, 'share-before', w);
    const rec = await page.$('#btn-record');
    if (rec && !(await page.$eval('#btn-record', (b) => b.disabled))) {
      await page.click('#btn-record');
      await sleep(2500);
      await snap(page, 'share-recording', w);
      await page.click('#btn-record-cancel').catch(() => {});
    } else console.log('record disabled at', w);
    await page.close();
    break; } catch (e) { console.log('retry', w, e.message); await sleep(3000); } }
  }
} finally {
  await browser.close();
}
fs.writeFileSync(path.join(here, `${prefix}-metrics.json`), JSON.stringify(metrics, null, 2));
console.log(JSON.stringify(metrics, null, 2));


