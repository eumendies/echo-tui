const test = require('node:test');
const assert = require('node:assert/strict');

const { createTranscriptCommandPort } = require('../../src/app/command/transcript-command-ports');

/** 只关心删除分支：其余依赖给出最小替身，删除本身记录被调用的 sessionId。 */
function createHarness(options = {}) {
  const deleted = [];

  return {
    deleted,
    port: createTranscriptCommandPort({
      appContext: {
        backgroundTasks: null,
        clearContextUsage() {},
        clearTranscriptRecords() {},
        deleteTranscriptSession(sessionId) {
          deleted.push(sessionId);
          return { ok: true, sessionId };
        },
        transcriptContext: {}
      },
      ...options,
      renderRecords() {},
      renderResizeRecovery() {}
    })
  };
}

test('删除被其他标签持有的会话会被拒绝，且不触碰 journal', () => {
  const { deleted, port } = createHarness({ isSessionHeldByOther: (sessionId) => sessionId === 'held-session' });

  // 被持有：直接返回 in-use，删除路径完全不进入存储。
  assert.deepEqual(port.deleteSession('held-session'), { ok: false, reason: 'in-use' });
  assert.deepEqual(deleted, []);

  // 未被持有：照常删除。
  assert.deepEqual(port.deleteSession('free-session'), { ok: true, sessionId: 'free-session' });
  assert.deepEqual(deleted, ['free-session']);
});

test('没有归属判定时删除保持原样', () => {
  const { deleted, port } = createHarness();

  assert.deepEqual(port.deleteSession('any'), { ok: true, sessionId: 'any' });
  assert.deepEqual(deleted, ['any']);
});
