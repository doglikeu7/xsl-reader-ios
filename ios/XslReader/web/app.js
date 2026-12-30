/** Xsl Reader mobile — standalone reader that mirrors the DSH plugin's right-sidebar mode. */
import {
  decodeText, encodingLabel, parseChapters, chapterOf, normalizeEol, paragraphsFor,
  paragraphSpanInText, paragraphProgress, bookPercent, formatBytes, replaceChapterText,
} from './core.js';
import {
  GiteeClient, SyncController, parseGiteeRepo, normalizeProgressEntry, SYNC_API_BASE,
} from './sync.js';

const ICONS = {
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5.2c2.6-.7 5.1-.2 8.5 1.8 3.4-2 5.9-2.5 8.5-1.8v13c-2.6-.7-5.1-.2-8.5 1.8-3.4-2-5.9-2.5-8.5-1.8z"/><path d="M12 7v14"/></svg>',
  left: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 6l-6 6 6 6"/></svg>',
  right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 6l6 6-6 6"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
};

const $ = (id) => document.getElementById(id);
const els = {
  shelfView: $('shelf-view'), readerView: $('reader-view'),
  shelfCount: $('shelf-count'), bookList: $('book-list'), shelfEmpty: $('shelf-empty'),
  searchInput: $('search-input'), importBtn: $('import-btn'), emptyImportBtn: $('empty-import-btn'), fileInput: $('file-input'),
  btnSyncShelf: $('btn-sync-shelf'),
  hdChapter: $('hd-chapter'), hdBook: $('hd-book'), btnBack: $('btn-back'), btnToc: $('btn-toc'), btnSettings: $('btn-settings'),
  reading: $('reading'), pagesWindow: $('pages-window'), pagesTrack: $('pages-track'), pagesFlow: $('pages-flow'),
  hitPrev: $('hit-prev'), hitNext: $('hit-next'), turnPrev: $('turn-prev'), turnNext: $('turn-next'),
  footChapter: $('foot-chapter'), footPct: $('foot-pct'), footBar: $('foot-bar'),
  sheetLayer: $('sheet-layer'), sheet: $('sheet'), sheetMask: $('sheet-mask'),
  editorLayer: $('editor-layer'), editorText: $('editor-text'), editorSub: $('editor-sub'), editorCancel: $('editor-cancel'), editorSave: $('editor-save'),
  dialogLayer: $('dialog-layer'), dialogTitle: $('dialog-title'), dialogText: $('dialog-text'), dialogOk: $('dialog-ok'), dialogCancel: $('dialog-cancel'), dialogMask: $('dialog-mask'),
  toast: $('toast'), themeColor: $('theme-color'),
};

/* ------------------------------------------------------------------ state */
const PREFS_KEY = 'xsl-reader.prefs.v1';
const LAST_KEY = 'xsl-reader.lastBookId';
const DB_NAME = 'xsl-reader-mobile';
const DB_VERSION = 1;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const THEME_COLORS = { paper: '#f3ede0', white: '#f6f6f7', night: '#0f1013' };
const LINE_HEIGHTS = [1.6, 1.8, 1.9, 2.05];
const DEFAULT_PREFS = { fontSize: 19, lineHeight: 1.9, theme: 'paper', font: 'serif', wide: false, hintShown: false };
function storageGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function storageSet(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } }
function storageRemove(key) { try { localStorage.removeItem(key); return true; } catch { return false; } }
const SYNC_KEY = 'xsl-reader.sync.v1';
const DEVICE_KEY = 'xsl-reader.deviceId';
const SYNC_SECRET_KEY = 'gitee-token';
const DEFAULT_SYNC_CONFIG = { repoUrl: 'https://gitee.com/xgnmddxs/dsh.git', branch: 'main', apiBase: SYNC_API_BASE, lastSyncAt: 0 };
function loadSyncState() {
  let saved = {};
  try { saved = JSON.parse(storageGet(SYNC_KEY) || '{}') || {}; } catch { saved = {}; }
  const config = { ...DEFAULT_SYNC_CONFIG, ...(saved.config && typeof saved.config === 'object' ? saved.config : {}) };
  const remote = { lastSha: null, books: {}, progressSha: null, progressHash: null, ...(saved.remote && typeof saved.remote === 'object' ? saved.remote : {}) };
  if (!remote.books || typeof remote.books !== 'object' || Array.isArray(remote.books)) remote.books = {};
  return { config, remote, lastSummary: typeof saved.lastSummary === 'string' ? saved.lastSummary : '' };
}
function saveSyncState() {
  try {
    storageSet(SYNC_KEY, JSON.stringify({ config: state.sync.config, remote: state.sync.remote, lastSummary: state.sync.lastSummary }));
  } catch { /* storage unavailable */ }
}
function getDeviceId() {
  let id = null;
  try { id = storageGet(DEVICE_KEY); } catch { id = null; }
  if (!id) {
    id = newId();
    try { storageSet(DEVICE_KEY, id); } catch { /* in-memory only */ }
  }
  state.deviceId = id;
  return id;
}

const state = {
  books: [],
  query: '',
  current: null,
  chapter: null,
  paragraphs: [],
  pages: { count: 1, index: 0, anchors: [0], pagesOf: [] },
  pendingTarget: null,
  prefs: loadPrefs(),
  editorOpen: false,
  sheetDraw: null,
  sheetType: null,
  flipping: false,
  sync: loadSyncState(),
  syncBusy: false,
  syncDraft: null,
  tokenPresent: false,
  deviceId: null,
};

function loadPrefs() {
  let saved = {};
  try { saved = JSON.parse(storageGet(PREFS_KEY) || '{}') || {}; } catch { saved = {}; }
  const prefs = { ...DEFAULT_PREFS };
  const size = Number(saved.fontSize);
  if (Number.isFinite(size)) prefs.fontSize = Math.min(30, Math.max(14, Math.round(size)));
  const lh = Number(saved.lineHeight);
  if (Number.isFinite(lh)) prefs.lineHeight = Math.min(2.3, Math.max(1.5, lh));
  if (['paper', 'white', 'night'].includes(saved.theme)) prefs.theme = saved.theme;
  if (['serif', 'sans'].includes(saved.font)) prefs.font = saved.font;
  prefs.wide = saved.wide === true;
  prefs.hintShown = saved.hintShown === true;
  return prefs;
}
function savePrefs() {
  try { storageSet(PREFS_KEY, JSON.stringify(state.prefs)); } catch { /* storage may be unavailable */ }
}
function applyPrefs() {
  const root = document.documentElement;
  root.dataset.theme = state.prefs.theme;
  root.dataset.font = state.prefs.font;
  root.style.setProperty('--read-font-size', state.prefs.fontSize + 'px');
  root.style.setProperty('--read-line-height', String(state.prefs.lineHeight));
  els.themeColor.setAttribute('content', THEME_COLORS[state.prefs.theme] || THEME_COLORS.paper);
  document.body.style.background = 'var(--bg)';
  notifyNativeTheme();
}
function notifyNativeTheme() {
  try {
    const handlers = globalThis.webkit && globalThis.webkit.messageHandlers;
    if (handlers && handlers.theme) handlers.theme.postMessage(state.prefs.theme === 'night' ? 'dark' : 'light');
  } catch { /* running in a normal browser or PWA, not the iOS shell */ }
}

/* ------------------------------------------------------------------ native bridge & secrets */
function nativeMessageHandler(name) {
  try {
    const handlers = globalThis.webkit && globalThis.webkit.messageHandlers;
    return handlers && handlers[name] ? handlers[name] : null;
  } catch { return null; }
}
async function nativeRequest({ method = 'GET', url, headers = {}, body }) {
  const handler = nativeMessageHandler('nativeHttp');
  if (handler) {
    const response = await handler.postMessage({ method, url, headers, body: body == null ? null : body });
    return { status: response && response.status, body: response && typeof response.body === 'string' ? response.body : '' };
  }
  // Browser preview only: Gitee's API does not send CORS headers, so the iOS shell must use the native bridge.
  const response = await fetch(url, { method, headers, body: body == null ? undefined : body });
  return { status: response.status, body: await response.text() };
}
const SECRET_PREFIX = 'xsl-secret.';
async function secretGet(key) {
  const handler = nativeMessageHandler('keychain');
  if (handler) {
    try { return String((await handler.postMessage({ action: 'get', key })) || ''); } catch { return ''; }
  }
  try { return storageGet(SECRET_PREFIX + key) || ''; } catch { return ''; }
}
async function secretSet(key, value) {
  const handler = nativeMessageHandler('keychain');
  const text = value == null ? '' : String(value);
  if (handler) {
    try {
      if (text) await handler.postMessage({ action: 'set', key, value: text });
      else await handler.postMessage({ action: 'delete', key });
      return true;
    } catch { return false; }
  }
  try {
    if (text) storageSet(SECRET_PREFIX + key, text);
    else storageRemove(SECRET_PREFIX + key);
    return true;
  } catch { return false; }
}

/* ------------------------------------------------------------------ dom helpers */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'style') node.setAttribute('style', value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) node.setAttribute(key, key.startsWith('aria-') || key.startsWith('data-') ? 'true' : '');
    else node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}
function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
function text(value) { return String(value == null ? '' : value); }

let toastTimer = null;
function toast(message, ms = 2400) {
  els.toast.textContent = message;
  els.toast.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => els.toast.classList.remove('show'), ms);
}

function confirmDialog({ title = '确认', text: body = '', okLabel = '确定', danger = false }) {
  return new Promise((resolve) => {
    els.dialogTitle.textContent = title;
    els.dialogText.textContent = body;
    els.dialogOk.textContent = okLabel;
    els.dialogOk.className = 'btn ' + (danger ? 'btn-danger-solid' : 'btn-primary');
    els.dialogLayer.hidden = false;
    const done = (value) => {
      els.dialogLayer.hidden = true;
      els.dialogOk.onclick = null;
      els.dialogCancel.onclick = null;
      els.dialogMask.onclick = null;
      resolve(value);
    };
    els.dialogOk.onclick = () => done(true);
    els.dialogCancel.onclick = () => done(false);
    els.dialogMask.onclick = () => done(false);
  });
}

/* ------------------------------------------------------------------ IndexedDB */
let db = null;
function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('meta')) database.createObjectStore('meta', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('content')) database.createObjectStore('content', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function idb(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function store(name, mode = 'readonly') { return db.transaction(name, mode).objectStore(name); }
async function getAllMeta() { return idb(store('meta').getAll()); }
async function getContent(id) { return idb(store('content').get(id)); }
function putBook(meta, content) {
  return new Promise((resolve, reject) => {
    const transactionValue = db.transaction(['meta', 'content'], 'readwrite');
    transactionValue.objectStore('meta').put(meta);
    if (content) transactionValue.objectStore('content').put(content);
    transactionValue.oncomplete = () => resolve();
    transactionValue.onerror = () => reject(transactionValue.error);
    transactionValue.onabort = () => reject(transactionValue.error);
  });
}
function deleteBookRows(id) {
  return new Promise((resolve, reject) => {
    const transactionValue = db.transaction(['meta', 'content'], 'readwrite');
    transactionValue.objectStore('meta').delete(id);
    transactionValue.objectStore('content').delete(id);
    transactionValue.oncomplete = () => resolve();
    transactionValue.onerror = () => reject(transactionValue.error);
  });
}
function uniqueTitle(base) {
  const titles = new Set(state.books.map((b) => b.title));
  if (!titles.has(base)) return base;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = base + ' (' + n + ')';
    if (!titles.has(candidate)) return candidate;
  }
  return base + ' ' + Date.now();
}
function newId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'b-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/* ------------------------------------------------------------------ bookshelf */
function sortedBooks() {
  return state.books.slice().sort((a, b) => (b.lastReadAt || b.addedAt || 0) - (a.lastReadAt || a.addedAt || 0));
}
function renderShelf() {
  const all = sortedBooks();
  const q = state.query.trim().toLowerCase();
  const list = q ? all.filter((meta) => meta.title.toLowerCase().includes(q)) : all;
  els.shelfCount.textContent = all.length ? '共 ' + all.length + ' 本' : '';
  els.bookList.innerHTML = '';
  els.shelfEmpty.hidden = all.length !== 0;
  if (all.length === 0) return;
  if (list.length === 0) {
    els.bookList.append(el('div', { class: 'picker-empty', text: '没有找到书名包含“' + state.query.trim() + '”的书' }));
    return;
  }
  for (const meta of list) {
    const progress = meta.progress || null;
    const percent = progress && Number.isFinite(Number(progress.percent)) ? clamp(Number(progress.percent), 0, 100) : 0;
    const chapterLabel = progress && progress.chapterTitle ? '读到 ' + progress.chapterTitle : '尚未开始阅读';
    const card = el('article', { class: 'book-card' },
      el('div', { class: 'book-title-row' },
        el('span', { class: 'book-glyph', html: ICONS.book }),
        el('div', { class: 'book-info' },
          el('h2', { class: 'book-title', text: meta.title }),
          el('p', { class: 'book-meta', text: meta.chapterCount + ' 章 · ' + encodingLabel(meta.encoding, meta.bom) + ' · ' + formatBytes(meta.size) }),
          el('p', { class: 'book-meta', text: chapterLabel }),
        ),
      ),
      el('div', { class: 'book-progress' },
        el('div', { class: 'bar' }, el('i', { style: 'width:' + percent.toFixed(1) + '%' })),
        el('span', { class: 'book-percent', text: percent.toFixed(1) + '%' }),
      ),
      el('div', { class: 'book-actions' },
        el('button', { class: 'btn btn-soft btn-sm', type: 'button', onclick: () => openBook(meta.id) }, progress ? '继续阅读' : '开始阅读'),
        el('button', { class: 'btn btn-outline btn-sm', type: 'button', onclick: () => restartBook(meta) }, '从头'),
        el('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': '删除《' + meta.title + '》', onclick: () => removeBook(meta) }, '删除'),
      ),
    );
    els.bookList.append(card);
  }
}

async function importFiles(fileList) {
  const files = Array.from(fileList).filter((file) => /\.txt$/i.test(file.name) || file.type === 'text/plain');
  if (files.length === 0) { toast('请选择 .txt 文件'); els.fileInput.value = ''; return; }
  const skipped = [];
  let imported = 0;
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) { skipped.push(file.name + '（超过 64 MB）'); continue; }
    try {
      const buffer = await file.arrayBuffer();
      const decoded = decodeText(buffer);
      const bookText = normalizeEol(decoded.text);
      if (!bookText.trim()) { skipped.push(file.name + '（空文件）'); continue; }
      const chapters = parseChapters(bookText);
      const baseTitle = file.name.replace(/\.txt$/i, '').trim() || '未命名';
      const title = uniqueTitle(baseTitle);
      const now = Date.now();
      const id = newId();
      const meta = {
        id, title, fileName: file.name, size: file.size, encoding: decoded.encoding, bom: decoded.bom,
        addedAt: now, updatedAt: now, lastReadAt: 0, chapterCount: chapters.length, progress: null,
        fileName: title + '.txt',
      };
      await putBook(meta, { id, text: bookText, chapters });
      state.books.push(meta);
      imported += 1;
    } catch (error) {
      skipped.push(file.name + '（' + (error && error.message ? error.message : '读取失败') + '）');
    }
  }
  els.fileInput.value = '';
  renderShelf();
  if (imported > 0) toast('已导入 ' + imported + ' 本书' + (skipped.length ? '，跳过 ' + skipped.length + ' 个文件' : ''));
  else if (skipped.length > 0) toast('导入失败：' + skipped.join('、'), 3600);
}

async function removeBook(meta) {
  const ok = await confirmDialog({
    title: '删除《' + meta.title + '》？',
    text: '书籍内容、校对修改和阅读进度都会从本机删除，无法恢复。', okLabel: '删除', danger: true,
  });
  if (!ok) return;
  await deleteBookRows(meta.id);
  state.books = state.books.filter((b) => b.id !== meta.id);
  if (state.current && state.current.meta.id === meta.id) {
    state.current = null; state.chapter = null;
    els.readerView.hidden = true; els.shelfView.hidden = false;
    storageRemove(LAST_KEY);
  }
  renderShelf();
  toast('已删除');
}

async function restartBook(meta) {
  const ok = await confirmDialog({
    title: '从头阅读《' + meta.title + '》？',
    text: '这本书的阅读进度会重置到第一章，校对内容不受影响。', okLabel: '从头开始',
  });
  if (!ok) return;
  await openBook(meta.id, { restart: true });
}

/* ------------------------------------------------------------------ reading & pagination */
function currentPosition() {
  const chapters = state.current ? state.current.chapters : [];
  const chapter = state.chapter;
  if (!chapter) return { paragraphIndex: 0, paragraphOffset: 0, scrollRatio: 0 };
  const count = Math.max(1, state.pages.count);
  const index = clamp(state.pages.index, 0, count - 1);
  const paragraphs = state.paragraphs;
  if (paragraphs.length === 0) return { paragraphIndex: 0, paragraphOffset: 0, scrollRatio: count > 1 ? index / (count - 1) : 0 };
  const anchors = state.pages.anchors || [];
  let anchor = Number(anchors[index]);
  if (!Number.isFinite(anchor)) anchor = 0;
  anchor = clamp(Math.trunc(anchor), 0, paragraphs.length - 1);
  return { paragraphIndex: anchor, paragraphOffset: 0, scrollRatio: paragraphProgress(anchor, 0, paragraphs.length) };
}

function currentMeta() { return state.current ? state.current.meta : null; }

let saveTimer = null;
function scheduleProgressSave() {
  if (saveTimer) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { saveTimer = null; void flushProgress(); }, 280);
}
async function flushProgress() {
  if (saveTimer) { window.clearTimeout(saveTimer); saveTimer = null; }
  const book = state.current;
  const chapter = state.chapter;
  if (!book || !chapter) return;
  const meta = book.meta;
  const pos = currentPosition();
  const percent = bookPercent(chapter.index, pos.scrollRatio, meta.chapterCount);
  meta.progress = {
    chapterIndex: chapter.index, chapterTitle: chapter.title,
    paragraphIndex: pos.paragraphIndex, paragraphOffset: pos.paragraphOffset, scrollRatio: pos.scrollRatio,
    percent, updatedAt: new Date().toISOString(),
  };
  meta.lastReadAt = Date.now();
  try {
    await putBook({ ...meta });
    storageSet(LAST_KEY, meta.id);
  } catch { /* a failed save must not break reading */ }
}

function layoutForViewport() {
  if (els.readerView.hidden) return 0;
  const available = els.reading.clientWidth;
  if (available <= 0) return 0;
  const max = state.prefs.wide ? 1040 : 680;
  const width = Math.max(240, Math.min(available - 20, max));
  els.pagesWindow.style.setProperty('--page-width', width + 'px');
  return width;
}

function renderChapterDom() {
  const chapter = state.chapter;
  const flow = els.pagesFlow;
  flow.innerHTML = '';
  flow.append(el('h2', { class: 'chapter-title', text: chapter.title }));
  const paragraphs = state.paragraphs;
  if (paragraphs.length === 0) flow.append(el('p', { class: 'empty-chapter', text: '（本章暂无正文）' }));
  else paragraphs.forEach((paragraph, index) => flow.append(el('p', { class: 'para', 'data-para': index, text: paragraph })));
  els.pagesTrack.classList.add('no-anim');
  els.pagesTrack.style.transform = 'translate3d(0,0,0)';
  void els.pagesTrack.offsetWidth;
  measurePages();
}

function applyPageTransform(animate) {
  const track = els.pagesTrack;
  track.classList.toggle('no-anim', !animate);
  track.style.transform = 'translate3d(' + (-state.pages.index * 100) + '%, 0, 0)';
  if (!animate) {
    void track.offsetWidth;
    track.classList.remove('no-anim');
  }
}

function measurePages() {
  const flow = els.pagesFlow;
  const win = els.pagesWindow;
  if (!state.chapter) return;
  const pageWidth = win.clientWidth;
  if (pageWidth <= 0) return;
  const flowRect = flow.getBoundingClientRect();
  const nodes = flow.querySelectorAll('[data-para]');
  const pagesOf = [];
  const anchors = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const rect = nodes[i].getBoundingClientRect();
    let page = Math.round((rect.left - flowRect.left) / pageWidth);
    if (!Number.isFinite(page) || page < 0) page = 0;
    pagesOf.push(page);
    if (anchors[page] === undefined) anchors[page] = i;
  }
  let count = Math.max(1, Math.round(flow.scrollWidth / pageWidth));
  for (const page of pagesOf) if (page + 1 > count) count = page + 1;
  for (let p = 0; p < count; p += 1) {
    if (anchors[p] === undefined) anchors[p] = p > 0 && anchors[p - 1] !== undefined ? anchors[p - 1] : 0;
  }
  const pending = state.pendingTarget;
  state.pendingTarget = null;
  let target = state.pages.index;
  if (pending) {
    if (pending.mode === 'end') target = count - 1;
    else if (pending.mode === 'start') target = 0;
    else if (pending.paragraphIndex != null && state.paragraphs.length > 0) {
      const pi = clamp(Math.trunc(Number(pending.paragraphIndex) || 0), 0, state.paragraphs.length - 1);
      target = pagesOf[pi] !== undefined ? pagesOf[pi] : 0;
    } else if (pending.scrollRatio != null) {
      target = Math.round(clamp(Number(pending.scrollRatio) || 0, 0, 1) * (count - 1));
    }
  } else {
    const oldAnchors = state.pages.anchors || [];
    const anchor = Number(oldAnchors[clamp(state.pages.index, 0, oldAnchors.length - 1)]);
    if (state.paragraphs.length > 0 && Number.isFinite(anchor)) {
      target = pagesOf[clamp(Math.trunc(anchor), 0, state.paragraphs.length - 1)];
      if (target === undefined) target = state.pages.index;
    }
  }
  state.pages = { count, index: clamp(Number(target) || 0, 0, count - 1), anchors, pagesOf };
  applyPageTransform(false);
  updateChrome();
}

function remeasureKeepingPosition() {
  if (!state.current || !state.chapter || els.readerView.hidden) return;
  const pos = currentPosition();
  state.pendingTarget = state.paragraphs.length > 0
    ? { paragraphIndex: pos.paragraphIndex }
    : { scrollRatio: pos.scrollRatio };
  measurePages();
  scheduleProgressSave();
}

function updateChrome() {
  const book = state.current;
  const chapter = state.chapter;
  if (!book || !chapter) return;
  const meta = book.meta;
  const pos = currentPosition();
  const percent = bookPercent(chapter.index, pos.scrollRatio, meta.chapterCount);
  els.hdChapter.textContent = chapter.title;
  els.hdBook.textContent = meta.title + ' · ' + percent.toFixed(1) + '%';
  els.footChapter.textContent = meta.title + ' · 第 ' + (chapter.index + 1) + '/' + meta.chapterCount + ' 章';
  els.footPct.textContent = '本页 ' + (state.pages.index + 1) + '/' + state.pages.count + ' · ' + percent.toFixed(1) + '%';
  els.footBar.style.width = percent.toFixed(2) + '%';
  const atStart = chapter.index === 0 && state.pages.index === 0;
  const atEnd = chapter.index === meta.chapterCount - 1 && state.pages.index === state.pages.count - 1;
  els.hitPrev.disabled = atStart; els.turnPrev.disabled = atStart;
  els.hitNext.disabled = atEnd; els.turnNext.disabled = atEnd;
  if (!els.sheetLayer.hidden && state.sheetDraw) { /* sheets redraw themselves when needed */ }
}

function setPage(index, animate) {
  const next = clamp(Math.trunc(index) || 0, 0, state.pages.count - 1);
  state.pages.index = next;
  applyPageTransform(animate);
  updateChrome();
  scheduleProgressSave();
}

function goToChapter(index, target = { mode: 'start' }) {
  const book = state.current;
  if (!book) return;
  void flushProgress();
  const idx = clamp(Math.trunc(Number(index) || 0), 0, book.chapters.length - 1);
  state.chapter = chapterOf(book.text, book.chapters, idx);
  state.paragraphs = paragraphsFor(state.chapter);
  state.pendingTarget = target;
  state.pages = { count: 1, index: 0, anchors: [0], pagesOf: [] };
  layoutForViewport();
  renderChapterDom();
  scheduleProgressSave();
}

async function flip(delta) {
  if (!state.current || !state.chapter || state.editorOpen || state.flipping) return;
  if (!els.dialogLayer.hidden || !els.sheetLayer.hidden) return;
  const { count, index } = state.pages;
  const next = index + delta;
  if (next < 0) {
    if (state.chapter.index > 0) {
      state.flipping = true;
      try { goToChapter(state.chapter.index - 1, { mode: 'end' }); } finally { state.flipping = false; }
    }
    return;
  }
  if (next >= count) {
    if (state.chapter.index < state.current.meta.chapterCount - 1) {
      state.flipping = true;
      try { goToChapter(state.chapter.index + 1, { mode: 'start' }); } finally { state.flipping = false; }
    }
    return;
  }
  setPage(next, true);
}

async function openBook(id, { restart = false } = {}) {
  const meta = state.books.find((b) => b.id === id);
  if (!meta) return;
  let content;
  try { content = await getContent(id); } catch (error) { toast('读取书籍失败：' + (error && error.message ? error.message : '未知错误')); return; }
  if (!content || typeof content.text !== 'string') { toast('这本书的内容丢失了，请重新导入'); return; }
  const chapters = Array.isArray(content.chapters) && content.chapters.length ? content.chapters : parseChapters(content.text);
  meta.chapterCount = chapters.length;
  state.current = { meta, text: content.text, chapters };
  state.chapter = null;
  state.paragraphs = [];
  state.pages = { count: 1, index: 0, anchors: [0], pagesOf: [] };
  state.pendingTarget = null;
  storageSet(LAST_KEY, id);
  els.shelfView.hidden = true;
  els.readerView.hidden = false;
  layoutForViewport();
  let chapterIndex = 0;
  let target = { mode: 'start' };
  if (!restart && meta.progress && Number.isFinite(Number(meta.progress.chapterIndex))) {
    chapterIndex = clamp(Math.trunc(Number(meta.progress.chapterIndex)), 0, chapters.length - 1);
    target = {
      mode: 'saved',
      paragraphIndex: Math.max(0, Math.trunc(Number(meta.progress.paragraphIndex) || 0)),
      scrollRatio: Number(meta.progress.scrollRatio) || 0,
    };
  }
  goToChapter(chapterIndex, target);
  if (restart) { await flushProgress(); }
  if (!state.prefs.hintShown) {
    state.prefs.hintShown = true; savePrefs();
    window.setTimeout(() => toast('左右滑动，或轻点屏幕两侧翻页', 3200), 380);
  }
}

async function showShelf() {
  await flushProgress();
  state.current = null;
  state.chapter = null;
  state.paragraphs = [];
  els.readerView.hidden = true;
  els.shelfView.hidden = false;
  renderShelf();
}

/* ------------------------------------------------------------------ sheets */
function openSheet(draw, type = 'generic') {
  state.sheetDraw = draw;
  state.sheetType = type;
  els.sheetLayer.hidden = false;
  drawSheet();
}
function drawSheet() {
  if (!state.sheetDraw) return;
  els.sheet.innerHTML = '';
  state.sheetDraw();
}
function closeSheet() {
  state.sheetDraw = null;
  state.sheetType = null;
  els.sheetLayer.hidden = true;
  els.sheet.innerHTML = '';
}
function sheetHeader(title, subtitle, extra) {
  return [
    el('div', { class: 'sheet-grabber' }),
    el('div', { class: 'sheet-head' },
      el('div', {},
        el('h2', { class: 'sheet-title', id: 'sheet-title', text: title }),
        subtitle ? el('p', { class: 'sheet-sub', text: subtitle }) : null,
      ),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': '关闭', html: ICONS.x, onclick: closeSheet }),
    ),
    extra || null,
  ].filter(Boolean);
}

function showChapterPicker() {
  if (!state.current || !state.chapter) return;
  const chapters = state.current.chapters;
  let page = Math.floor(state.chapter.index / 10);
  const totalPages = Math.max(1, Math.ceil(chapters.length / 10));
  const draw = () => {
    const start = page * 10;
    const end = Math.min(chapters.length, start + 10);
    els.sheet.append(...sheetHeader('目录', '《' + state.current.meta.title + '》共 ' + chapters.length + ' 章 · 每页 10 章'));
    els.sheet.append(el('div', { class: 'picker-head' },
      el('button', { class: 'picker-page-btn', type: 'button', 'aria-label': '上一组章节', disabled: page <= 0, html: ICONS.left, onclick: () => { page = Math.max(0, page - 1); drawSheet(); } }),
      el('span', { class: 'picker-range', text: (start + 1) + '–' + end + ' / ' + chapters.length }),
      el('button', { class: 'picker-page-btn', type: 'button', 'aria-label': '下一组章节', disabled: page >= totalPages - 1, html: ICONS.right, onclick: () => { page = Math.min(totalPages - 1, page + 1); drawSheet(); } }),
    ));
    const list = el('div', { class: 'picker-list' });
    for (let i = start; i < end; i += 1) {
      const current = i === state.chapter.index;
      list.append(el('button', { class: 'picker-item' + (current ? ' picker-item-current' : ''), type: 'button', onclick: () => { closeSheet(); if (i !== state.chapter.index) goToChapter(i, { mode: 'start' }); } },
        el('span', { class: 'picker-item-label', text: chapters[i].title }),
        el('span', { class: 'picker-item-side' }, el('span', { text: String(i + 1) }), current ? el('span', { html: ICONS.check }) : null),
      ));
    }
    els.sheet.append(list);
  };
  openSheet(draw);
}

function showSettingsSheet() {
  if (!state.current || !state.chapter) return;
  const draw = () => {
    const prefs = state.prefs;
    els.sheet.append(...sheetHeader('阅读设置', '修改后立即生效并记住'));
    // font size
    els.sheet.append(el('div', { class: 'sheet-block' },
      el('div', { class: 'row' },
        el('div', {}, el('div', { class: 'row-label', text: '字号' }), el('p', { class: 'row-hint', text: '侧栏模式字号，14–30 px' })),
        el('div', { class: 'stepper' },
          el('button', { type: 'button', 'aria-label': '减小字号', disabled: prefs.fontSize <= 14, onclick: () => { prefs.fontSize = Math.max(14, prefs.fontSize - 1); savePrefs(); applyPrefs(); remeasureKeepingPosition(); drawSheet(); } }, '−'),
          el('output', { text: String(prefs.fontSize) }),
          el('button', { type: 'button', 'aria-label': '增大字号', disabled: prefs.fontSize >= 30, onclick: () => { prefs.fontSize = Math.min(30, prefs.fontSize + 1); savePrefs(); applyPrefs(); remeasureKeepingPosition(); drawSheet(); } }, '+'),
        ),
      ),
    ));
    // line height
    els.sheet.append(el('div', { class: 'sheet-block' },
      el('div', { class: 'row' },
        el('span', { class: 'row-label', text: '行距' }),
        el('div', { class: 'segmented', role: 'group', 'aria-label': '行距' },
          ...LINE_HEIGHTS.map((value) => el('button', { type: 'button', 'aria-pressed': Math.abs(prefs.lineHeight - value) < 0.001, text: value === 2.05 ? '宽松' : value === 1.6 ? '紧凑' : value === 1.8 ? '适中' : '标准', onclick: () => { prefs.lineHeight = value; savePrefs(); applyPrefs(); remeasureKeepingPosition(); drawSheet(); } })),
        ),
      ),
    ));
    // font family
    els.sheet.append(el('div', { class: 'sheet-block' },
      el('div', { class: 'row' },
        el('span', { class: 'row-label', text: '字体' }),
        el('div', { class: 'segmented', role: 'group', 'aria-label': '字体' },
          el('button', { type: 'button', 'aria-pressed': prefs.font === 'serif', text: '宋体', onclick: () => { prefs.font = 'serif'; savePrefs(); applyPrefs(); remeasureKeepingPosition(); drawSheet(); } }),
          el('button', { type: 'button', 'aria-pressed': prefs.font === 'sans', text: '系统', onclick: () => { prefs.font = 'sans'; savePrefs(); applyPrefs(); remeasureKeepingPosition(); drawSheet(); } }),
        ),
      ),
    ));
    // theme
    els.sheet.append(el('div', { class: 'sheet-block' },
      el('div', { class: 'row', style: 'margin-bottom:8px' }, el('span', { class: 'row-label', text: '主题' })),
      el('div', { class: 'theme-row' },
        el('button', { class: 'theme-chip', type: 'button', 'aria-pressed': prefs.theme === 'paper', onclick: () => { prefs.theme = 'paper'; savePrefs(); applyPrefs(); drawSheet(); } }, el('span', { class: 'swatch swatch-paper' }), '纸色'),
        el('button', { class: 'theme-chip', type: 'button', 'aria-pressed': prefs.theme === 'white', onclick: () => { prefs.theme = 'white'; savePrefs(); applyPrefs(); drawSheet(); } }, el('span', { class: 'swatch swatch-white' }), '白色'),
        el('button', { class: 'theme-chip', type: 'button', 'aria-pressed': prefs.theme === 'night', onclick: () => { prefs.theme = 'night'; savePrefs(); applyPrefs(); drawSheet(); } }, el('span', { class: 'swatch swatch-night' }), '夜间'),
      ),
    ));
    // wide mode
    els.sheet.append(el('div', { class: 'sheet-block' },
      el('div', { class: 'row' },
        el('div', {}, el('div', { class: 'row-label', text: '宽屏排版' }), el('p', { class: 'row-hint', text: '在 iPad 或横屏时把最大正文宽度放宽到 1040 px' })),
        el('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': prefs.wide ? 'true' : 'false', 'aria-label': '宽屏排版', onclick: () => { prefs.wide = !prefs.wide; savePrefs(); applyPrefs(); remeasureKeepingPosition(); drawSheet(); } }),
      ),
    ));
    // actions
    els.sheet.append(el('div', { class: 'sheet-block sheet-actions' },
      el('button', { class: 'btn btn-soft', type: 'button', onclick: () => { closeSheet(); openProofread(); } }, '校对当前页'),
      el('button', { class: 'btn btn-outline', type: 'button', onclick: () => { closeSheet(); void showSyncSheet(); } }, '同步（Gitee 仓库）'),
      el('button', { class: 'btn btn-outline', type: 'button', onclick: () => { void exportBook(); } }, '导出本书 TXT'),
      el('button', { class: 'btn btn-outline', type: 'button', onclick: () => { closeSheet(); void showShelf(); } }, '返回书架'),
      el('p', { class: 'sheet-note', text: 'Xsl Reader 移动版 · 按 DSH 插件的右侧栏模式适配 · 数据仅保存在本机' }),
    ));
  };
  openSheet(draw);
}

/* ------------------------------------------------------------------ proofreading */
let editorState = null;
function openProofread() {
  if (!state.current || !state.chapter) return;
  const chapter = state.chapter;
  const raw = normalizeEol(chapter.text);
  const paragraphs = state.paragraphs;
  let startPara = 0;
  let endPara = Math.max(0, paragraphs.length - 1);
  let span;
  if (paragraphs.length === 0) {
    span = { start: 0, end: raw.length };
  } else {
    startPara = clamp(Number(state.pages.anchors[state.pages.index]) || 0, 0, paragraphs.length - 1);
    const nextAnchor = state.pages.anchors[state.pages.index + 1];
    endPara = Number.isFinite(Number(nextAnchor)) && Number(nextAnchor) > startPara ? Number(nextAnchor) - 1 : paragraphs.length - 1;
    span = paragraphSpanInText(chapter.text, chapter.title, startPara, endPara);
  }
  editorState = {
    chapterIndex: chapter.index, chapterTitle: chapter.title,
    start: span.start, end: span.end, original: raw.slice(span.start, span.end),
    returnPosition: currentPosition(), anchorParagraph: startPara,
  };
  els.editorText.value = editorState.original;
  els.editorSub.textContent = paragraphs.length
    ? '当前页第 ' + (startPara + 1) + '–' + (endPara + 1) + ' 段 · 保存后重新分章，并尽量回到当前进度'
    : '当前页正文 · 保存后重新分章';
  els.editorLayer.hidden = false;
  state.editorOpen = true;
  window.setTimeout(() => { try { els.editorText.focus({ preventScroll: true }); } catch { els.editorText.focus(); } }, 80);
}
function closeEditor() {
  els.editorLayer.hidden = true;
  state.editorOpen = false;
  editorState = null;
}
async function cancelEditor() {
  if (!editorState) { closeEditor(); return; }
  if (els.editorText.value !== editorState.original) {
    const ok = await confirmDialog({ title: '放弃本次修改？', text: '当前页的校对内容还没有保存。', okLabel: '放弃修改', danger: true });
    if (!ok) return;
  }
  closeEditor();
}
async function saveProofread() {
  if (!editorState || !state.current || !state.chapter) { closeEditor(); return; }
  const draft = els.editorText.value;
  if (draft === editorState.original) { closeEditor(); toast('没有修改'); return; }
  const book = state.current;
  const chapter = state.chapter;
  const raw = normalizeEol(chapter.text);
  const editedChapter = raw.slice(0, editorState.start) + draft + raw.slice(editorState.end);
  const replaced = replaceChapterText(book.text, book.chapters, chapter.index, editedChapter);
  const newText = replaced.text;
  const newChapters = replaced.chapters;
  if (newChapters.length === 0) { toast('保存失败：无法解析章节'); return; }
  const wantedTitle = chapter.title;
  let newIndex = Math.min(chapter.index, newChapters.length - 1);
  const match = newChapters.findIndex((entry) => entry.title === wantedTitle);
  if (match >= 0) newIndex = match;
  book.text = newText;
  book.chapters = newChapters;
  book.meta.chapterCount = newChapters.length;
  book.meta.updatedAt = Date.now();
  try {
    await putBook({ ...book.meta }, { id: book.meta.id, text: newText, chapters: newChapters });
  } catch (error) {
    toast('保存失败：' + (error && error.message ? error.message : '存储不可用'));
    return;
  }
  const anchor = Math.max(0, Math.trunc(Number(editorState.anchorParagraph) || 0));
  closeEditor();
  goToChapter(newIndex, { mode: 'saved', paragraphIndex: anchor });
  try { await flushProgress(); } catch { /* progress is saved on the next change */ }
  toast('已保存校对');
}

async function exportBook() {
  const book = state.current;
  if (!book) return;
  const filename = (book.meta.title || 'book') + '.txt';
  const handler = nativeMessageHandler('nativeExport');
  if (handler) {
    try {
      await handler.postMessage({ filename, text: book.text });
      toast('已打开系统分享面板，可“存储到文件”');
    } catch (error) {
      toast('导出失败：' + (error && error.message ? error.message : error), 3600);
    }
    return;
  }
  try {
    const blob = new Blob([book.text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('已导出 UTF-8 编码的 TXT');
  } catch { toast('导出失败：当前环境不支持下载'); }
}

/* ------------------------------------------------------------------ Gitee sync */
function bookFileName(meta) { return meta && meta.fileName ? meta.fileName : ((meta && meta.title ? meta.title : '未命名') + '.txt'); }

const syncLibrary = {
  async listBooks() {
    return state.books.map((meta) => ({
      id: meta.id, fileName: bookFileName(meta), title: meta.title, encoding: meta.encoding, bom: meta.bom,
      size: meta.size, addedAt: meta.addedAt, updatedAt: meta.updatedAt, progress: meta.progress || null,
    }));
  },
  async readBookText(id) {
    const content = await getContent(id);
    return content && typeof content.text === 'string' ? content.text : '';
  },
  async upsertBook({ fileName, text, encoding, bom, size }) {
    const normalized = normalizeEol(text);
    const chapters = parseChapters(normalized);
    const bytes = new TextEncoder().encode(normalized).length;
    let meta = state.books.find((book) => bookFileName(book) === fileName);
    if (meta) {
      meta.fileName = fileName;
      meta.size = size || bytes;
      meta.encoding = encoding || meta.encoding || 'utf-8';
      meta.bom = Boolean(bom);
      meta.chapterCount = chapters.length;
      meta.updatedAt = Date.now();
      await putBook({ ...meta }, { id: meta.id, text: normalized, chapters });
      if (state.current && state.current.meta.id === meta.id) {
        state.current.text = normalized;
        state.current.chapters = chapters;
        state.current.meta = meta;
      }
      return meta.id;
    }
    const id = newId();
    const now = Date.now();
    meta = {
      id, title: fileName.replace(/\.txt$/i, ''), fileName, size: size || bytes,
      encoding: encoding || 'utf-8', bom: Boolean(bom), addedAt: now, updatedAt: now, lastReadAt: 0,
      chapterCount: chapters.length, progress: null,
    };
    await putBook(meta, { id, text: normalized, chapters });
    state.books.push(meta);
    return id;
  },
  async deleteBook(id) {
    await deleteBookRows(id);
    state.books = state.books.filter((book) => book.id !== id);
    if (state.current && state.current.meta.id === id) {
      state.current = null; state.chapter = null; state.paragraphs = [];
      els.readerView.hidden = true; els.shelfView.hidden = false;
    }
    if (storageGet(LAST_KEY) === id) storageRemove(LAST_KEY);
  },
  async getProgressMap() {
    const map = {};
    for (const meta of state.books) if (meta.progress) map[bookFileName(meta)] = normalizeProgressEntry(meta.progress);
    return map;
  },
  async applyMergedProgress(merged) {
    for (const meta of state.books) {
      const entry = merged[bookFileName(meta)];
      if (!entry) continue;
      const normalized = normalizeProgressEntry(entry);
      const localTime = meta.progress ? Date.parse(meta.progress.updatedAt || '') || 0 : 0;
      const remoteTime = Date.parse(normalized.updatedAt || '') || 0;
      if (!meta.progress || remoteTime > localTime) meta.progress = { ...normalized };
    }
  },
  async buildProgressFile(deviceId) {
    const books = {};
    for (const meta of state.books) if (meta.progress) books[bookFileName(meta)] = normalizeProgressEntry(meta.progress);
    const lastId = state.current ? state.current.meta.id : storageGet(LAST_KEY);
    let lastMeta = state.books.find((book) => book.id === lastId);
    if (!lastMeta) lastMeta = sortedBooks().find((book) => book.lastReadAt) || null;
    return {
      version: 1,
      deviceId,
      currentBook: lastMeta ? bookFileName(lastMeta) : null,
      currentBookUpdatedAt: lastMeta && lastMeta.progress ? lastMeta.progress.updatedAt : '',
      books,
    };
  },
};

function formatSyncSummary(kind, result) {
  if (kind === 'pull') {
    return '下载完成：新增 ' + result.added + ' 本，更新 ' + result.updated + ' 本，删除 ' + result.deleted + ' 本，合并 ' + result.progressBooks + ' 条阅读进度。';
  }
  return '上传完成：新增 ' + result.uploaded + ' 本，更新 ' + result.changed + ' 本，删除 ' + result.deleted + ' 本'
    + (result.progressUploaded ? '，阅读进度已上传。' : '，阅读进度无变化。');
}
function syncErrorText(error) {
  if (error && typeof error.message === 'string' && error.message) return error.message;
  return '同步失败：' + String(error);
}
function formatSyncTime(ms) {
  if (!ms) return '尚未同步';
  try {
    return new Date(ms).toLocaleString('zh-CN', { hour12: false });
  } catch { return String(ms); }
}

async function commitSyncSettings() {
  const draft = state.syncDraft || { repoUrl: state.sync.config.repoUrl, branch: state.sync.config.branch, token: '' };
  const parsed = parseGiteeRepo(draft.repoUrl);
  const branch = String(draft.branch || '').trim() || 'main';
  state.sync.config.repoUrl = 'https://gitee.com/' + parsed.owner + '/' + parsed.repo + '.git';
  state.sync.config.branch = branch;
  if (draft.token && draft.token.trim()) {
    const saved = await secretSet(SYNC_SECRET_KEY, draft.token.trim());
    if (!saved) throw new Error('无法保存访问令牌');
    draft.token = '';
    state.tokenPresent = true;
  }
  saveSyncState();
  return parsed;
}

async function runSync(kind) {
  if (state.syncBusy) return;
  let parsed;
  try {
    parsed = await commitSyncSettings();
  } catch (error) {
    state.sync.lastSummary = syncErrorText(error);
    toast(state.sync.lastSummary, 3600);
    if (state.sheetType === 'sync') drawSheet();
    return;
  }
  const token = await secretGet(SYNC_SECRET_KEY);
  if (kind === 'push' && !token) {
    state.sync.lastSummary = '上传需要 Gitee 私人令牌（勾选 projects 读写权限），请先填写并保存。';
    toast(state.sync.lastSummary, 3600);
    if (state.sheetType === 'sync') drawSheet();
    return;
  }
  state.syncBusy = true;
  state.sync.lastSummary = kind === 'push' ? '正在上传更新…' : '正在下载更新…';
  if (state.sheetType === 'sync') drawSheet();
  const openId = state.current ? state.current.meta.id : null;
  let failed = false;
  try {
    const client = new GiteeClient({
      owner: parsed.owner, repo: parsed.repo, branch: state.sync.config.branch || 'main', token,
      apiBase: state.sync.config.apiBase || SYNC_API_BASE, request: nativeRequest,
    });
    if (kind === 'push') await flushProgress();
    const controller = new SyncController({
      client, library: syncLibrary, state: state.sync.remote, deviceId: getDeviceId(), saveState: saveSyncState,
    });
    const result = kind === 'pull' ? await controller.pull() : await controller.push();
    state.sync.config.lastSyncAt = Date.now();
    state.sync.lastSummary = formatSyncSummary(kind, result);
    saveSyncState();
  } catch (error) {
    failed = true;
    state.sync.lastSummary = syncErrorText(error);
  } finally {
    state.syncBusy = false;
  }
  renderShelf();
  if (openId && state.books.some((book) => book.id === openId)) {
    await openBook(openId);
  } else if (openId) {
    state.current = null; state.chapter = null; state.paragraphs = [];
    els.readerView.hidden = true; els.shelfView.hidden = false;
  }
  toast(state.sync.lastSummary, failed ? 5200 : 3600);
  if (state.sheetType === 'sync') drawSheet();
}

async function saveSyncSettingsOnly() {
  if (state.syncBusy) return;
  try {
    await commitSyncSettings();
    state.sync.lastSummary = '同步设置已保存。首次使用请先点「下载更新」。';
    toast('同步设置已保存');
  } catch (error) {
    state.sync.lastSummary = syncErrorText(error);
    toast(state.sync.lastSummary, 3600);
  }
  if (state.sheetType === 'sync') drawSheet();
}

async function showSyncSheet() {
  if (state.syncBusy) { toast('正在同步，请稍候…'); return; }
  const token = await secretGet(SYNC_SECRET_KEY);
  state.tokenPresent = Boolean(token);
  state.syncDraft = {
    repoUrl: state.sync.config.repoUrl || DEFAULT_SYNC_CONFIG.repoUrl,
    branch: state.sync.config.branch || 'main',
    token: '',
  };
  const draw = () => {
    const busy = state.syncBusy;
    els.sheet.append(...sheetHeader('同步 · Gitee 仓库', '手动上传 / 下载：书库 TXT（含校对）+ 每台设备阅读进度'));
    els.sheet.append(el('div', { class: 'sync-status' },
      el('strong', { text: state.sync.config.lastSyncAt ? '上次同步：' + formatSyncTime(state.sync.config.lastSyncAt) : '尚未同步' }),
      el('br'),
      el('span', { text: state.sync.lastSummary || '首次使用请先填写仓库与令牌，然后点「下载更新」建立同步基线。' }),
      el('br'),
      el('span', { text: '本机设备 ID：' + getDeviceId() }),
    ));
    const repoInput = el('input', {
      class: 'text-input', type: 'url', value: state.syncDraft.repoUrl, placeholder: 'https://gitee.com/用户名/仓库名.git',
      autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', inputmode: 'url', 'aria-label': 'Gitee 仓库地址',
    });
    repoInput.addEventListener('input', () => { state.syncDraft.repoUrl = repoInput.value; });
    const branchInput = el('input', {
      class: 'text-input', type: 'text', value: state.syncDraft.branch, placeholder: 'main',
      autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': '分支名称',
    });
    branchInput.addEventListener('input', () => { state.syncDraft.branch = branchInput.value; });
    const tokenInput = el('input', {
      class: 'text-input', type: 'password', value: state.syncDraft.token,
      placeholder: state.tokenPresent ? '已保存在本机；留空表示不修改' : 'Gitee 私人令牌（projects 读写权限）',
      autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Gitee 私人令牌',
    });
    tokenInput.addEventListener('input', () => { state.syncDraft.token = tokenInput.value; });
    const storeNote = nativeMessageHandler('keychain') ? ' Keychain' : '本地存储';
    els.sheet.append(
      el('div', { class: 'field' }, el('label', { text: '仓库地址' }), repoInput),
      el('div', { class: 'field' }, el('label', { text: '分支名称' }), branchInput),
      el('div', { class: 'field' }, el('label', { text: '访问令牌' }), tokenInput,
        el('p', { class: 'row-hint', text: state.tokenPresent ? '令牌已保存在本机' + storeNote + '；留空则保持不变。' : '令牌只保存在本机' + storeNote + '，不会发给别处。' }),
      ),
    );
    els.sheet.append(el('div', { class: 'sync-buttons' },
      el('button', { class: 'btn btn-soft', type: 'button', disabled: busy, onclick: () => { void saveSyncSettingsOnly(); } }, '保存设置'),
      el('button', { class: 'btn btn-outline', type: 'button', disabled: busy, onclick: () => { void runSync('pull'); } }, busy ? '同步中…' : '下载更新'),
      el('button', { class: 'btn btn-primary', type: 'button', disabled: busy, onclick: () => { void runSync('push'); } }, '上传更新'),
    ));
    els.sheet.append(el('p', { class: 'sync-note', text: '同步仓库沿用 DSH 插件的 Gitee 仓库格式（根目录 TXT + .novel-reader/progress/<设备ID>.json），手机与电脑可以互相续读。首次使用或更换设备请先「下载更新」；上传前若远端有更新会提示先下载；同一本书两边都改过时停止并提示，不会强行覆盖。' }));
  };
  openSheet(draw, 'sync');
}

/* ------------------------------------------------------------------ events */
function bindEvents() {
  els.importBtn.addEventListener('click', () => els.fileInput.click());
  els.emptyImportBtn.addEventListener('click', () => els.fileInput.click());
  els.fileInput.addEventListener('change', () => void importFiles(els.fileInput.files));
  els.searchInput.addEventListener('input', () => { state.query = els.searchInput.value; renderShelf(); });
  els.btnBack.addEventListener('click', () => { closeSheet(); void showShelf(); });
  els.btnToc.addEventListener('click', () => showChapterPicker());
  els.btnSettings.addEventListener('click', () => showSettingsSheet());
  els.btnSyncShelf.addEventListener('click', () => { void showSyncSheet(); });
  els.hitPrev.addEventListener('click', () => { void flip(-1); });
  els.hitNext.addEventListener('click', () => { void flip(1); });
  els.turnPrev.addEventListener('click', () => { void flip(-1); });
  els.turnNext.addEventListener('click', () => { void flip(1); });

  els.sheetMask.addEventListener('click', closeSheet);
  els.editorCancel.addEventListener('click', () => void cancelEditor());
  els.editorSave.addEventListener('click', () => void saveProofread());

  // Swipe / tap gestures. Pointer events cover touch, pen and mouse drags.
  let pointerStart = null;
  let suppressClick = false;
  els.reading.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
    suppressClick = false;
  });
  els.reading.addEventListener('pointerup', (event) => {
    if (!pointerStart || event.pointerId !== pointerStart.id) return;
    const dx = event.clientX - pointerStart.x;
    const dy = event.clientY - pointerStart.y;
    pointerStart = null;
    if (Math.abs(dx) > 32 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      suppressClick = true;
      void flip(dx < 0 ? 1 : -1);
    }
  });
  els.reading.addEventListener('pointercancel', () => { pointerStart = null; });
  els.reading.addEventListener('click', (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  els.reading.addEventListener('contextmenu', (event) => event.preventDefault());

  document.addEventListener('keydown', (event) => {
    const target = event.target;
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');
    if (event.key === 'Escape') {
      if (!els.editorLayer.hidden) { void cancelEditor(); return; }
      if (!els.dialogLayer.hidden) { els.dialogCancel.click(); return; }
      if (!els.sheetLayer.hidden) { closeSheet(); return; }
    }
    if (typing || state.editorOpen) return;
    if (!els.dialogLayer.hidden || !els.sheetLayer.hidden) return;
    if (els.readerView.hidden) return;
    if (event.key === 'ArrowLeft' || event.key === 'PageUp') { event.preventDefault(); void flip(-1); }
    else if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') { event.preventDefault(); void flip(1); }
  });

  document.addEventListener('visibilitychange', () => { if (document.hidden) void flushProgress(); });
  window.addEventListener('pagehide', () => { void flushProgress(); });

  // Drag and drop TXT on the bookshelf (desktop convenience).
  const shelf = els.shelfView;
  shelf.addEventListener('dragover', (event) => { if (event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault(); });
  shelf.addEventListener('drop', (event) => {
    if (!event.dataTransfer) return;
    event.preventDefault();
    void importFiles(event.dataTransfer.files);
  });

  // Reflow when the viewport, safe area or orientation changes.
  if (typeof ResizeObserver !== 'undefined') {
    let frame = null;
    const observer = new ResizeObserver(() => {
      if (els.readerView.hidden || !state.current) return;
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = null;
        layoutForViewport();
        remeasureKeepingPosition();
      });
    });
    observer.observe(els.reading);
  } else {
    window.addEventListener('resize', () => { layoutForViewport(); remeasureKeepingPosition(); });
  }
  window.addEventListener('orientationchange', () => {
    window.setTimeout(() => { layoutForViewport(); remeasureKeepingPosition(); }, 180);
  });
}

/* ------------------------------------------------------------------ boot */
async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!secure) return;
  try { await navigator.serviceWorker.register('./sw.js'); } catch { /* offline cache is best effort */ }
}

async function boot() {
  applyPrefs();
  bindEvents();
  try {
    db = await openDb();
    state.books = await getAllMeta();
  } catch (error) {
    els.bookList.innerHTML = '';
    els.shelfEmpty.hidden = false;
    els.shelfEmpty.querySelector('h2').textContent = '无法打开本地存储';
    els.shelfEmpty.querySelector('p').textContent = '请确认没有使用无痕模式，然后刷新重试。' + (error && error.message ? '（' + error.message + '）' : '');
    return;
  }
  renderShelf();
  void registerServiceWorker();
  const lastId = storageGet(LAST_KEY);
  if (lastId && state.books.some((b) => b.id === lastId)) {
    const meta = state.books.find((b) => b.id === lastId);
    if (meta && meta.progress) void openBook(lastId);
  }
}

void boot();