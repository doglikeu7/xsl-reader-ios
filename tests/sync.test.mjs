import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GiteeClient, SyncController, SyncError, SyncConflictError, SyncAheadError, GiteeError,
  parseGiteeRepo, mergeProgress, normalizeProgressEntry, hashText,
  base64EncodeUtf8, base64DecodeUtf8,
} from '../mobile/sync.js';
import { MockGitee, MemoryLibrary, nodeRequest } from './helpers.mjs';

const GBK_BYTES = Buffer.from('tdrSu9XCIL+qyrwKxOO6w6OsysC956GjCtXiyse12rb+ts6howo=', 'base64');
const GBK_TEXT = '第一章 开始\n你好，世界。\n这是第二段。\n';

function makeController(mock, library, state, deviceId = 'device-mobile-1', token = 'test-token') {
  const client = new GiteeClient({ owner: 'tester', repo: 'dsh', branch: 'main', token, apiBase: mock.url, request: nodeRequest });
  return new SyncController({ client, library, state, deviceId, saveState: async () => {} });
}

function progressEntry(overrides) {
  return normalizeProgressEntry({ chapterIndex: 0, chapterTitle: '', paragraphIndex: 0, paragraphOffset: 0, scrollRatio: 0, percent: 0, updatedAt: '2026-01-01T00:00:00.000Z', ...overrides });
}

test('parseGiteeRepo accepts URL forms and rejects garbage', () => {
  assert.deepEqual(parseGiteeRepo('https://gitee.com/xgnmddxs/dsh.git'), { owner: 'xgnmddxs', repo: 'dsh' });
  assert.deepEqual(parseGiteeRepo('https://gitee.com/xgnmddxs/dsh'), { owner: 'xgnmddxs', repo: 'dsh' });
  assert.deepEqual(parseGiteeRepo('gitee.com/xgnmddxs/dsh/'), { owner: 'xgnmddxs', repo: 'dsh' });
  assert.deepEqual(parseGiteeRepo('xgnmddxs/dsh'), { owner: 'xgnmddxs', repo: 'dsh' });
  assert.throws(() => parseGiteeRepo(''), SyncError);
  assert.throws(() => parseGiteeRepo('https://example.com/a/b'), SyncError);
});

test('base64 + hash helpers are deterministic and UTF-8 safe', () => {
  const text = '蛊真人 · 第一章\nHello, 世界！';
  assert.equal(base64DecodeUtf8(base64EncodeUtf8(text)), text);
  assert.equal(hashText(text), hashText(text));
  assert.notEqual(hashText(text), hashText(text + 'x'));
  assert.match(hashText(''), /^h1:[0-9a-f]{16}:0$/);
});

test('mergeProgress picks the newest entry per book and newest currentBook', () => {
  const files = [
    {
      deviceId: 'a', currentBook: 'b.txt', currentBookUpdatedAt: '2026-01-03T00:00:00.000Z',
      books: {
        'b.txt': progressEntry({ chapterIndex: 5, updatedAt: '2026-01-03T00:00:00.000Z' }),
        'a.txt': progressEntry({ chapterIndex: 1, updatedAt: '2026-01-01T00:00:00.000Z' }),
      },
    },
    {
      deviceId: 'b', currentBook: 'a.txt', currentBookUpdatedAt: '2026-01-04T00:00:00.000Z',
      books: {
        'b.txt': progressEntry({ chapterIndex: 2, updatedAt: '2026-01-02T00:00:00.000Z' }),
        'a.txt': progressEntry({ chapterIndex: 7, updatedAt: '2026-01-05T00:00:00.000Z' }),
      },
    },
  ];
  const merged = mergeProgress(files, { 'c.txt': progressEntry({ chapterIndex: 9, updatedAt: '2026-01-06T00:00:00.000Z' }) });
  assert.equal(merged.books['a.txt'].chapterIndex, 7);
  assert.equal(merged.books['b.txt'].chapterIndex, 5);
  assert.equal(merged.books['c.txt'].chapterIndex, 9);
  assert.equal(merged.currentBook, 'a.txt');
  assert.equal(merged.currentBookUpdatedAt, '2026-01-04T00:00:00.000Z');
});

test('pull downloads books (UTF-8 + GB18030) and merges per-device progress', async () => {
  const mock = await new MockGitee().start();
  try {
    mock.seed('蛊真人.txt', '第一章 开始\n蛊真人的第一段。\n第二章 继续\n第二段。\n');
    mock.seed('《大道争锋》.txt', GBK_BYTES);
    mock.seed('.gitignore', '.novel-reader/**/*.nr-tmp\n*.nr-tmp\n');
    mock.seed('.novel-reader/progress/device-a.json', JSON.stringify({
      version: 1, deviceId: 'device-a', currentBook: '蛊真人.txt', currentBookUpdatedAt: '2026-01-02T00:00:00.000Z',
      books: { '蛊真人.txt': { chapterIndex: 3, chapterTitle: '第三章', paragraphIndex: 5, paragraphOffset: 0, scrollRatio: 0.2, percent: 12.5, updatedAt: '2026-01-02T00:00:00.000Z' } },
    }));
    mock.seed('.novel-reader/progress/device-b.json', JSON.stringify({
      version: 1, deviceId: 'device-b', currentBook: '《大道争锋》.txt', currentBookUpdatedAt: '2026-01-03T00:00:00.000Z',
      books: {
        '蛊真人.txt': { chapterIndex: 1, paragraphIndex: 0, scrollRatio: 0, percent: 5, updatedAt: '2026-01-01T00:00:00.000Z' },
        '《大道争锋》.txt': { chapterIndex: 2, paragraphIndex: 1, scrollRatio: 0.1, percent: 8, updatedAt: '2026-01-03T00:00:00.000Z' },
      },
    }));
    const library = new MemoryLibrary();
    const state = {};
    const controller = makeController(mock, library, state);
    const summary = await controller.pull();
    assert.equal(summary.added, 2);
    assert.equal(summary.updated, 0);
    assert.equal(summary.deleted, 0);
    assert.equal(summary.progressBooks, 2);
    assert.equal(state.lastSha, mock.head);
    assert.equal(Object.keys(state.books).length, 2);
    assert.match(state.books['蛊真人.txt'].hash, /^h1:/);

    const books = Array.from(library.books.values());
    const gu = books.find((b) => b.fileName === '蛊真人.txt');
    const dao = books.find((b) => b.fileName === '《大道争锋》.txt');
    assert.ok(gu && dao);
    assert.equal(gu.progress.chapterIndex, 3, 'newer device-a progress should win');
    assert.equal(gu.progress.updatedAt, '2026-01-02T00:00:00.000Z');
    assert.equal(dao.encoding, 'gb18030');
    assert.equal(dao.text, GBK_TEXT);
    assert.equal(dao.progress.chapterIndex, 2);
    assert.equal(dao.progress.paragraphIndex, 1);

    const second = await controller.pull();
    assert.equal(second.added, 0);
    assert.equal(second.updated, 0);
    assert.equal(second.skipped, 2);
    assert.equal(second.deleted, 0);
  } finally { await mock.close(); }
});

test('push uploads edits/new books, propagates deletions and writes plugin-format progress', async () => {
  const mock = await new MockGitee().start();
  try {
    mock.seed('蛊真人.txt', '第一章 开始\n原始内容。\n第二章 继续\n更多内容。\n');
    mock.seed('《大道争锋》.txt', '第一章 开始\n要被删除的书。\n');
    mock.seed('.novel-reader/progress/device-a.json', JSON.stringify({
      version: 1, deviceId: 'device-a', currentBook: '蛊真人.txt', currentBookUpdatedAt: '2026-01-01T00:00:00.000Z',
      books: { '蛊真人.txt': { chapterIndex: 1, paragraphIndex: 0, scrollRatio: 0, percent: 10, updatedAt: '2026-01-01T00:00:00.000Z' } },
    }));
    const library = new MemoryLibrary();
    const state = {};
    const controller = makeController(mock, library, state, 'device-phone');
    await controller.pull();

    const books = Array.from(library.books.values());
    const gu = books.find((b) => b.fileName === '蛊真人.txt');
    const dao = books.find((b) => b.fileName === '《大道争锋》.txt');
    library.setText(gu.id, gu.text + '第三章 新增\n手机上的校对内容。\n');
    library.setProgress(gu.id, { chapterIndex: 2, chapterTitle: '第三章 新增', paragraphIndex: 1, scrollRatio: 0.4, percent: 55.5, updatedAt: '2026-02-01T00:00:00.000Z' });
    await library.deleteBook(dao.id);
    const newId = await library.upsertBook({ fileName: '新书.txt', text: '第一章 新书\n新书正文。\n', encoding: 'utf-8', bom: false, size: 40 });
    library.setProgress(newId, { chapterIndex: 0, chapterTitle: '第一章 新书', paragraphIndex: 1, scrollRatio: 0.5, percent: 50, updatedAt: '2026-02-02T00:00:00.000Z' });
    library.currentBookFile = '新书.txt';

    const summary = await controller.push();
    assert.equal(summary.changed, 1);
    assert.equal(summary.uploaded, 1);
    assert.equal(summary.deleted, 1);
    assert.equal(summary.progressUploaded, true);
    assert.equal(mock.files.has('《大道争锋》.txt'), false, 'local deletion should delete the remote file');
    assert.ok(mock.files.has('新书.txt'));
    assert.match(mock.files.get('蛊真人.txt').toString('utf8'), /手机上的校对内容/);
    assert.ok(mock.files.has('.novel-reader/progress/device-phone.json'));
    const pushed = JSON.parse(mock.files.get('.novel-reader/progress/device-phone.json').toString('utf8'));
    assert.equal(pushed.version, 1);
    assert.equal(pushed.deviceId, 'device-phone');
    assert.equal(pushed.currentBook, '新书.txt');
    assert.equal(pushed.books['蛊真人.txt'].chapterIndex, 2);
    assert.equal(pushed.books['蛊真人.txt'].percent, 55.5);
    assert.equal(pushed.books['新书.txt'].chapterTitle, '第一章 新书');
    assert.equal(state.lastSha, mock.head);
    assert.equal(state.books['新书.txt'] !== undefined, true);
    assert.equal(state.books['《大道争锋》.txt'], undefined);

    // A second device pulls the pushed state and sees the same library + merged progress.
    const other = new MemoryLibrary();
    const otherState = {};
    const otherController = makeController(mock, other, otherState, 'device-other');
    const pull2 = await otherController.pull();
    assert.equal(pull2.added, 2);
    assert.equal(pull2.deleted, 0);
    const otherFiles = Array.from(other.books.values()).map((b) => b.fileName).sort();
    assert.deepEqual(otherFiles, ['新书.txt', '蛊真人.txt'].sort());
    const otherGu = Array.from(other.books.values()).find((b) => b.fileName === '蛊真人.txt');
    assert.equal(otherGu.progress.chapterIndex, 2);
    assert.equal(otherGu.progress.percent, 55.5);
  } finally { await mock.close(); }
});

test('push refuses when remote has commits not pulled yet, and on first sync with non-empty remote', async () => {
  const mock = await new MockGitee().start();
  try {
    mock.seed('书.txt', '第一章 开始\n内容。\n');
    const fresh = makeController(mock, new MemoryLibrary(), {}, 'device-fresh');
    await assert.rejects(() => fresh.push(), (error) => error instanceof SyncAheadError);

    const library = new MemoryLibrary();
    const state = {};
    const controller = makeController(mock, library, state, 'device-a');
    await controller.pull();
    // Another device commits to the remote.
    mock.seed('书.txt', '第一章 开始\n别人更新了。\n');
    mock.head = mock.branchSha();
    await assert.rejects(() => controller.push(), (error) => error instanceof SyncAheadError && /先.*下载更新/.test(error.message));
  } finally { await mock.close(); }
});

test('pull reports a conflict instead of overwriting local proofreading edits', async () => {
  const mock = await new MockGitee().start();
  try {
    mock.seed('书.txt', '第一章 开始\n原始内容。\n');
    const libA = new MemoryLibrary();
    const stateA = {};
    const ctrlA = makeController(mock, libA, stateA, 'device-a');
    await ctrlA.pull();
    const libB = new MemoryLibrary();
    const stateB = {};
    const ctrlB = makeController(mock, libB, stateB, 'device-b');
    await ctrlB.pull();

    const idB = Array.from(libB.books.values())[0].id;
    libB.setText(idB, '第一章 开始\nB设备修改并上传。\n');
    await ctrlB.push();

    const bookA = Array.from(libA.books.values())[0];
    libA.setText(bookA.id, '第一章 开始\nA设备本地校对修改。\n');
    await assert.rejects(() => ctrlA.pull(), (error) => error instanceof SyncConflictError && error.files.includes('书.txt'));
    assert.equal(libA.books.get(bookA.id).text, '第一章 开始\nA设备本地校对修改。\n', 'local edits must survive the conflict');
    await assert.rejects(() => ctrlA.push(), (error) => error instanceof SyncAheadError);
  } finally { await mock.close(); }
});

test('remote deletions propagate on pull, but not over local edits', async () => {
  const mock = await new MockGitee().start();
  try {
    mock.seed('书.txt', '第一章 开始\n内容。\n');
    mock.seed('另一本.txt', '第一章 开始\n另一本内容。\n');
    const library = new MemoryLibrary();
    const state = {};
    const controller = makeController(mock, library, state, 'device-a');
    await controller.pull();

    const otherId = Array.from(library.books.values()).find((b) => b.fileName === '另一本.txt').id;
    library.setText(otherId, '第一章 开始\n本地改过还没上传。\n');
    mock.files.delete('另一本.txt');
    mock.files.delete('书.txt');
    mock.head = mock.branchSha();

    await assert.rejects(() => controller.pull(), (error) => error instanceof SyncConflictError && error.files.includes('另一本.txt'));
    // 书.txt is clean, but the conflict aborts the whole pull, so nothing should be deleted.
    assert.equal(Array.from(library.books.values()).length, 2);
  } finally { await mock.close(); }
});

test('empty remote: first push uploads library and progress; audit token errors', async () => {
  const mock = await new MockGitee().start();
  try {
    const library = new MemoryLibrary();
    library.seedBook({ fileName: '书.txt', text: '第一章 开始\n初始内容。\n', progress: progressEntry({ chapterIndex: 0, percent: 1, updatedAt: '2026-03-01T00:00:00.000Z' }) });
    const state = {};
    const controller = makeController(mock, library, state, 'device-first');
    const summary = await controller.push();
    assert.equal(summary.uploaded, 1);
    assert.equal(summary.progressUploaded, true);
    assert.ok(mock.files.has('书.txt'));
    assert.ok(mock.files.has('.novel-reader/progress/device-first.json'));

    const next = await controller.push();
    assert.equal(next.uploaded, 0);
    assert.equal(next.changed, 0);
    assert.equal(next.progressUploaded, false, 'unchanged push should be a no-op');

    // no token -> 401 from the mock on writes
    const noToken = new GiteeClient({ owner: 'tester', repo: 'dsh', branch: 'main', token: '', apiBase: mock.url, request: nodeRequest });
    await assert.rejects(() => noToken.putFile('书.txt', 'x', { sha: 'x', message: 'x' }), (error) => error instanceof GiteeError && error.status === 401 && /令牌/.test(error.message));
    // wrong sha -> 409 from the mock (needs a token, otherwise the mock answers 401 first)
    const withToken = new GiteeClient({ owner: 'tester', repo: 'dsh', branch: 'main', token: 'test-token', apiBase: mock.url, request: nodeRequest });
    await assert.rejects(() => withToken.call('contents/' + encodeURIComponent('书.txt'), { method: 'PUT', body: { content: base64EncodeUtf8('x'), sha: 'bad', message: 'x', branch: 'main' } }), (error) => error instanceof GiteeError && error.status === 409);
  } finally { await mock.close(); }
});