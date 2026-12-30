import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(root, 'screenshots');
fs.mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({
  viewport: { width: 393, height: 852 },
  screen: { width: 393, height: 852 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  locale: 'zh-CN',
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
page.on('console', (message) => { if (message.type() === 'error') errors.push('console: ' + message.text()); });

const shot = async (name) => { await page.screenshot({ path: path.join(shots, name + '.png') }); };
const readText = async (selector) => (await page.locator(selector).innerText()).trim();
const sleep = (ms) => page.waitForTimeout(ms);

await page.goto('http://127.0.0.1:8787/', { waitUntil: 'load' });
await page.waitForSelector('#shelf-view:not([hidden])');
await shot('01-shelf-empty');
assert.equal(await page.locator('#shelf-empty').isVisible(), true, 'empty shelf state should be visible');
console.log('1. shelf empty OK');

await page.setInputFiles('#file-input', path.join(here, 'fixtures', 'sample.txt'));
await page.waitForSelector('.book-card');
await shot('02-shelf-sample');
assert.equal(await page.locator('.book-card').count(), 1);
console.log('2. import sample OK');

await page.locator('.book-card .btn-soft').click();
await page.waitForSelector('#reader-view:not([hidden])');
await sleep(500);
assert.equal(await readText('#hd-chapter'), '第一章 开始');
assert.equal(await page.locator('.pages-flow .para').count(), 2);
const metrics = await page.evaluate(() => {
  const el = document.getElementById('pages-window');
  const para = document.querySelector('.pages-flow .para');
  const style = para ? getComputedStyle(para) : null;
  return {
    innerWidth: window.innerWidth, innerHeight: window.innerHeight,
    pageWidth: el.clientWidth, pageHeight: el.clientHeight,
    fontSize: style && style.fontSize, lineHeight: style && style.lineHeight,
    fontFamily: style && style.fontFamily,
    safeTop: getComputedStyle(document.querySelector('.reader-head')).paddingTop,
  };
});
console.log('   layout metrics:', JSON.stringify(metrics));
assert.ok(metrics.pageWidth > 300 && metrics.pageWidth <= 373, 'page width should fit phone width');
assert.equal(metrics.fontSize, '19px');
await shot('03-reader-sample');
console.log('3. reader open OK');

await page.locator('#btn-toc').click();
await page.waitForSelector('#sheet-layer:not([hidden])');
await shot('04-toc');
assert.equal(await page.locator('.picker-item').count(), 3);
await page.locator('.picker-item', { hasText: '第二章 继续' }).click();
await sleep(400);
assert.equal(await readText('#hd-chapter'), '第二章 继续');
console.log('4. chapter picker OK');

await page.locator('#btn-settings').click();
await page.waitForSelector('#sheet-layer:not([hidden])');
await shot('05-settings');
const fontBefore = await page.evaluate(() => document.documentElement.style.getPropertyValue('--read-font-size'));
await page.locator('button[aria-label="增大字号"]').click();
const fontAfter = await page.evaluate(() => document.documentElement.style.getPropertyValue('--read-font-size'));
assert.equal(fontBefore, '19px');
assert.equal(fontAfter, '20px');
await page.locator('.theme-chip', { hasText: '夜间' }).click();
assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'night');
const pressed = await page.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll('.theme-chip')).map((b) => [b.textContent.trim(), b.getAttribute('aria-pressed')])));
assert.equal(pressed['夜间'], 'true', 'night chip should be marked selected');
assert.notEqual(pressed['纸色'], 'true', 'paper chip should not stay selected');
assert.equal(await page.locator('.segmented button[aria-pressed="true"]').count(), 2, 'line-height and font segments should show one selected each');
await shot('06-settings-night');
await page.locator('#sheet button[aria-label="关闭"]').click();
await sleep(200);
await shot('07-reader-night');
await page.locator('#btn-settings').click();
await page.locator('.theme-chip', { hasText: '纸色' }).click();
await page.locator('button[aria-label="减小字号"]').click();
assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--read-font-size')), '19px');
console.log('5. settings (font + theme) OK');

await page.locator('.sheet-actions .btn', { hasText: '校对当前页' }).click();
await page.waitForSelector('#editor-layer:not([hidden])');
const draftBefore = await page.locator('#editor-text').inputValue();
assert.ok(draftBefore.includes('故事继续'), 'editor should contain the current page text');
await shot('08-proofread');
await page.locator('#editor-text').fill(draftBefore + '\n（已在手机上校对）');
await page.locator('#editor-save').click();
await page.waitForSelector('#editor-layer', { state: 'hidden' });
await sleep(500);
const flowText = await readText('#pages-flow');
assert.ok(flowText.includes('已在手机上校对'), 'proofread edit should be visible after save');
console.log('6. proofread OK');

await page.locator('#btn-back').click();
await page.waitForSelector('#shelf-view:not([hidden])');
await page.setInputFiles('#file-input', path.join(here, 'fixtures', 'gbk.txt'));
await page.waitForFunction(() => document.querySelectorAll('.book-card').length === 2);
const gbkCard = page.locator('.book-card', { hasText: 'gbk' });
const gbkMeta = await gbkCard.locator('.book-meta').first().innerText();
assert.ok(gbkMeta.includes('2 章') && gbkMeta.includes('GB18030'), 'GB18030 file should decode in the browser: ' + gbkMeta);
await gbkCard.locator('.btn-soft').click();
await page.waitForSelector('#reader-view:not([hidden])');
await sleep(400);
assert.equal(await readText('#hd-chapter'), '第一章 开始');
assert.ok((await readText('#pages-flow')).includes('这是GB18030编码的正文'), 'GB18030 text should render');
await page.locator('#btn-back').click();
await page.waitForSelector('#shelf-view:not([hidden])');
console.log('6b. GB18030 import + render OK');
await page.setInputFiles('#file-input', path.join(here, 'fixtures', 'long.txt'));
await page.waitForFunction(() => document.querySelectorAll('.book-card').length === 3);
await shot('09-shelf-two');
const longCard = page.locator('.book-card', { hasText: 'long' });
await longCard.locator('.btn-soft').click();
await page.waitForSelector('#reader-view:not([hidden])');
await sleep(600);
assert.ok((await readText('#hd-chapter')).startsWith('第1章'), 'long book should start at chapter 1');
const indicator1 = await readText('#foot-pct');
assert.match(indicator1, /本页 1\/([2-9]|\d{2,})/, 'long book should paginate: ' + indicator1);
await shot('10-reader-long');
console.log('7. long book pagination OK:', indicator1);

// swipe left (finger moves right-to-left -> next page)
const rect = await page.locator('#reading').boundingBox();
await page.mouse.move(rect.x + rect.width * 0.78, rect.y + rect.height * 0.5);
await page.mouse.down();
await page.mouse.move(rect.x + rect.width * 0.55, rect.y + rect.height * 0.5, { steps: 6 });
await page.mouse.move(rect.x + rect.width * 0.18, rect.y + rect.height * 0.5, { steps: 6 });
await page.mouse.up();
await sleep(450);
const indicator2 = await readText('#foot-pct');
assert.notEqual(indicator2, indicator1, 'swipe should turn the page');
assert.match(indicator2, /本页 2\//, 'swipe should advance to page 2: ' + indicator2);
await shot('11-reader-long-page2');
console.log('8. swipe page turn OK:', indicator2);

// tap the right edge to advance
await page.locator('#hit-next').click();
await sleep(450);
const indicator3 = await readText('#foot-pct');
assert.notEqual(indicator3, indicator2, 'edge tap should turn the page');
console.log('9. edge tap OK:', indicator3);

// keep advancing until the chapter changes
let reached = false;
for (let i = 0; i < 40; i += 1) {
  const chapter = await readText('#hd-chapter');
  if (chapter.includes('第2章')) { reached = true; break; }
  const disabled = await page.locator('#hit-next').isDisabled();
  if (disabled) break;
  await page.locator('#hit-next').click();
  await sleep(260);
}
assert.equal(reached, true, 'turning past the last page should enter chapter 2');
console.log('10. cross-chapter turn OK');
await shot('12-reader-chapter2');

// let the debounced progress save land, then reload and confirm auto-resume
await sleep(900);
const beforeReload = {
  chapter: await readText('#hd-chapter'),
  pct: await readText('#foot-pct'),
};
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('#reader-view:not([hidden])', { timeout: 8000 });
await sleep(800);
const afterReload = {
  chapter: await readText('#hd-chapter'),
  pct: await readText('#foot-pct'),
};
console.log('11. reload before/after:', JSON.stringify({ beforeReload, afterReload }));
assert.equal(afterReload.chapter, beforeReload.chapter, 'reload should resume the same chapter');
assert.equal(afterReload.pct, beforeReload.pct, 'reload should resume the same page');
await shot('13-reload-resume');

// chapter picker on the long book should paginate 10 per page
await page.locator('#btn-toc').click();
await page.waitForSelector('#sheet-layer:not([hidden])');
assert.equal(await page.locator('.picker-item').count(), 10);
const range1 = await readText('.picker-range');
await page.locator('button[aria-label="下一组章节"]').click();
await sleep(150);
const range2 = await readText('.picker-range');
assert.notEqual(range1, range2);
await shot('14-toc-page2');
await page.locator('#sheet-mask').click({ position: { x: 20, y: 20 } });
console.log('12. chapter picker pagination OK:', range1, '->', range2);

// landscape reflow
await page.setViewportSize({ width: 852, height: 393 });
await sleep(700);
const landscape = await page.evaluate(() => ({
  pageWidth: document.getElementById('pages-window').clientWidth,
  foot: document.getElementById('foot-pct').textContent,
  overflow: document.documentElement.scrollWidth > window.innerWidth,
}));
console.log('13. landscape:', JSON.stringify(landscape));
assert.ok(landscape.pageWidth > 373 && landscape.pageWidth <= 680, 'landscape should widen the page window');
assert.equal(landscape.overflow, false, 'no horizontal overflow in landscape');
await shot('15-landscape');
await page.setViewportSize({ width: 393, height: 852 });
await sleep(500);

// desktop/tablet-ish wide viewport check
await page.setViewportSize({ width: 1024, height: 768 });
await sleep(600);
const wide = await page.evaluate(() => ({ pageWidth: document.getElementById('pages-window').clientWidth }));
assert.ok(wide.pageWidth <= 680 && wide.pageWidth > 600, 'default desktop width is capped at 680');
console.log('14. wide viewport OK:', JSON.stringify(wide));
await shot('16-desktop');

// delete flow with confirmation dialog
await page.locator('#btn-back').click();
await page.waitForSelector('#shelf-view:not([hidden])');
const sampleCard = page.locator('.book-card', { hasText: 'sample' });
await sampleCard.locator('.btn-ghost').click();
await page.waitForSelector('#dialog-layer:not([hidden])');
await shot('17-delete-confirm');
await page.locator('#dialog-cancel').click();
await page.waitForSelector('#dialog-layer', { state: 'hidden' });
assert.equal(await page.locator('.book-card').count(), 3, 'cancel delete should keep the book');
await sampleCard.locator('.btn-ghost').click();
await page.locator('#dialog-ok').click();
await page.waitForFunction(() => document.querySelectorAll('.book-card').length === 2);
assert.equal(await page.locator('.book-card', { hasText: 'sample' }).count(), 0, 'confirmed delete should remove the book');
console.log('15. delete with confirmation OK');

console.log('16. errors:', errors.length ? errors : 'none');
await browser.close();
assert.deepEqual(errors, [], 'no page errors expected');
console.log('UI SMOKE PASSED');