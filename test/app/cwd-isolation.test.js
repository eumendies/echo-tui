const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {AppContext} = require('../../src/app/state/app-context');
const {UserConfigContext} = require('../../src/config/user-config-context');
const {createTranscriptStore} = require('../../src/persistence/transcript-store');

const TERMINAL = {
  cleanup() {},
  getSize: () => ({columns: 80, rows: 24}),
  requestCursorPosition: () => false,
  writeSequence: () => false,
  setMouseTracking() {}
};

/**
 * 装配两个共用 store、各自 cwd 的 AppContext：正是多标签外壳的形态。
 * cwd 只属于实例，因此不需要 chdir 进程，也不必恢复现场。
 */
function createContexts(rootDir) {
  const transcriptStore = createTranscriptStore({rootDir: path.join(rootDir, 'sessions')});
  const userConfigContext = new UserConfigContext({configPath: path.join(rootDir, 'config.json')});
  const fromCwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'echo-tab-cwd-from-')));
  const toCwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'echo-tab-cwd-to-')));
  const create = (cwd) => new AppContext(TERMINAL, transcriptStore, cwd, 'v20.0.0', undefined, undefined, userConfigContext, null);

  return {fromCwd, toCwd, first: create(fromCwd), second: create(fromCwd), transcriptStore};
}

test('一个标签切换工作目录不影响其他标签与进程本身', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-tab-cwd-'));
  const processCwd = process.cwd();

  try {
    const {fromCwd, toCwd, first, second} = createContexts(rootDir);

    assert.deepEqual(first.switchCwd(toCwd), {ok: true, cwd: toCwd, changed: true, migrated: false});

    assert.equal(first.getCurrentCwd(), toCwd);
    assert.equal(second.getCurrentCwd(), fromCwd);
    assert.equal(process.cwd(), processCwd);
  } finally {
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
});

test('agent 运行取本标签的目录快照，而不是进程目录', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-tab-agent-cwd-'));

  try {
    const {toCwd, first, second} = createContexts(rootDir);
    first.switchCwd(toCwd);

    // 快照随 run 固定：工具根、system prompt 目录与 usage 分区都读这一个值。
    assert.equal(first.getAgentSession().cwd, toCwd);
    assert.notEqual(second.getAgentSession().cwd, toCwd);
  } finally {
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
});

test('迁移失败时该标签目录不变，其他标签更不受影响', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-tab-cwd-fail-'));

  try {
    const {fromCwd, toCwd, first, second} = createContexts(rootDir);
    first.transcriptContext.appendRecord({role: 'user', text: 'hello'});
    const sessionId = first.transcriptContext.getCurrentSessionId();
    // journal 在迁移前消失：迁移阶段失败，目录提交点根本没到。
    fs.rmSync(first.transcriptContext.transcriptStore.getSessionFilePath(fromCwd, sessionId));

    const result = first.switchCwd(toCwd);

    assert.equal(result.ok, false);
    assert.equal(first.getCurrentCwd(), fromCwd);
    assert.equal(second.getCurrentCwd(), fromCwd);
    assert.equal(first.transcriptContext.getCurrentSessionId(), sessionId);
  } finally {
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
});
