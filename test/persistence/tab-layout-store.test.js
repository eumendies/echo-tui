const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {createTabLayoutStore} = require('../../src/persistence/tab-layout-store');

function createHarness() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-tab-layout-'));
  const projectDir = path.join(rootDir, 'projects', 'hash');
  const sessionsDir = path.join(projectDir, 'sessions');
  const store = createTabLayoutStore({
    getProjectDir: () => projectDir,
    getSessionFilePath: (_cwd, sessionId) => path.join(sessionsDir, `${sessionId}.jsonl`)
  });

  return {
    layoutPath: path.join(projectDir, 'tabs.json'),
    projectDir,
    sessionsDir,
    store,
    createSession(sessionId) {
      fs.mkdirSync(sessionsDir, {recursive: true});
      fs.writeFileSync(path.join(sessionsDir, `${sessionId}.jsonl`), '');
    },
    writeRaw(content) {
      fs.mkdirSync(projectDir, {recursive: true});
      fs.writeFileSync(path.join(projectDir, 'tabs.json'), content, 'utf8');
    }
  };
}

test('tab layout store 读不到布局时返回 null', () => {
  const {store} = createHarness();

  assert.equal(store.read('/work'), null);
});

test('tab layout store 原子写入并按原样读回', () => {
  const {store, layoutPath, projectDir} = createHarness();
  const input = {
    cwd: '/work',
    activeIndex: 1,
    entries: [
      {cwd: '/work', sessionId: 'session-1', title: '会话一'},
      {cwd: '/other', sessionId: null, title: null}
    ]
  };

  store.write(input);
  assert.deepEqual(store.read('/work'), {schemaVersion: 1, ...input});
  // 文件落在项目分区里，且临时文件不残留：下次启动只能读到替换后的完整布局。
  assert.equal(fs.existsSync(layoutPath), true);
  assert.deepEqual(fs.readdirSync(projectDir).filter((name) => name.includes('.tmp')), []);
});

test('tab layout store 对损坏、版本不符与顶层非法的内容返回 null', () => {
  const {store, writeRaw} = createHarness();

  writeRaw('{bad json');
  assert.equal(store.read('/work'), null);

  writeRaw(JSON.stringify({schemaVersion: 2, cwd: '/work', activeIndex: 0, entries: []}));
  assert.equal(store.read('/work'), null);

  writeRaw(JSON.stringify({schemaVersion: 1, cwd: '', activeIndex: 0, entries: []}));
  assert.equal(store.read('/work'), null);

  writeRaw(JSON.stringify({schemaVersion: 1, cwd: '/work', activeIndex: 'one', entries: []}));
  assert.equal(store.read('/work'), null);

  // 非整数下标不被悄悄截断：整份布局作废，范围夹取留给恢复计划。
  writeRaw(JSON.stringify({schemaVersion: 1, cwd: '/work', activeIndex: 1.5, entries: []}));
  assert.equal(store.read('/work'), null);

  writeRaw(JSON.stringify({schemaVersion: 1, cwd: '/work', activeIndex: 0, entries: {}}));
  assert.equal(store.read('/work'), null);
});

test('tab layout store 只丢弃非法条目，保留其余条目', () => {
  const {store, writeRaw} = createHarness();

  writeRaw(JSON.stringify({
    schemaVersion: 1,
    cwd: '/work',
    activeIndex: 0,
    entries: [
      {cwd: '/work', sessionId: 'session-1', title: '会话一'},
      {cwd: '', sessionId: 'session-2', title: null},
      {cwd: '/work', sessionId: 42, title: null},
      {cwd: '/work', sessionId: null, title: 7},
      'not-an-object',
      {cwd: '/other', sessionId: null, title: null}
    ]
  }));

  assert.deepEqual(store.read('/work'), {
    schemaVersion: 1,
    cwd: '/work',
    activeIndex: 0,
    entries: [
      {cwd: '/work', sessionId: 'session-1', title: '会话一'},
      {cwd: '/other', sessionId: null, title: null}
    ]
  });
});

test('tab layout store 写盘失败静默丢弃，不抛错', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-tab-layout-blocked-'));
  const blockedDir = path.join(rootDir, 'blocked');
  // 项目分区被一个普通文件占位：mkdir 必然失败，写入只能报失败而不是把异常抛给调用方。
  fs.writeFileSync(blockedDir, 'not a directory');
  const store = createTabLayoutStore({
    getProjectDir: () => blockedDir,
    getSessionFilePath: () => path.join(blockedDir, 'session-1.jsonl')
  });

  assert.doesNotThrow(() => store.write({cwd: '/work', activeIndex: 0, entries: []}));
  assert.equal(store.read('/work'), null);
});

test('tab layout store 的会话存在性只看 journal 文件本身', () => {
  const {store, createSession} = createHarness();

  assert.equal(store.sessionExists('/work', 'session-1'), false);
  createSession('session-1');
  assert.equal(store.sessionExists('/work', 'session-1'), true);
  assert.equal(store.sessionExists('/work', 'session-2'), false);
});
