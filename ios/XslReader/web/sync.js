/** Xsl Reader mobile — Gitee repository sync, compatible with the DSH plugin's library layout. */
import { decodeText, normalizeEol } from './core.js';

export const SYNC_API_BASE = 'https://gitee.com/api/v5';
export const PROGRESS_DIR = '.novel-reader/progress';

export class SyncError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
    Object.assign(this, extra);
  }
}
export class SyncConflictError extends SyncError {
  constructor(message, files = []) { super('conflict', message, { files }); }
}
export class SyncAheadError extends SyncError {
  constructor(message) { super('ahead', message); }
}
export class GiteeError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'GiteeError';
    this.status = status;
  }
}

/* ------------------------------------------------------------------ helpers */

/**
 * Deterministic 106-bit content hash for dirty detection (not cryptographic).
 * Pure JS on purpose: identical results in WKWebView, Chrome and Node.
 */
export function hashText(text) {
  const value = String(text == null ? '' : text);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const a = (h2 >>> 0).toString(16).padStart(8, '0');
  const b = (h1 >>> 0).toString(16).padStart(8, '0');
  return 'h1:' + a + b + ':' + value.length.toString(36);
}

export function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(view.buffer, view.byteOffset, view.byteLength).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode.apply(null, view.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64) {
  const clean = String(base64 || '').replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function base64EncodeUtf8(text) {
  return bytesToBase64(new TextEncoder().encode(String(text == null ? '' : text)));
}

export function base64DecodeUtf8(base64) {
  return new TextDecoder('utf-8').decode(base64ToBytes(base64));
}

export function timeValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

/** Normalise one progress entry to the plugin's file shape. */
export function normalizeProgressEntry(entry) {
  const source = entry && typeof entry === 'object' ? entry : {};
  let updatedAt = source.updatedAt;
  if (typeof updatedAt === 'number' && Number.isFinite(updatedAt)) updatedAt = new Date(updatedAt).toISOString();
  if (typeof updatedAt !== 'string' || !updatedAt) updatedAt = new Date(0).toISOString();
  return {
    chapterIndex: Math.max(0, Math.trunc(Number(source.chapterIndex) || 0)),
    chapterTitle: typeof source.chapterTitle === 'string' ? source.chapterTitle : '',
    paragraphIndex: Math.max(0, Math.trunc(Number(source.paragraphIndex) || 0)),
    paragraphOffset: Math.min(1, Math.max(0, Number(source.paragraphOffset) || 0)),
    scrollRatio: Math.min(1, Math.max(0, Number(source.scrollRatio) || 0)),
    percent: Math.min(100, Math.max(0, Number(source.percent) || 0)),
    updatedAt,
  };
}

/**
 * Merge progress from every remote device file plus this device's local map.
 * Newest updatedAt wins per book, like the plugin's #mergedProgress.
 * @param {object[]} remoteFiles parsed progress JSON files
 * @param {Record<string, object>} [localMap] fileName -> progress entry
 */
export function mergeProgress(remoteFiles, localMap) {
  const books = {};
  let currentBook = null;
  let currentBookUpdatedAt = '';
  const consider = (fileName, entry) => {
    if (!fileName || !entry || typeof entry !== 'object') return;
    const normalized = normalizeProgressEntry(entry);
    const existing = books[fileName];
    if (!existing || timeValue(normalized.updatedAt) > timeValue(existing.updatedAt)) books[fileName] = normalized;
  };
  for (const file of remoteFiles || []) {
    if (!file || typeof file !== 'object') continue;
    if (typeof file.currentBook === 'string' && file.currentBook) {
      if (timeValue(file.currentBookUpdatedAt) > timeValue(currentBookUpdatedAt)) {
        currentBook = file.currentBook;
        currentBookUpdatedAt = typeof file.currentBookUpdatedAt === 'string' ? file.currentBookUpdatedAt : '';
      }
    }
    const entries = file.books && typeof file.books === 'object' && !Array.isArray(file.books) ? file.books : {};
    for (const [fileName, entry] of Object.entries(entries)) consider(fileName, entry);
  }
  if (localMap && typeof localMap === 'object') {
    for (const [fileName, entry] of Object.entries(localMap)) consider(fileName, entry);
  }
  return { books, currentBook, currentBookUpdatedAt };
}

/** Accept https://gitee.com/owner/repo(.git), owner/repo, or a raw owner and repo pair. */
export function parseGiteeRepo(input) {
  const value = String(input == null ? '' : input).trim();
  if (!value) throw new SyncError('config', '请填写 Gitee 仓库地址，例如 https://gitee.com/用户名/仓库名.git');
  const urlMatch = value.match(/^(?:https?:\/\/)?(?:www\.)?gitee\.com\/([^\/\s#?]+)\/([^\/\s#?]+?)(?:\.git)?\/?$/i);
  if (urlMatch) {
    const repo = urlMatch[2].replace(/\.git$/i, '');
    if (urlMatch[1] && repo) return { owner: urlMatch[1], repo };
  }
  const parts = value.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (parts.length === 2) {
    const repo = parts[1].replace(/\.git$/i, '');
    if (parts[0] && repo) return { owner: parts[0], repo };
  }
  throw new SyncError('config', '仓库地址格式应为 https://gitee.com/用户名/仓库名.git');
}

/* ------------------------------------------------------------------ Gitee API */

export class GiteeClient {
  /**
   * @param {{owner: string, repo: string, branch?: string, token?: string, apiBase?: string,
   *          request: (req: {method: string, url: string, headers?: object, body?: string|null}) => Promise<{status: number, body: string}>}} options
   */
  constructor({ owner, repo, branch = 'main', token = '', apiBase = SYNC_API_BASE, request }) {
    if (!owner || !repo) throw new SyncError('config', '缺少 Gitee 仓库信息');
    if (typeof request !== 'function') throw new SyncError('config', '缺少网络请求实现');
    this.owner = owner;
    this.repo = repo;
    this.branch = branch || 'main';
    this.token = token || '';
    this.apiBase = String(apiBase || SYNC_API_BASE).replace(/\/+$/, '');
    this.request = request;
  }

  async call(path, { method = 'GET', query = {}, body } = {}) {
    const params = new URLSearchParams();
    if (this.token) params.set('access_token', this.token);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    }
    const url = this.apiBase + '/repos/' + encodeURIComponent(this.owner) + '/' + encodeURIComponent(this.repo) + '/' + path
      + (params.toString() ? '?' + params.toString() : '');
    const headers = {};
    let bodyText;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      bodyText = JSON.stringify(body);
    }
    let res;
    try {
      res = await this.request({ method, url, headers, body: bodyText });
    } catch (error) {
      throw new SyncError('network', '网络请求失败：' + (error && error.message ? error.message : error));
    }
    if (!res || typeof res.status !== 'number') throw new SyncError('network', '网络请求没有返回有效响应');
    const text = typeof res.body === 'string' ? res.body : '';
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.status >= 200 && res.status < 300) return data == null ? {} : data;
    const apiMessage = data && typeof data === 'object' ? (data.message || data.error || '') : '';
    let message = apiMessage || ('Gitee 接口返回 HTTP ' + res.status);
    if (res.status === 401) message = 'Gitee 令牌无效或已过期，请重新填写私人令牌';
    else if (res.status === 403) message = 'Gitee 拒绝访问：请检查私人令牌权限（需要 projects 读写）或仓库是否私有';
    else if (res.status === 404) message = '找不到仓库或分支（' + this.owner + '/' + this.repo + ' @ ' + this.branch + '），请检查地址、分支和令牌权限';
    else if (res.status === 429) message = 'Gitee 接口限流，请稍后再试';
    throw new GiteeError(message, res.status);
  }

  contentPath(filePath) {
    return 'contents/' + String(filePath).split('/').filter(Boolean).map(encodeURIComponent).join('/');
  }

  async getBranchSha() {
    const data = await this.call('branches/' + encodeURIComponent(this.branch));
    const sha = data && data.commit && data.commit.sha;
    if (!sha) throw new SyncError('remote', '远端分支 ' + this.branch + ' 不存在或还没有提交');
    return sha;
  }

  async list(dir = '') {
    const path = dir ? this.contentPath(dir) : 'contents/';
    const data = await this.call(path, { query: { ref: this.branch } });
    if (Array.isArray(data)) return data;
    if (data && data.type) return [data];
    return [];
  }

  async getFile(filePath) {
    const data = await this.call(this.contentPath(filePath), { query: { ref: this.branch } });
    if (!data || Array.isArray(data) || typeof data.content !== 'string') {
      throw new SyncError('remote', '远端路径不是文件：' + filePath);
    }
    return { bytes: base64ToBytes(data.content), sha: data.sha || '', size: typeof data.size === 'number' ? data.size : 0 };
  }

  async statFile(filePath) {
    const data = await this.call(this.contentPath(filePath), { query: { ref: this.branch } });
    if (!data || Array.isArray(data)) throw new SyncError('remote', '远端路径不是文件：' + filePath);
    return { sha: data.sha || '', size: typeof data.size === 'number' ? data.size : 0 };
  }

  async putFile(filePath, text, { sha, message } = {}) {
    const body = { content: base64EncodeUtf8(text), message: message || '同步', branch: this.branch };
    if (sha) {
      body.sha = sha;
      return this.call(this.contentPath(filePath), { method: 'PUT', body });
    }
    return this.call(this.contentPath(filePath), { method: 'POST', body });
  }

  async deleteFile(filePath, sha, { message } = {}) {
    return this.call(this.contentPath(filePath), {
      method: 'DELETE',
      body: { sha, message: message || '删除', branch: this.branch },
    });
  }

  progressPath(deviceId) {
    return PROGRESS_DIR + '/' + deviceId + '.json';
  }
}

/* ------------------------------------------------------------------ controller */

/**
 * Library interface expected from the app (all async):
 *   listBooks(): [{ id, fileName, ... }]
 *   readBookText(id): string
 *   upsertBook({ fileName, text, encoding, bom, size }): id
 *   deleteBook(id)
 *   getProgressMap(): { [fileName]: progressEntry }
 *   applyMergedProgress(mergedBooks): void
 *   buildProgressFile(deviceId): plugin-compatible progress JSON object
 */
export class SyncController {
  constructor({ client, library, state, deviceId, saveState }) {
    if (!client || !library) throw new SyncError('config', '同步未配置完整');
    this.client = client;
    this.library = library;
    this.state = state || { lastSha: null, books: {}, progressSha: null, progressHash: null };
    if (!this.state.books || typeof this.state.books !== 'object') this.state.books = {};
    this.deviceId = deviceId;
    this.saveState = typeof saveState === 'function' ? saveState : async () => {};
  }

  async #readProgressFiles(entries) {
    const files = [];
    let skipped = 0;
    for (const entry of entries) {
      try {
        const file = await this.client.getFile(PROGRESS_DIR + '/' + entry.name);
        const data = JSON.parse(new TextDecoder('utf-8').decode(file.bytes));
        if (data && typeof data === 'object' && !Array.isArray(data)) files.push(data);
        else skipped += 1;
      } catch { skipped += 1; }
    }
    return { files, skipped };
  }

  async #listProgressEntries() {
    try {
      const entries = await this.client.list(PROGRESS_DIR);
      return entries.filter((entry) => entry && entry.type === 'file' && /\.json$/i.test(entry.name || ''));
    } catch (error) {
      if (error instanceof GiteeError && error.status === 404) return [];
      throw error;
    }
  }

  /** Download remote books + progress, merge progress, never overwrite conflicting local edits. */
  async pull() {
    const head = await this.client.getBranchSha();
    const base = this.state.books && typeof this.state.books === 'object' ? this.state.books : {};
    const summary = { added: 0, updated: 0, deleted: 0, skipped: 0, progressBooks: 0, skippedProgressFiles: 0 };

    const remoteRoot = await this.client.list('');
    const remoteBooks = remoteRoot.filter((entry) => entry && entry.type === 'file' && /\.txt$/i.test(entry.name || ''));
    const remoteNames = new Set(remoteBooks.map((entry) => entry.name));
    const localBooks = await this.library.listBooks();
    const localByFile = new Map(localBooks.map((book) => [book.fileName, book]));
    const nextBase = {};
    const pendingUpserts = [];

    // Phase 1: download and validate everything before touching the local library,
    // so a conflict can never leave the library half-synced.
    for (const entry of remoteBooks) {
      const fileName = entry.name;
      const baseEntry = base[fileName];
      const local = localByFile.get(fileName);
      if (baseEntry && baseEntry.sha === entry.sha) {
        // Remote unchanged. Keep local pending edits/deletion for the next push.
        nextBase[fileName] = baseEntry;
        summary.skipped += 1;
        continue;
      }
      const file = await this.client.getFile(fileName);
      const decoded = decodeText(file.bytes);
      const remoteText = normalizeEol(decoded.text);
      const remoteHash = hashText(remoteText);
      if (local) {
        const localText = normalizeEol((await this.library.readBookText(local.id)) ?? '');
        const localHash = hashText(localText);
        if (!baseEntry) {
          if (localHash !== remoteHash) {
            throw new SyncConflictError('本地与远端同名文件《' + fileName + '》内容不同，本次不覆盖。请先重命名或删除其中一份再同步。', [fileName]);
          }
          nextBase[fileName] = { sha: entry.sha, hash: remoteHash };
          summary.skipped += 1;
          continue;
        }
        if (localHash !== baseEntry.hash) {
          throw new SyncConflictError('本地修改了《' + fileName + '》，远端也有新版本，本次不会覆盖本地修改。请先决定保留哪一边。', [fileName]);
        }
      } else if (baseEntry) {
        throw new SyncConflictError('本地删除了《' + fileName + '》，但远端有更新，本次不合并。请先决定保留哪一边。', [fileName]);
      }
      pendingUpserts.push({ fileName, text: remoteText, encoding: decoded.encoding, bom: decoded.bom, size: file.bytes.length, existed: Boolean(local) });
      nextBase[fileName] = { sha: entry.sha, hash: remoteHash };
    }

    // Files deleted on the remote since the last sync.
    const pendingDeletes = [];
    for (const [fileName, baseEntry] of Object.entries(base)) {
      if (remoteNames.has(fileName) || nextBase[fileName]) continue;
      const local = localByFile.get(fileName);
      if (!local) continue;
      const localText = normalizeEol((await this.library.readBookText(local.id)) ?? '');
      if (hashText(localText) !== baseEntry.hash) {
        throw new SyncConflictError('远端删除了《' + fileName + '》，但本地有未同步的修改，本次不会删除本地文件。请先决定保留哪一边。', [fileName]);
      }
      pendingDeletes.push(local.id);
    }

    // Progress: every device writes its own file; merge by updatedAt.
    const progressEntries = await this.#listProgressEntries();
    const { files: remoteProgressFiles, skipped: skippedProgressFiles } = await this.#readProgressFiles(progressEntries);
    const localMap = await this.library.getProgressMap();
    const merged = mergeProgress(remoteProgressFiles, localMap);

    // Phase 2: apply. No conflict checks remain from here on, apart from storage errors.
    for (const item of pendingUpserts) {
      await this.library.upsertBook({
        fileName: item.fileName,
        text: item.text,
        encoding: item.encoding,
        bom: item.bom,
        size: item.size,
      });
      if (item.existed) summary.updated += 1;
      else summary.added += 1;
    }
    for (const id of pendingDeletes) {
      await this.library.deleteBook(id);
      summary.deleted += 1;
    }
    await this.library.applyMergedProgress(merged.books);
    summary.progressBooks = Object.keys(merged.books).length;
    summary.skippedProgressFiles = skippedProgressFiles;

    const ownName = this.deviceId + '.json';
    const ownEntry = progressEntries.find((entry) => entry.name === ownName);
    this.state.progressSha = ownEntry ? ownEntry.sha : null;
    this.state.books = nextBase;
    this.state.lastSha = head;
    await this.saveState();
    return summary;
  }

  /** Upload local changes, deletions and this device's progress file. */
  async push() {
    const head = await this.client.getBranchSha();
    if (this.state.lastSha && this.state.lastSha !== head) {
      throw new SyncAheadError('远端有新更新，请先点「下载更新」再上传。');
    }
    const base = this.state.books && typeof this.state.books === 'object' ? this.state.books : {};
    const remoteRoot = await this.client.list('');
    const remoteBooks = remoteRoot.filter((entry) => entry && entry.type === 'file' && /\.txt$/i.test(entry.name || ''));
    const remoteByName = new Map(remoteBooks.map((entry) => [entry.name, entry]));
    const progressEntries = await this.#listProgressEntries();
    if (!this.state.lastSha && (remoteBooks.length > 0 || progressEntries.length > 0)) {
      throw new SyncAheadError('首次同步时远端已有书库或进度，请先点「下载更新」建立同步基线。');
    }

    const localBooks = await this.library.listBooks();
    const localByFile = new Map(localBooks.map((book) => [book.fileName, book]));
    const nextBase = { ...base };
    const summary = { uploaded: 0, changed: 0, deleted: 0, skipped: 0, progressUploaded: false };
    let lastCommit = head;
    const checkpoint = async () => {
      this.state.books = nextBase;
      this.state.lastSha = lastCommit;
      await this.saveState();
    };
    const commitOf = async (result) => (result && result.commit && result.commit.sha) || await this.client.getBranchSha();
    const blobOf = async (result, filePath) => (result && result.content && result.content.sha) || (await this.client.statFile(filePath)).sha;

    // Local deletions (only for files that were part of the last sync baseline).
    for (const [fileName, baseEntry] of Object.entries(base)) {
      if (localByFile.has(fileName)) continue;
      const remote = remoteByName.get(fileName);
      if (!remote) { delete nextBase[fileName]; continue; }
      if (remote.sha !== baseEntry.sha) {
        throw new SyncAheadError('远端已更新《' + fileName + '》，请先下载更新后再处理本地删除。');
      }
      const result = await this.client.deleteFile(fileName, baseEntry.sha, { message: '移动端删除：' + fileName });
      lastCommit = await commitOf(result);
      delete nextBase[fileName];
      remoteByName.delete(fileName);
      await checkpoint();
      summary.deleted += 1;
    }

    // New books and proofreading edits.
    for (const local of localBooks) {
      const fileName = local.fileName;
      const text = normalizeEol((await this.library.readBookText(local.id)) ?? '');
      const hash = hashText(text);
      const baseEntry = base[fileName];
      if (baseEntry && baseEntry.hash === hash) { summary.skipped += 1; continue; }
      const remote = remoteByName.get(fileName);
      if (baseEntry) {
        if (!remote) {
          throw new SyncConflictError('远端已删除《' + fileName + '》，本地有修改，本次不上传。请先下载更新确认。', [fileName]);
        }
        if (remote.sha !== baseEntry.sha) {
          throw new SyncAheadError('远端已更新《' + fileName + '》，请先下载更新后再上传。');
        }
        const result = await this.client.putFile(fileName, text, { sha: baseEntry.sha, message: '同步书库：' + fileName });
        lastCommit = await commitOf(result);
        const blobSha = await blobOf(result, fileName);
        nextBase[fileName] = { sha: blobSha, hash };
        await checkpoint();
        summary.changed += 1;
      } else {
        if (remote) {
          throw new SyncConflictError('远端已有同名文件《' + fileName + '》，请先下载更新后再处理。', [fileName]);
        }
        const result = await this.client.putFile(fileName, text, { message: '同步书库：' + fileName });
        lastCommit = await commitOf(result);
        const blobSha = await blobOf(result, fileName);
        nextBase[fileName] = { sha: blobSha, hash };
        await checkpoint();
        summary.uploaded += 1;
      }
    }

    // This device's own progress file. Never touches other devices' files.
    const ownName = this.deviceId + '.json';
    const progressPath = this.client.progressPath(this.deviceId);
    const progressFile = await this.library.buildProgressFile(this.deviceId);
    const progressText = JSON.stringify(progressFile, null, 2) + '\n';
    const progressHash = hashText(progressText);
    let progressSha = this.state.progressSha || null;
    if (!progressSha) {
      const own = progressEntries.find((entry) => entry.name === ownName);
      if (own) progressSha = own.sha;
    }
    if (!(progressSha && progressHash === this.state.progressHash)) {
      const result = progressSha
        ? await this.client.putFile(progressPath, progressText, { sha: progressSha, message: '同步阅读进度' })
        : await this.client.putFile(progressPath, progressText, { message: '同步阅读进度' });
      lastCommit = await commitOf(result);
      this.state.progressSha = await blobOf(result, progressPath);
      this.state.progressHash = progressHash;
      await checkpoint();
      summary.progressUploaded = true;
    }

    this.state.books = nextBase;
    this.state.lastSha = lastCommit;
    await this.saveState();
    return summary;
  }
}