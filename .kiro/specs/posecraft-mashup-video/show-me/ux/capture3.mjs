// Third-pass capture: node capture2.mjs [baseUrl]. Local only. Writes after3-*.png next to this file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.argv[2] ?? 'http://localhost:5173/';
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};
const browser = await puppeteer.launch({ executablePath: edge, headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
try {
  for (const [w, h] of [[1366, 768], [390, 844]]) {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => console.error('pageerror', e.message));
    await page.goto(base, { waitUntil: 'load' });
    await sleep(400);
    out[w] = { swapDisabledAtStart: await page.$eval('#swap-button', (b) => b.disabled) };
    await page.screenshot({ path: path.join(here, `after3-empty-${w}.png`) });
    await page.click('#sample-button');
    await page.waitForFunction(() => document.querySelector('#btn-play') && getComputedStyle(document.querySelector('#app')).display !== 'none', { timeout: 60000 });
    await sleep(2500);
    await page.screenshot({ path: path.join(here, `after3-sample-fold-${w}.png`) });
    out[w].afterLoad = await page.evaluate(() => {
      const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; };
      return { scrollY: Math.round(scrollY), views: r('#views'), record: r('#btn-record'), more: r('#more-options'), pageHeight: document.documentElement.scrollHeight, swapDisabled: document.querySelector('#swap-button').disabled, moreOpen: document.querySelector('#more-options').open };
    });
    if (w === 1366) {
      
      await page.waitForFunction(() => /\d+\.\d BPM/.test(document.querySelector('#audio-beat-line')?.textContent ?? '') && !document.querySelector('#btn-record').disabled, { timeout: 30000 });
      await page.click('#btn-record');
      await page.waitForFunction(() => !document.querySelector('#lnk-share-download').hidden || document.querySelector('#share-error').textContent, { timeout: 40000 }).catch(() => {});
      out[w].record = await page.evaluate(() => ({ link: document.querySelector('#lnk-share-download').textContent, error: document.querySelector('#share-error').textContent, progress: document.querySelector('#share-progress').textContent, note: document.querySelector('#share-record-note').textContent, hidden: document.querySelector('#lnk-share-download').hidden, report: document.querySelector('#share-report').textContent }));
      await page.evaluate(() => document.querySelector('#views').scrollIntoView({ block: 'start' }));
      await sleep(300);
      await page.screenshot({ path: path.join(here, `after3-recorded-fold-${w}.png`) });
      await page.evaluate(() => document.querySelector('#lnk-share-download').scrollIntoView({ block: 'nearest' }));
      await sleep(300);
      out[w].downloadVisible = await page.evaluate(() => { const l = document.querySelector('#lnk-share-download').getBoundingClientRect(); const t = document.querySelector('.transport').getBoundingClientRect(); return { linkBottom: Math.round(l.bottom), barTop: Math.round(t.top) }; });
      await page.screenshot({ path: path.join(here, `after3-recorded-download-${w}.png`) });
    }
    await page.screenshot({ path: path.join(here, `after3-sample-full-${w}.png`), fullPage: true });
    const before = await page.$eval('#proposed', (e) => e.textContent);
    await page.click('#swap-button');
    await sleep(2000);
    out[w].swap = await page.evaluate(() => ({ labelA: document.querySelector('#sample-label-a').textContent, statusA: document.querySelector('#status-a').textContent, proposed: document.querySelector('#proposed').textContent }));
    out[w].swap.proposedBefore = before;
    await page.evaluate(() => document.querySelector('#views').scrollIntoView({ block: 'start' }));
    await sleep(300);
    await page.screenshot({ path: path.join(here, `after3-swapped-fold-${w}.png`) });
    await page.click('#swap-button');
    await sleep(2000);
    out[w].swapTwiceProposedEqual = (await page.$eval('#proposed', (e) => e.textContent)) === before;
    await page.evaluate(() => { document.querySelector('#more-options').open = true; });
    await sleep(300);
    await page.screenshot({ path: path.join(here, `after3-more-open-${w}.png`), fullPage: true });
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify(out, null, 2));

