/** Test helpers: an in-memory Gitee API v5 subset and an in-memory library for SyncController. */
import http from 'node:http';
import { createHash } from 'node:crypto';
import { decodeText, normalizeEol } from '../mobile/core.js';
import { normalizeProgressEntry, timeValue } from '../mobile/sync.js';

export function nodeRequest({ method = 'GET', url, headers = {}, body = null }) {
  return fetch(url, { method, headers, body: body == null ? undefined : body }).then(async (response) => ({
    status: response.status,
    body: await response.text(),
  }));
}

function blobSha(bytes) { return createHash('sha1').update(bytes).digest('hex'); }

export class MockGitee {
  constructor({ token = 'test-token', branch = 'main' } = {}) {
    this.token = token;
    this.branch = branch;
    this.files = new Map(); // path -> Buffer
    this.counter = 0;
    this.head = this.branchSha();
    this.server = null;
    this.url = '';
  }
  branchSha() { this.counter += 1; return createHash('sha1').update('commit-' + this.counter + '-' + Date.now()).digest('hex'); }
  seed(path, content) {
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    this.files.set(path, bytes);
    return this;
  }
  entry(path) {
    const bytes = this.files.get(path);
    return { type: 'file', name: path.split('/').pop(), path, size: bytes.length, sha: blobSha(bytes), encoding: 'base64', content: bytes.toString('base64') };
  }
  async start() {
    this.server = http.createServer((req, res) => this.#handle(req, res));
    await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = 'http://127.0.0.1:' + this.server.address().port + '/api/v5';
    return this;
  }
  async close() { if (this.server) await new Promise((resolve) => this.server.close(resolve)); }
  #send(res, status, data) {
    const text = JSON.stringify(data);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
    });
    res.end(text);
  }
  async #handle(req, res) {
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS' }); res.end(); return; }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('access_token') || '';
    const segments = url.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
    // ['api','v5','repos',owner,repo,...rest]
    const rest = segments.slice(5);
    const path = (i) => rest.slice(i).join('/');
    if (req.method === 'GET' && rest[0] === 'branches' && rest.length >= 2) {
      this.#send(res, 200, { name: rest.slice(1).join('/'), commit: { sha: this.head } });
      return;
    }
    if (rest[0] === 'contents') {
      const target = path(1);
      if (req.method === 'GET') {
        const ref = url.searchParams.get('ref') || this.branch;
        if (ref !== this.branch) { this.#send(res, 404, { message: 'branch not found' }); return; }
        if (target && this.files.has(target)) { this.#send(res, 200, this.entry(target)); return; }
        const prefix = target ? target + '/' : '';
        const children = new Map();
        for (const filePath of this.files.keys()) {
          if (!filePath.startsWith(prefix)) continue;
          const remainder = filePath.slice(prefix.length);
          const name = remainder.split('/')[0];
          if (remainder.includes('/')) children.set('dir:' + name, { type: 'dir', name, path: prefix + name, sha: blobSha(Buffer.from(prefix + name)) });
          else children.set('file:' + name, this.entry(filePath));
        }
        if (children.size === 0 && target) { this.#send(res, 404, { message: 'not found' }); return; }
        this.#send(res, 200, Array.from(children.values()));
        return;
      }
      if (!token) { this.#send(res, 401, { message: 'Unauthorized' }); return; }
      if (req.method === 'POST') {
        if (!target) { this.#send(res, 422, { message: 'path required' }); return; }
        if (this.files.has(target)) { this.#send(res, 422, { message: '文件已存在' }); return; }
        const bytes = Buffer.from(String(body.content || ''), 'base64');
        this.files.set(target, bytes);
        this.head = this.branchSha();
        this.#send(res, 201, { commit: { sha: this.head }, content: { sha: blobSha(bytes) } });
        return;
      }
      if (req.method === 'PUT') {
        const current = this.files.get(target);
        if (!current) { this.#send(res, 404, { message: '文件不存在' }); return; }
        if (!body.sha || body.sha !== blobSha(current)) { this.#send(res, 409, { message: 'sha mismatch' }); return; }
        const bytes = Buffer.from(String(body.content || ''), 'base64');
        this.files.set(target, bytes);
        this.head = this.branchSha();
        this.#send(res, 200, { commit: { sha: this.head }, content: { sha: blobSha(bytes) } });
        return;
      }
      if (req.method === 'DELETE') {
        const current = this.files.get(target);
        if (!current) { this.#send(res, 404, { message: '文件不存在' }); return; }
        if (!body.sha || body.sha !== blobSha(current)) { this.#send(res, 409, { message: 'sha mismatch' }); return; }
        this.files.delete(target);
        this.head = this.branchSha();
        this.#send(res, 200, { commit: { sha: this.head } });
        return;
      }
    }
    this.#send(res, 404, { message: 'mock: unknown route ' + req.method + ' ' + url.pathname });
  }
}

let idCounter = 0;
export class MemoryLibrary {
  constructor() {
    this.books = new Map(); // id -> {id, fileName, title, text, encoding, bom, size, progress, addedAt, updatedAt, lastReadAt}
    this.currentBookFile = null;
  }
  seedBook({ fileName, text, encoding = 'utf-8', bom = false, progress = null }) {
    const id = 'book-' + (++idCounter);
    const titles = text.split('\n').filter((line) => /^第.{1,10}[章节]/.test(line.trim())).length;
    this.books.set(id, { id, fileName, title: fileName.replace(/\.txt$/i, ''), text: normalizeEol(text), encoding, bom, size: Buffer.byteLength(text), progress, addedAt: 1, updatedAt: 1, lastReadAt: 0, chapterCount: titles || 1 });
    return id;
  }
  async listBooks() {
    return Array.from(this.books.values()).map((b) => ({ id: b.id, fileName: b.fileName, title: b.title, encoding: b.encoding, bom: b.bom, size: b.size, addedAt: b.addedAt, updatedAt: b.updatedAt, progress: b.progress }));
  }
  async readBookText(id) { const book = this.books.get(id); return book ? book.text : ''; }
  async upsertBook({ fileName, text, encoding, bom, size }) {
    const normalized = normalizeEol(text);
    let book = Array.from(this.books.values()).find((b) => b.fileName === fileName);
    if (book) {
      book.text = normalized; book.encoding = encoding || book.encoding; book.bom = Boolean(bom); book.size = size || Buffer.byteLength(normalized);
      return book.id;
    }
    const id = 'book-' + (++idCounter);
    this.books.set(id, { id, fileName, title: fileName.replace(/\.txt$/i, ''), text: normalized, encoding: encoding || 'utf-8', bom: Boolean(bom), size: size || Buffer.byteLength(normalized), progress: null, addedAt: Date.now(), updatedAt: Date.now(), lastReadAt: 0 });
    return id;
  }
  async deleteBook(id) { this.books.delete(id); }
  setText(id, text) { this.books.get(id).text = normalizeEol(text); }
  setProgress(id, entry) { this.books.get(id).progress = normalizeProgressEntry(entry); }
  async getProgressMap() {
    const map = {};
    for (const book of this.books.values()) if (book.progress) map[book.fileName] = normalizeProgressEntry(book.progress);
    return map;
  }
  async applyMergedProgress(merged) {
    for (const book of this.books.values()) {
      const entry = merged[book.fileName];
      if (!entry) continue;
      const local = book.progress ? timeValue(book.progress.updatedAt) : 0;
      if (!book.progress || timeValue(entry.updatedAt) > local) book.progress = normalizeProgressEntry(entry);
    }
  }
  async buildProgressFile(deviceId) {
    const books = {};
    for (const book of this.books.values()) if (book.progress) books[book.fileName] = normalizeProgressEntry(book.progress);
    const current = this.currentBookFile || null;
    return { version: 1, deviceId, currentBook: current, currentBookUpdatedAt: current && books[current] ? books[current].updatedAt : '', books };
  }
}

export function decodeBook(bytes) {
  return decodeText(bytes);
}
