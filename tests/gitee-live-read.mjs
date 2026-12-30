/** Live, read-only pull against the real public Gitee repo (not part of npm test). */
import { writeFile } from 'node:fs/promises';
import { GiteeClient, SyncController } from '../mobile/sync.js';
import { MockGitee, MemoryLibrary, nodeRequest } from './helpers.mjs';

const client = new GiteeClient({ owner: 'xgnmddxs', repo: 'dsh', branch: 'main', token: '', request: nodeRequest });
const library = new MemoryLibrary();
const state = {};
const controller = new SyncController({ client, library, state, deviceId: 'live-read-device', saveState: async () => {} });
const started = Date.now();
const first = await controller.pull();
const second = await controller.pull();
const books = Array.from(library.books.values()).map((book) => ({
  fileName: book.fileName, encoding: book.encoding, chars: book.text.length,
  head: book.text.slice(0, 60), progress: book.progress,
}));
const out = {
  seconds: Math.round((Date.now() - started) / 100) / 10,
  baseUrl: client.apiBase,
  first, second,
  lastSha: state.lastSha,
  baseBooks: Object.keys(state.books),
  books,
};
await writeFile(process.argv[2], JSON.stringify(out, null, 2), 'utf8');
console.log('live pull finished in', out.seconds, 's');
