/** Xsl Reader mobile — pure text helpers shared by the web app and Node tests. */

const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UTF16LE_BOM = [0xff, 0xfe];
const UTF16BE_BOM = [0xfe, 0xff];

const HEADING_RE = /^(?:第[0-9零〇一二两三四五六七八九十百千万]{1,12}[章节回卷集部篇]|序章|序言|楔子|引子|前言|后记|尾声|终章|番外[0-9零〇一二两三四五六七八九十百千万]{0,6}|Chapter\s+\d+)(?:[\s:：、.\-—_].*)?$/i;
const COMPACT_HEADING_RE = /^第[0-9零〇一二两三四五六七八九十百千万]{1,12}[章节回].{0,24}$/;

function startsWithBytes(bytes, prefix) {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) if (bytes[i] !== prefix[i]) return false;
  return true;
}

function swapBytes(bytes) {
  const out = new Uint8Array(bytes.length - (bytes.length % 2));
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    out[i] = bytes[i + 1];
    out[i + 1] = bytes[i];
  }
  return out;
}

function looksLikeUtf16(bytes) {
  const length = Math.min(bytes.length, 8192);
  if (length < 8) return null;
  let evenZero = 0;
  let oddZero = 0;
  let pairs = 0;
  for (let i = 0; i + 1 < length; i += 2) {
    pairs += 1;
    if (bytes[i] === 0) evenZero += 1;
    if (bytes[i + 1] === 0) oddZero += 1;
  }
  if (pairs === 0) return null;
  if (oddZero / pairs > 0.25 && evenZero / pairs < 0.05) return 'utf-16le';
  if (evenZero / pairs > 0.25 && oddZero / pairs < 0.05) return 'utf-16be';
  return null;
}

/**
 * Decode a TXT file the same way the desktop plugin does: BOM first, then valid
 * UTF-8, GB18030 and Big5, with a lenient GB18030 fallback.
 * @param {ArrayBuffer | Uint8Array} input raw bytes
 * @returns {{text: string, encoding: string, bom: boolean}}
 */
export function decodeText(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (startsWithBytes(bytes, UTF8_BOM)) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8', bom: true };
  }
  if (startsWithBytes(bytes, UTF16LE_BOM)) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le', bom: true };
  }
  if (startsWithBytes(bytes, UTF16BE_BOM)) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be', bom: true };
  }
  const guess = looksLikeUtf16(bytes);
  if (guess === 'utf-16le') {
    try { return { text: new TextDecoder('utf-16le', { fatal: true }).decode(bytes), encoding: 'utf-16le', bom: false }; } catch { /* try others */ }
  } else if (guess === 'utf-16be') {
    try { return { text: new TextDecoder('utf-16be', { fatal: true }).decode(bytes), encoding: 'utf-16be', bom: false }; } catch { /* try others */ }
  }
  for (const encoding of ['utf-8', 'gb18030', 'big5']) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      return { text, encoding, bom: false };
    } catch { /* try the next decoder */ }
  }
  return { text: new TextDecoder('gb18030').decode(bytes), encoding: 'gb18030', bom: false };
}

/** @param {string} encoding @param {boolean} [bom] */
export function encodingLabel(encoding, bom = false) {
  if (encoding === 'utf-8') return bom ? 'UTF-8 BOM' : 'UTF-8';
  if (encoding === 'utf-16le') return 'UTF-16 LE';
  if (encoding === 'utf-16be') return 'UTF-16 BE';
  if (encoding === 'gb18030') return 'GB18030';
  if (encoding === 'big5') return 'Big5';
  return String(encoding || 'UTF-8');
}

function isHeading(trimmed) {
  if (trimmed.length > 60) return false;
  if (HEADING_RE.test(trimmed)) return true;
  return trimmed.length <= 36 && COMPACT_HEADING_RE.test(trimmed) && !/[，。！？；,!?;]/.test(trimmed);
}

/**
 * Split text into chapter start offsets. Lossless: a single chapter covers text
 * with no recognizable headings.
 * @param {string} text full decoded book
 * @returns {{title: string, start: number}[]}
 */
export function parseChapters(text) {
  if (typeof text !== 'string') text = '';
  const starts = [];
  const length = text.length;
  let pos = 0;
  while (pos < length) {
    const newline = text.indexOf('\n', pos);
    const lineEnd = newline === -1 ? length : newline;
    const contentEnd = lineEnd > pos && text[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd;
    const trimmed = text.slice(pos, contentEnd).trim();
    if (trimmed.length > 0 && isHeading(trimmed)) starts.push({ start: pos, title: trimmed });
    if (newline === -1) break;
    pos = newline + 1;
  }
  if (starts.length === 0) return [{ start: 0, title: '正文' }];
  if (starts[0].start > 0) {
    const prefix = text.slice(0, starts[0].start);
    if (prefix.trim().length > 0) starts.unshift({ start: 0, title: '前言' });
    else starts[0] = { ...starts[0], start: 0 };
  }
  return starts;
}

/** @param {string} text @param {{start:number,title:string}[]} chapters @param {number} index */
export function chapterOf(text, chapters, index) {
  const safe = Math.max(0, Math.min(chapters.length - 1, Math.trunc(Number(index) || 0)));
  const start = chapters[safe].start;
  const end = safe + 1 < chapters.length ? chapters[safe + 1].start : text.length;
  return { index: safe, title: chapters[safe].title, start, end, text: text.slice(start, end) };
}

/** @param {string} text */
export function normalizeEol(text) {
  return String(text || '').split('\r\n').join('\n').split('\r').join('\n');
}

/**
 * Paragraphs of a chapter: trimmed non-empty lines, dropping a leading line that
 * repeats the chapter title. Mirrors paragraphsFor in the DSH plugin.
 * @param {{text: string, title: string}} chapter
 * @returns {string[]}
 */
export function paragraphsFor(chapter) {
  if (!chapter || !chapter.text) return [];
  const lines = normalizeEol(chapter.text).split('\n');
  let first = 0;
  while (first < lines.length && lines[first].trim() === '') first += 1;
  let rest = lines;
  if (first < lines.length && lines[first].trim() === chapter.title) rest = lines.slice(first + 1);
  const paragraphs = [];
  for (const line of rest) {
    const trimmed = line.trim();
    if (trimmed) paragraphs.push(trimmed);
  }
  return paragraphs;
}

/**
 * Locate the raw-text span covering paragraphs firstIndex..lastIndex (inclusive).
 * Returns offsets into the EOL-normalized chapter text.
 * @returns {{start:number,end:number,text:string}}
 */
export function paragraphSpanInText(chapterText, chapterTitle, firstIndex, lastIndex) {
  const raw = normalizeEol(chapterText);
  const lines = raw.split('\n');
  const first = Math.max(0, Math.trunc(Number(firstIndex) || 0));
  const last = Math.max(first, Math.trunc(Number(lastIndex) || 0));
  let pos = 0;
  let firstSeen = false;
  let count = -1;
  let start = -1;
  let end = -1;
  for (const line of lines) {
    const lineStart = pos;
    const lineEnd = pos + line.length;
    const trimmed = line.trim();
    if (trimmed !== '') {
      if (!firstSeen) {
        firstSeen = true;
        if (trimmed === chapterTitle) { pos = lineEnd + 1; continue; }
      }
      count += 1;
      if (count === first) start = lineStart;
      if (count === last) { end = lineEnd; break; }
    }
    pos = lineEnd + 1;
  }
  if (start < 0 || end < start) return { start: raw.length, end: raw.length, text: '' };
  return { start, end, text: raw.slice(start, end) };
}

/** @returns {number} 0..1 within the chapter */
export function paragraphProgress(index, offset, count) {
  const total = Math.max(0, Math.trunc(Number(count) || 0));
  if (total === 0) return 0;
  const safe = Math.max(0, Math.min(total, Math.trunc(Number(index) || 0)));
  const off = Math.max(0, Math.min(1, Number(offset) || 0));
  return Math.min(1, Math.max(0, (safe + off) / total));
}

/** @returns {number} 0..100 across the whole book */
export function bookPercent(chapterIndex, ratio, chapterCount) {
  const count = Math.max(1, Math.trunc(Number(chapterCount) || 1));
  const c = Math.max(0, Math.min(count - 1, Math.trunc(Number(chapterIndex) || 0)));
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  return Math.min(100, Math.max(0, ((c + r) / count) * 100));
}


/**
 * Replace one chapter's whole span with edited text (EOL-normalized) and re-run
 * chapter detection on the full book. Returns the new book text and chapters.
 * @param {string} bookText @param {{start:number,title:string}[]} chapters
 * @param {number} chapterIndex @param {string} editedChapterText
 * @returns {{text: string, chapters: {title:string,start:number}[]}}
 */
export function replaceChapterText(bookText, chapters, chapterIndex, editedChapterText) {
  const chapter = chapterOf(bookText, chapters, chapterIndex);
  const newText = bookText.slice(0, chapter.start) + editedChapterText + bookText.slice(chapter.end);
  return { text: newText, chapters: parseChapters(newText) };
}

/** @param {number} bytes */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}