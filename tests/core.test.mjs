import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  decodeText, encodingLabel, parseChapters, chapterOf, normalizeEol, paragraphsFor,
  paragraphSpanInText, paragraphProgress, bookPercent, formatBytes, replaceChapterText,
} from '../mobile/core.js';

const GBK_BYTES = Buffer.from('tdrSu9XCIL+qyrwKxOO6w6OsysC956GjCtXiyse12rb+ts6howo=', 'base64');
const GBK_BOOK = Buffer.from('tdrSu9XCIL+qyrwKxOO6w6OsysC956GjCgq12rb+ts7E2sjdoaMKCrXatv7VwiC8zND4CtXiwO+7udPQxNrI3aGjCg==', 'base64');

test('decodeText: UTF-8 with and without BOM', () => {
  const plain = new TextEncoder().encode('第一章 开始\n你好。\n');
  const decoded = decodeText(plain);
  assert.equal(decoded.encoding, 'utf-8');
  assert.equal(decoded.bom, false);
  assert.equal(decoded.text, '第一章 开始\n你好。\n');

  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(plain)]);
  const withBom = decodeText(bom);
  assert.equal(withBom.encoding, 'utf-8');
  assert.equal(withBom.bom, true);
  assert.equal(withBom.text, '第一章 开始\n你好。\n');
});

test('decodeText: UTF-16 LE / BE', () => {
  const source = '第二章 继续\n正文内容。\n';
  const leBody = Buffer.from(source, 'utf16le');
  const le = decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), leBody]));
  assert.equal(le.encoding, 'utf-16le');
  assert.equal(le.bom, true);
  assert.equal(le.text, source);

  const beBody = Buffer.from(leBody);
  for (let i = 0; i + 1 < beBody.length; i += 2) { const t = beBody[i]; beBody[i] = beBody[i + 1]; beBody[i + 1] = t; }
  const be = decodeText(Buffer.concat([Buffer.from([0xfe, 0xff]), beBody]));
  assert.equal(be.encoding, 'utf-16be');
  assert.equal(be.text, source);
});

test('decodeText: GB18030 fallback matches the plugin', () => {
  const decoded = decodeText(GBK_BYTES);
  assert.equal(decoded.encoding, 'gb18030');
  assert.equal(decoded.text, '第一章 开始\n你好，世界。\n这是第二段。\n');
});

test('parseChapters: headings, preface and single-chapter fallback', () => {
  const withPreface = '这是一段前言。\n\n第一章 开始\n正文\n第二章 继续\n正文\n番外 小记\n正文';
  const chapters = parseChapters(withPreface);
  assert.deepEqual(chapters.map((c) => c.title), ['前言', '第一章 开始', '第二章 继续', '番外 小记']);
  assert.equal(withPreface.slice(chapters[0].start, chapters[1].start).includes('前言'), true);

  const plain = parseChapters('只是普通文本，没有任何章节标题。');
  assert.deepEqual(plain, [{ start: 0, title: '正文' }]);

  const compact = parseChapters('第一章初遇\n内容\nChapter 2\n内容');
  assert.equal(compact.length, 2);
  assert.equal(compact[0].title, '第一章初遇');
  assert.equal(compact[1].title, 'Chapter 2');
});

test('chapterOf slices the book without losing text', () => {
  const text = normalizeEol(readFileSync(new URL('./fixtures/sample.txt', import.meta.url), 'utf8'));
  const chapters = parseChapters(text);
  assert.equal(chapters.length, 3);
  const last = chapterOf(text, chapters, 2);
  assert.equal(last.index, 2);
  assert.equal(last.title, '第三章 尾声');
  assert.equal(last.end, text.length);
  let joined = '';
  for (let i = 0; i < chapters.length; i += 1) joined += chapterOf(text, chapters, i).text;
  assert.equal(joined, text);
});

test('paragraphsFor drops blank lines and a repeated title line', () => {
  const chapter = { title: '第一章 开始', text: '第一章 开始\n\n  第一段  \n\n第二段\n' };
  assert.deepEqual(paragraphsFor(chapter), ['第一段', '第二段']);
  assert.deepEqual(paragraphsFor({ title: '标题', text: '' }), []);
  const noTitle = { title: '标题', text: '一\n二\n\n三' };
  assert.deepEqual(paragraphsFor(noTitle), ['一', '二', '三']);
});

test('paragraphSpanInText maps paragraph indices back to raw offsets', () => {
  const text = '第一章 开始\r\n\r\n第一段\r\n第二段\r\n第三段\r\n';
  const chapter = { title: '第一章 开始', text };
  const span = paragraphSpanInText(text, '第一章 开始', 1, 2);
  const raw = normalizeEol(text);
  assert.equal(span.text, '第二段\n第三段');
  assert.equal(raw.slice(span.start, span.end), span.text);

  const first = paragraphSpanInText(text, '第一章 开始', 0, 0);
  assert.equal(first.text, '第一段');

  const empty = { title: '标题', text: '标题\n' };
  assert.deepEqual(paragraphsFor(empty), []);
});

test('progress helpers match the plugin', () => {
  assert.equal(paragraphProgress(0, 0, 4), 0);
  assert.equal(paragraphProgress(2, 0, 4), 0.5);
  assert.equal(paragraphProgress(3, 1, 4), 1);
  assert.equal(paragraphProgress(0, 0, 0), 0);
  assert.equal(bookPercent(0, 0, 4), 0);
  assert.equal(bookPercent(1, 0.5, 4), 37.5);
  assert.equal(bookPercent(3, 1, 4), 100);
  assert.equal(bookPercent(99, 1, 4), 100);
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3.0 MB');
  assert.equal(encodingLabel('utf-8', true), 'UTF-8 BOM');
  assert.equal(encodingLabel('gb18030'), 'GB18030');
});

test('replaceChapterText + reparse keeps the rest of the book intact', () => {
  const text = normalizeEol(readFileSync(new URL('./fixtures/sample.txt', import.meta.url), 'utf8'));
  const chapters = parseChapters(text);
  const chapter = chapterOf(text, chapters, 1);
  const edited = chapter.text.replace('故事继续。', '故事继续（已校对）。');
  const replaced = replaceChapterText(text, chapters, 1, edited);
  assert.equal(replaced.chapters.length, 3);
  assert.equal(replaced.chapters[1].title, '第二章 继续');
  const after = chapterOf(replaced.text, replaced.chapters, 1);
  assert.match(after.text, /已校对/);
  assert.match(chapterOf(replaced.text, replaced.chapters, 2).text, /最后一章/);
  assert.equal(replaced.text.length, text.length + 5);
});