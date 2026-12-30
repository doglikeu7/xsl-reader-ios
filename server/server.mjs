#!/usr/bin/env node
/** Tiny static server for the Xsl Reader mobile PWA. LAN only; no external dependencies. */
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', 'mobile');
const PORT = Number(process.env.PORT || process.argv[2] || 8787);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function send(res, status, extraHeaders, body, headOnly) {
  res.writeHead(status, { 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', ...extraHeaders });
  if (headOnly) res.end();
  else res.end(body);
}

const server = http.createServer(async (req, res) => {
  const headOnly = req.method === 'HEAD';
  if (req.method !== 'GET' && !headOnly) {
    send(res, 405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' }, 'Method Not Allowed');
    return;
  }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname); } catch { send(res, 400, { 'content-type': 'text/plain; charset=utf-8' }, 'Bad Request'); return; }
  if (pathname.endsWith('/')) pathname += 'index.html';
  const candidate = path.resolve(ROOT, '.' + path.posix.normalize('/' + pathname));
  if (candidate !== ROOT && !candidate.startsWith(ROOT + path.sep)) {
    send(res, 403, { 'content-type': 'text/plain; charset=utf-8' }, 'Forbidden');
    return;
  }
  try {
    let file = candidate;
    const info = await stat(file);
    if (info.isDirectory()) { file = path.join(file, 'index.html'); }
    const body = await readFile(file);
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    send(res, 200, { 'content-type': type, 'content-length': body.length }, body, headOnly);
  } catch {
    send(res, 404, { 'content-type': 'text/plain; charset=utf-8' }, 'Not Found');
  }
});

function lanAddresses() {
  const result = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const entry of list || []) {
      if (entry.family === 'IPv4' && !entry.internal) result.push(entry.address);
    }
  }
  return result;
}

server.listen(PORT, HOST, () => {
  const lan = lanAddresses();
  console.log('');
  console.log('Xsl Reader 移动版已启动');
  console.log('  本机打开：http://127.0.0.1:' + PORT + '/');
  if (lan.length === 0) console.log('  未发现局域网 IPv4 地址');
  for (const address of lan) console.log('  手机打开：http://' + address + ':' + PORT + '/');
  console.log('');
  console.log('iPhone 需与电脑处于同一 Wi-Fi。Safari 打开后点「分享 → 添加到主屏幕」即可像 App 一样全屏使用。');
  console.log('如无法访问，请在 Windows 防火墙提示中允许 Node.js 的“专用网络”访问。按 Ctrl+C 停止服务。');
  console.log('');
});

server.on('error', (error) => {
  if (error && error.code === 'EADDRINUSE') {
    console.error('端口 ' + PORT + ' 已被占用，可用 PORT=8788 node server/server.mjs 换一个端口。');
  } else {
    console.error(error);
  }
  process.exitCode = 1;
});
