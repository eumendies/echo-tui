const test = require('node:test');
const assert = require('node:assert/strict');

const { createTranscriptCommandPort } = require('../../src/app/command/transcript-command-ports');

/**
 * 装配 transcript 端口的最小人造上下文：只覆盖 `loadSession` 走到的两个方法，
 * 断言的是去重顺序——先问归属，命中就不再重放 journal。
 */
function createPort(options = {}) {
  const calls = [];
  const port = createTranscriptCommandPort({
    appContext: {
      clearContextUsage: () => calls.push('clear-usage'),
      loadTranscriptSession: (sessionId) => {
        calls.push(`load:${sessionId}`);
        return options.loadResult !== false;
      }
    },
    claimSession: options.claimSession,
    renderRecords: () => calls.push('records'),
    renderResizeRecovery: () => calls.push('recovery')
  });

  return { calls, port };
}

test('已打开的 session 由去重入口接管，不会加载第二份', () => {
  const { calls, port } = createPort({ claimSession: (sessionId) => {
    calls.push(`claim:${sessionId}`);
    return true;
  } });

  // 结局必须与「加载失败」区分开：调用方不能把切焦点报成错误。
  assert.equal(port.loadSession('session-a'), 'claimed');
  // 命中去重时不重放 journal，也不重建视图。
  assert.deepEqual(calls, ['claim:session-a']);
});

test('未打开的 session 照常加载并清空用量', () => {
  const { calls, port } = createPort({ claimSession: (sessionId) => {
    calls.push(`claim:${sessionId}`);
    return false;
  } });

  assert.equal(port.loadSession('session-b'), 'loaded');
  assert.deepEqual(calls, ['claim:session-b', 'load:session-b', 'clear-usage', 'recovery']);
});

test('加载失败只回报失败，不刷新用量与视图', () => {
  const { calls, port } = createPort({ loadResult: false });

  assert.equal(port.loadSession('session-c'), 'failed');
  assert.deepEqual(calls, ['load:session-c']);
});
