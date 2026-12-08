const assert = require('node:assert/strict');
const test = require('node:test');

const {
  PromptInvocationCommandHandler,
  parsePromptInvocationText
} = require('../../src/commands/prompt-invocation-command-handler');
const {INPUT_EVENTS} = require('../../src/input/event-types');

function createHost(submissions) {
  let activeSession = null;

  return {
    prompts: {
      createSubmission(name, argumentsText) {
        return submissions[name] || {ok: false, reason: 'missing'};
      }
    },
    session: {
      open(session) {
        activeSession = session;
      },
      update(patch) {
        activeSession = {...activeSession, ...patch};
      },
      close() {
        activeSession = null;
      },
      getActive() {
        return activeSession;
      }
    }
  };
}

test('parsePromptInvocationText 拆分命令名与参数，参数允许空白与换行', () => {
  assert.deepEqual(parsePromptInvocationText('/pr-notes'), {name: 'pr-notes', argumentsText: undefined});
  assert.deepEqual(parsePromptInvocationText('/pr-notes   '), {name: 'pr-notes', argumentsText: undefined});
  assert.deepEqual(parsePromptInvocationText('/pr-notes 这次只写风险'), {name: 'pr-notes', argumentsText: '这次只写风险'});
  assert.deepEqual(parsePromptInvocationText('/pr-notes 第一行\n第二行'), {name: 'pr-notes', argumentsText: '第一行\n第二行'});
  assert.equal(parsePromptInvocationText('pr-notes'), null);
  assert.equal(parsePromptInvocationText('/'), null);
  assert.equal(parsePromptInvocationText('/a/b'), null);
});

test('match 只在名称确实存在时命中，避免吞掉排在后面的 skill fallback', () => {
  const handler = new PromptInvocationCommandHandler(() => ['pr-notes']);

  assert.equal(handler.match('/pr-notes'), true);
  assert.equal(handler.match('/pr-notes 补充'), true);
  assert.equal(handler.match('/unknown'), false);
  // 名字前缀不是命中：只有完整命令名才算同一个预设。
  assert.equal(handler.match('/pr'), false);
});

test('命中预设时返回 user message 提交结果并保留原始命令文本', () => {
  const handler = new PromptInvocationCommandHandler(() => ['pr-notes']);
  const host = createHost({
    'pr-notes': {
      ok: true,
      text: '根据当前改动生成 PR 说明。\n\n这次只写风险',
      metadata: {promptInvocation: {name: 'pr-notes', argumentsText: '这次只写风险'}}
    }
  });

  const result = handler.start('/pr-notes 这次只写风险', host);

  assert.deepEqual(result, {
    kind: 'submit_user_message',
    text: '根据当前改动生成 PR 说明。\n\n这次只写风险',
    displayText: '/pr-notes 这次只写风险',
    metadata: {promptInvocation: {name: 'pr-notes', argumentsText: '这次只写风险'}}
  });
  assert.equal(host.session.getActive(), null);
});

test('名称消失时按未命中交还既有路由，存储不可读时展示原因', () => {
  const handler = new PromptInvocationCommandHandler(() => ['pr-notes']);
  const missingHost = createHost({});

  assert.deepEqual(handler.start('/pr-notes', missingHost), {kind: 'not_matched'});
  assert.equal(missingHost.session.getActive(), null);

  const failingHost = createHost({'pr-notes': {ok: false, reason: 'failed', message: '无法读取预设文件：EACCES'}});
  const result = handler.start('/pr-notes', failingHost);

  assert.deepEqual(result, {kind: 'handled'});
  const session = failingHost.session.getActive();
  assert.equal(session.surface.kind, 'info');
  assert.equal(session.surface.title, '/pr-notes');
  assert.deepEqual(session.surface.lines, ['无法读取预设文件：EACCES']);

  // 错误面板没有自己的层级，Esc 必须由该 handler 消费，否则用户会被只读提示卡住。
  handler.handleEvent(session, {type: INPUT_EVENTS.ESCAPE}, failingHost);
  assert.equal(failingHost.session.getActive(), null);
});
