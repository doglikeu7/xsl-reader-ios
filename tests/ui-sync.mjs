import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { MockGitee } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const shots = path.join(root, 'screenshots');
fs.mkdirSync(shots, { recursive: true });

const mock = await new MockGitee().start();
const remoteText = ['第一章 开始', '', '远端的正文第一段。', '', '第二章 继续', '', '远端的第二段。', '', '第三章 结尾', '', '远端的第三段。', ''].join('\n');
mock.seed('同步测试书.txt', remoteText);
mock.seed('.novel-reader/progress/device-pc.json', JSON.stringify({
  version: 1, deviceId: 'device-pc', currentBook: '同步测试书.txt', currentBookUpdatedAt: '2026-12-30T08:00:00.000Z',
  books: { '同步测试书.txt': { chapterIndex: 2, chapterTitle: '第三章 结尾', paragraphIndex: 0, paragraphOffset: 0, scrollRatio: 0, percent: 70, updatedAt: '2026-12-30T08:00:00.000Z' } },
}));

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const context = await browser.newContext({
  viewport: { width: 393, height: 852 }, screen: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'zh-CN',
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
page.on('console', (message) => { if (message.type() === 'error') errors.push('console: ' + message.text()); });

await page.addInitScript(({ apiBase }) => {
  localStorage.setItem('xsl-reader.sync.v1', JSON.stringify({
    config: { repoUrl: 'https://gitee.com/tester/dsh.git', branch: 'main', apiBase, lastSyncAt: 0 },
    remote: { lastSha: null, books: {}, progressSha: null, progressHash: null },
    lastSummary: '',
  }));
  localStorage.setItem('xsl-secret.gitee-token', 'test-token');
  localStorage.setItem('xsl-reader.prefs.v1', JSON.stringify({ fontSize: 19, lineHeight: 1.9, theme: 'paper', font: 'serif', wide: false, hintShown: true }));
}, { apiBase: mock.url });

const shot = async (name) => { await page.screenshot({ path: path.join(shots, name + '.png') }); };
const readText = async (selector) => (await page.locator(selector).innerText()).trim();
const waitStatus = async (part, timeout = 20000) => {
  await page.waitForFunction((needle) => {
    const node = document.querySelector('.sync-status');
    return !!node && node.innerText.includes(needle);
  }, part, { timeout });
};
const openSync = async () => {
  await page.waitForSelector('#sheet-layer:not([hidden])');
  await page.waitForFunction(() => {
    const node = document.querySelector('.sync-status');
    return !!node && node.innerText.includes('本机设备 ID');
  });
};

await page.goto('http://127.0.0.1:8787/', { waitUntil: 'load' });
await page.waitForSelector('#shelf-view:not([hidden])');
assert.equal(await page.locator('#btn-sync-shelf').isVisible(), true, 'shelf should expose a sync button');
await page.locator('#btn-sync-shelf').click();
await openSync();
assert.equal(await page.locator('.sync-status strong').innerText(), '尚未同步');
assert.equal(await page.locator('input[aria-label="Gitee 仓库地址"]').inputValue(), 'https://gitee.com/tester/dsh.git');
assert.match(await page.locator('input[aria-label="Gitee 私人令牌"]').getAttribute('placeholder'), /已保存在本机/);
await shot('sync-01-initial');

// 1) pull from the mock Gitee repo
await page.locator('.sync-buttons .btn', { hasText: '下载更新' }).click();
await waitStatus('下载完成');
let status = await readText('.sync-status');
assert.match(status, /新增 1 本/);
assert.match(status, /合并 1 条阅读进度/);
await page.locator('#sheet button[aria-label="关闭"]').click();
await page.waitForSelector('.book-card');
assert.equal(await page.locator('.book-card .book-title').innerText(), '同步测试书');
assert.match(await page.locator('.book-card .book-meta').first().innerText(), /3 章/);
assert.match(await readText('.book-card .book-percent'), /70\.0%/);
await shot('sync-02-shelf-after-pull');
console.log('1. pull OK:', status.replace(/\n/g, ' | '));

// 2) open book -> resumes the merged progress (chapter 3 from the PC device)
await page.locator('.book-card .btn-soft').click();
await page.waitForSelector('#reader-view:not([hidden])');
await page.waitForTimeout(500);
assert.equal(await readText('#hd-chapter'), '第三章 结尾');
await shot('sync-03-resumed-chapter');
console.log('2. merged progress applied on open OK');

// 3) move to chapter 1 -> chapter 2, proofread on this device, go back to shelf
await page.locator('#btn-toc').click();
await page.waitForSelector('#sheet-layer:not([hidden])');
await page.locator('.picker-item', { hasText: '第一章 开始' }).click();
await page.waitForTimeout(350);
await page.locator('#hit-next').click();
await page.waitForTimeout(400);
assert.equal(await readText('#hd-chapter'), '第二章 继续');
await page.locator('#btn-settings').click();
await page.waitForSelector('#sheet-layer:not([hidden])');
await page.locator('.sheet-actions .btn', { hasText: '校对当前页' }).click();
await page.waitForSelector('#editor-layer:not([hidden])');
const before = await page.locator('#editor-text').inputValue();
await page.locator('#editor-text').fill(before + '\n（手机校对）');
await page.locator('#editor-save').click();
await page.waitForSelector('#editor-layer', { state: 'hidden' });
await page.waitForTimeout(450);
assert.ok((await readText('#pages-flow')).includes('手机校对'));
await page.locator('#btn-back').click();
await page.waitForSelector('#shelf-view:not([hidden])');
console.log('3. local proofreading + progress change OK');

// 4) push
await page.locator('#btn-sync-shelf').click();
await openSync();
await page.locator('.sync-buttons .btn', { hasText: '上传更新' }).click();
await waitStatus('上传完成');
status = await readText('.sync-status');
assert.match(status, /更新 1 本/);
assert.match(status, /阅读进度已上传/);
await shot('sync-04-pushed');
assert.ok(mock.files.get('同步测试书.txt').toString('utf8').includes('手机校对'), 'proofread text should be on the remote');
const progressKeys = Array.from(mock.files.keys()).filter((key) => key.startsWith('.novel-reader/progress/'));
assert.ok(progressKeys.length >= 2, 'own progress file should exist next to the PC file');
const ownKey = progressKeys.find((key) => !key.endsWith('device-pc.json'));
const ownProgress = JSON.parse(mock.files.get(ownKey).toString('utf8'));
assert.equal(ownProgress.version, 1);
assert.equal(ownProgress.deviceId, ownKey.split('/').pop().replace(/\.json$/, ''));
assert.equal(ownProgress.currentBook, '同步测试书.txt');
assert.equal(ownProgress.books['同步测试书.txt'].chapterIndex, 1);
assert.equal(typeof ownProgress.books['同步测试书.txt'].updatedAt, 'string');
console.log('4. push OK:', status.replace(/\n/g, ' | '), '| own progress', ownKey);

// 5) pushing again without changes is a no-op
await page.locator('.sync-buttons .btn', { hasText: '上传更新' }).click();
await page.waitForFunction(() => {
  const node = document.querySelector('.sync-status');
  return !!node && node.innerText.includes('上传完成') && node.innerText.includes('新增 0 本');
}, null, { timeout: 15000 });
status = await readText('.sync-status');
assert.match(status, /更新 0 本/);
assert.match(status, /阅读进度无变化/);
console.log('5. no-op push OK');

// 6) conflict: edit locally, also change the remote, then pull -> must stop and keep local edits
await page.locator('#sheet button[aria-label="关闭"]').click();
await page.locator('.book-card .btn-soft').click();
await page.waitForSelector('#reader-view:not([hidden])');
await page.waitForTimeout(500);
await page.locator('#btn-settings').click();
await page.locator('.sheet-actions .btn', { hasText: '校对当前页' }).click();
await page.waitForSelector('#editor-layer:not([hidden])');
const second = await page.locator('#editor-text').inputValue();
await page.locator('#editor-text').fill(second + '\n（本地二次修改）');
await page.locator('#editor-save').click();
await page.waitForSelector('#editor-layer', { state: 'hidden' });
await page.waitForTimeout(400);
await page.locator('#btn-back').click();
await page.waitForSelector('#shelf-view:not([hidden])');

mock.seed('同步测试书.txt', remoteText + '\n（远端其他设备修改）\n');
mock.head = mock.branchSha();
await page.locator('#btn-sync-shelf').click();
await openSync();
await page.locator('.sync-buttons .btn', { hasText: '下载更新' }).click();
await waitStatus('本地修改了');
status = await readText('.sync-status');
assert.match(status, /不会覆盖本地修改/);
assert.match(status, /同步测试书\.txt/);
await shot('sync-05-conflict');
// local edit must survive
await page.locator('#sheet button[aria-label="关闭"]').click();
await page.locator('.book-card .btn-soft').click();
await page.waitForSelector('#reader-view:not([hidden])');
await page.waitForTimeout(500);
assert.ok((await readText('#pages-flow')).includes('本地二次修改'), 'local edit should survive a refused pull');
await page.locator('#btn-back').click();
await page.waitForSelector('#shelf-view:not([hidden])');
console.log('6. conflict pull OK (local kept)');

// 7) push after the remote moved ahead -> asks to pull first
await page.locator('#btn-sync-shelf').click();
await openSync();
await page.locator('.sync-buttons .btn', { hasText: '上传更新' }).click();
await waitStatus('请先点「下载更新」');
status = await readText('.sync-status');
assert.match(status, /远端有新更新/);
await shot('sync-06-ahead');
console.log('7. remote-ahead warning OK');

// 8) invalid repo address is rejected in the UI
await page.locator('input[aria-label="Gitee 仓库地址"]').fill('not a repo');
await page.locator('.sync-buttons .btn', { hasText: '保存设置' }).click();
await waitStatus('仓库地址格式');
console.log('8. invalid repo validation OK');

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
await mock.close();
assert.deepEqual(errors, [], 'no page errors expected');
console.log('UI SYNC SMOKE PASSED');