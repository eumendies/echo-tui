const assert = require('node:assert/strict');
const test = require('node:test');

const {PromptsCommandHandler} = require('../../src/commands/prompts-command-handler');
const {INPUT_EVENTS} = require('../../src/input/event-types');

const SAVE_FOCUS = 3;
const DELETE_FOCUS = 4;

function createPrompt(name, body = '正文', description) {
  return {
    name,
    ...(description === undefined ? {} : {description}),
    body,
    createdAt: '2026-12-08T01:00:00.000Z',
    updatedAt: '2026-12-08T01:00:00.000Z'
  };
}

/**
 * 用内存列表模拟存储端口：保存与删除都按真实语义改变列表，
 * 这样测试断言的是 handler 的层级与焦点，而不是某一版桩的返回形状。
 */
function createHost(options = {}) {
  const calls = {removed: [], saved: []};
  let prompts = (options.prompts || []).map((prompt) => ({...prompt}));
  let activeSession = null;
  const snapshot = () => prompts.map((prompt) => ({...prompt}));

  const host = {
    prompts: {
      list() {
        return options.listError ? {ok: false, error: options.listError} : {ok: true, prompts: snapshot()};
      },
      listDescriptors() {
        return snapshot().map((prompt) => ({name: prompt.name, description: prompt.description || ''}));
      },
      save(input) {
        calls.saved.push(input);

        if (options.saveError) {
          return {
            ok: false,
            error: options.saveError.message,
            ...(options.saveError.field ? {field: options.saveError.field} : {})
          };
        }

        const index = input.previousName === undefined
          ? -1
          : prompts.findIndex((prompt) => prompt.name === input.previousName);

        if (prompts.some((prompt, promptIndex) => prompt.name === input.name && promptIndex !== index)) {
          return {ok: false, error: `/${input.name} 已被另一条预设占用`, field: 'name'};
        }

        const entry = createPrompt(input.name, input.body, input.description);
        prompts = index >= 0
          ? prompts.map((prompt, promptIndex) => promptIndex === index ? entry : prompt)
          : [...prompts, entry];
        return {ok: true, prompts: snapshot()};
      },
      remove(name) {
        calls.removed.push(name);

        if (options.removeError) {
          return {ok: false, error: options.removeError};
        }

        prompts = prompts.filter((prompt) => prompt.name !== name);
        return {ok: true, prompts: snapshot()};
      },
      createSubmission() {
        return {ok: false, reason: 'missing'};
      }
    },
    skills: {
      createSkillInvocation() {
        return {ok: false, reason: 'missing', message: ''};
      },
      listSkills() {
        return (options.skills || []).map((name) => ({
          name,
          description: '',
          sourceKind: 'user',
          sourcePath: '',
          enabled: true
        }));
      },
      listEnabledSkillDescriptors() {
        return [];
      },
      saveSkillStates() {
        return undefined;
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
    },
    ui: {
      render() {
        return undefined;
      }
    }
  };

  return {calls, host};
}

function press(handler, host, event) {
  const session = host.session.getActive();
  assert.ok(session, 'expected an active command session');
  handler.handleEvent(session, event, host);
  return host.session.getActive();
}

function openPrompts(handler, host) {
  handler.start('/prompts', host);
  return host.session.getActive();
}

/** 把焦点移到指定表单行；越界或方向错误会立即失败，避免测试静默停在别处。 */
function focusForm(handler, host, target) {
  let session = host.session.getActive();

  for (let step = 0; step <= DELETE_FOCUS + 1; step += 1) {
    const current = session.surface.draft.focusIndex;

    if (current === target) {
      return session;
    }

    session = press(handler, host, {type: current < target ? INPUT_EVENTS.MOVE_DOWN : INPUT_EVENTS.MOVE_UP});
  }

  assert.fail(`could not focus form row ${target}`);
}

/** 进入字段编辑、可选地清空原值、写入新值并应用。 */
function setField(handler, host, fieldIndex, value, options = {}) {
  focusForm(handler, host, fieldIndex);
  press(handler, host, {type: INPUT_EVENTS.SUBMIT});

  if (options.replace) {
    press(handler, host, {type: INPUT_EVENTS.DELETE_TO_LINE_START});
  }

  if (value !== '') {
    press(handler, host, {type: INPUT_EVENTS.TEXT, value});
  }

  return press(handler, host, {type: INPUT_EVENTS.SUBMIT});
}

function saveForm(handler, host) {
  focusForm(handler, host, SAVE_FOCUS);
  return press(handler, host, {type: INPUT_EVENTS.SUBMIT});
}

function openForm(handler, host, index) {
  let session = host.session.getActive();

  for (let step = 0; step < index; step += 1) {
    session = press(handler, host, {type: INPUT_EVENTS.MOVE_DOWN});
  }

  return press(handler, host, {type: INPUT_EVENTS.SUBMIT});
}

test('/prompts 只匹配命令名本身，带参数不命中', () => {
  const handler = new PromptsCommandHandler();

  assert.equal(handler.match('/prompts'), true);
  assert.equal(handler.match('/prompts   '), true);
  assert.equal(handler.match('/prompts foo'), false);
  assert.equal(handler.match('/promptsx'), false);
});

test('空列表直接进入新建并保存明细，保存后返回列表并聚焦该条目', () => {
  const {calls, host} = createHost();
  const handler = new PromptsCommandHandler();
  let session = openPrompts(handler, host);

  assert.equal(session.surface.kind, 'prompts');
  assert.equal(session.surface.mode, 'list');
  assert.deepEqual(session.surface.prompts, []);
  assert.equal(session.surface.selectedIndex, 0);
  assert.equal(session.surface.confirmIndex, 0);

  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  assert.equal(session.surface.mode, 'edit');
  assert.equal(session.surface.title, '新增预设');
  assert.equal(session.surface.draft.focusIndex, 0);

  session = setField(handler, host, 0, 'pr-notes');
  assert.equal(session.surface.draft.name, 'pr-notes');
  assert.equal(session.surface.draft.editField, undefined);

  session = setField(handler, host, 1, '生成 PR 说明');
  assert.equal(session.surface.draft.description, '生成 PR 说明');

  session = focusForm(handler, host, 2);
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  press(handler, host, {type: INPUT_EVENTS.TEXT, value: '第一段'});
  press(handler, host, {type: INPUT_EVENTS.INSERT_NEWLINE});
  session = press(handler, host, {type: INPUT_EVENTS.TEXT, value: '第二段'});
  assert.equal(session.surface.draft.editText, '第一段\n第二段');
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  assert.equal(session.surface.draft.body, '第一段\n第二段');

  session = saveForm(handler, host);

  assert.deepEqual(calls.saved, [{name: 'pr-notes', description: '生成 PR 说明', body: '第一段\n第二段'}]);
  assert.equal(session.surface.mode, 'list');
  assert.equal(session.surface.selectedIndex, 0);
  assert.deepEqual(session.surface.prompts, [{name: 'pr-notes', description: '生成 PR 说明', body: '第一段\n第二段'}]);
  assert.equal(session.surface.notice, '已保存 · 输入 /pr-notes 调用');
});

test('单行字段忽略换行键，Esc 丢弃字段编辑但保留其它字段', () => {
  const {host} = createHost();
  const handler = new PromptsCommandHandler();
  openPrompts(handler, host);
  openForm(handler, host, 0);

  let session = focusForm(handler, host, 0);
  press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  press(handler, host, {type: INPUT_EVENTS.TEXT, value: 'alpha'});
  press(handler, host, {type: INPUT_EVENTS.INSERT_NEWLINE});
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  assert.equal(session.surface.draft.name, 'alpha');

  setField(handler, host, 1, '会被丢弃');
  press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  press(handler, host, {type: INPUT_EVENTS.TEXT, value: '放弃这个字段'});
  session = press(handler, host, {type: INPUT_EVENTS.ESCAPE});

  assert.equal(session.surface.draft.description, '会被丢弃');
  assert.equal(session.surface.draft.editField, undefined);
  assert.equal(session.surface.draft.name, 'alpha');
});

test('手工编辑进文件的控制序列在进入编辑器时被清除，光标索引因此与渲染一致', () => {
  const {host} = createHost({
    prompts: [createPrompt('alpha', '正文\u001b]0;pwned\u0007继续', '说明\u001b[2J')]
  });
  const handler = new PromptsCommandHandler();
  openPrompts(handler, host);

  let session = openForm(handler, host, 0);
  // 草稿本身仍保留用户的原始内容，只有终端投影与编辑器读清洗后的文本。
  assert.equal(session.surface.draft.description, '说明\u001b[2J');

  session = focusForm(handler, host, 1);
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  // 被删掉的是 ESC 本身；它后面的 `[2J` 只是普通可见字符，不再构成控制指令。
  assert.equal(session.surface.draft.editText, '说明[2J');

  session = press(handler, host, {type: INPUT_EVENTS.ESCAPE});
  session = focusForm(handler, host, 2);
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  assert.equal(session.surface.draft.editText, '正文]0;pwned继续');
});

test('校验顺序为名称 → 描述 → 正文，失败时焦点落到出错字段且不清空草稿', () => {
  const {calls, host} = createHost();
  const handler = new PromptsCommandHandler(() => ['review']);
  openPrompts(handler, host);
  openForm(handler, host, 0);

  let session = saveForm(handler, host);
  assert.equal(session.surface.error, '请填写调用命令');
  assert.equal(session.surface.errorField, 'name');
  assert.equal(session.surface.draft.focusIndex, 0);

  session = setField(handler, host, 0, 'Release Notes');
  session = saveForm(handler, host);
  assert.equal(session.surface.error, '调用命令仅限小写字母、数字和单个连字符');
  assert.equal(session.surface.draft.name, 'Release Notes');

  session = setField(handler, host, 0, 'review', {replace: true});
  session = saveForm(handler, host);
  assert.equal(session.surface.error, '/review 已被内置命令占用');
  assert.equal(session.surface.errorField, 'name');

  session = setField(handler, host, 0, 'notes', {replace: true});
  session = saveForm(handler, host);
  assert.equal(session.surface.error, '请填写正文');
  assert.equal(session.surface.errorField, 'body');
  assert.equal(session.surface.draft.focusIndex, 2);
  assert.equal(session.surface.draft.name, 'notes');
  assert.deepEqual(calls.saved, []);
});

test('与当前 skill 重名和与既有预设重名都拒绝保存，两条文案可区分', () => {
  const {calls, host} = createHost({
    prompts: [createPrompt('alpha', 'A')],
    skills: ['code-review']
  });
  const handler = new PromptsCommandHandler();
  openPrompts(handler, host);

  // 列表下标 1 是末尾的新增入口。
  let session = openForm(handler, host, 1);
  assert.equal(session.surface.editingName, undefined);
  setField(handler, host, 0, 'code-review');
  setField(handler, host, 2, '正文');
  session = saveForm(handler, host);
  assert.equal(session.surface.error, '/code-review 已被 skill 占用');
  assert.equal(session.surface.errorField, 'name');

  session = setField(handler, host, 0, 'alpha', {replace: true});
  session = saveForm(handler, host);
  assert.equal(session.surface.error, '/alpha 已被另一条预设占用');
  assert.deepEqual(session.surface.prompts.map((prompt) => prompt.name), ['alpha']);
  assert.equal(calls.removed.length, 0);
});

test('改名保存提示旧名不再可用，并保持数组位置', () => {
  const {host} = createHost({prompts: [createPrompt('alpha', 'A'), createPrompt('beta', 'B')]});
  const handler = new PromptsCommandHandler();
  openPrompts(handler, host);

  let session = openForm(handler, host, 0);
  assert.equal(session.surface.title, '编辑预设');
  assert.equal(session.surface.editingName, 'alpha');
  setField(handler, host, 0, 'gamma', {replace: true});
  session = saveForm(handler, host);

  assert.equal(session.surface.mode, 'list');
  assert.equal(session.surface.notice, '已保存 /gamma · /alpha 不再可用');
  assert.deepEqual(session.surface.prompts.map((prompt) => prompt.name), ['gamma', 'beta']);
  assert.equal(session.surface.selectedIndex, 0);
});

test('删除确认默认焦点在取消，确认后回退到邻居；删掉末条落到新增入口', () => {
  const {calls, host} = createHost({
    prompts: [createPrompt('alpha', 'A'), createPrompt('beta', 'B')]
  });
  const handler = new PromptsCommandHandler();
  openPrompts(handler, host);

  let session = openForm(handler, host, 0);
  focusForm(handler, host, DELETE_FOCUS);
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});

  assert.equal(session.surface.mode, 'deleteConfirm');
  assert.equal(session.surface.title, '删除预设');
  assert.equal(session.surface.editingName, 'alpha');
  assert.equal(session.surface.confirmIndex, 0);

  session = press(handler, host, {type: INPUT_EVENTS.ESCAPE});
  assert.equal(session.surface.mode, 'edit');
  assert.equal(session.surface.draft.name, 'alpha');

  // 默认焦点在「取消」：Enter 激活当前选项，语义与 Esc 一致，草稿仍保留。
  press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  assert.equal(session.surface.mode, 'edit');
  assert.equal(session.surface.draft.name, 'alpha');
  assert.equal(session.surface.confirmIndex, 0);

  press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  session = press(handler, host, {type: INPUT_EVENTS.MOVE_DOWN});
  assert.equal(session.surface.confirmIndex, 1);
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});

  assert.deepEqual(calls.removed, ['alpha']);
  assert.equal(session.surface.mode, 'list');
  assert.deepEqual(session.surface.prompts.map((prompt) => prompt.name), ['beta']);
  assert.equal(session.surface.selectedIndex, 0);
  assert.equal(session.surface.notice, '已删除 /alpha');

  session = openForm(handler, host, 0);
  focusForm(handler, host, DELETE_FOCUS);
  press(handler, host, {type: INPUT_EVENTS.SUBMIT});
  press(handler, host, {type: INPUT_EVENTS.MOVE_DOWN});
  session = press(handler, host, {type: INPUT_EVENTS.SUBMIT});

  assert.deepEqual(session.surface.prompts, []);
  assert.equal(session.surface.selectedIndex, 0);
  assert.equal(session.surface.mode, 'list');
});

test('列表层上下移动覆盖到新增入口，Esc 关闭面板', () => {
  const {host} = createHost({prompts: [createPrompt('alpha')]});
  const handler = new PromptsCommandHandler();
  openPrompts(handler, host);

  let session = press(handler, host, {type: INPUT_EVENTS.MOVE_DOWN});
  assert.equal(session.surface.selectedIndex, 1);
  session = press(handler, host, {type: INPUT_EVENTS.MOVE_DOWN});
  assert.equal(session.surface.selectedIndex, 1);
  session = press(handler, host, {type: INPUT_EVENTS.MOVE_UP});
  assert.equal(session.surface.selectedIndex, 0);
  press(handler, host, {type: INPUT_EVENTS.ESCAPE});
  assert.equal(host.session.getActive(), null);
});

test('读取失败时列出错误且不假装空列表；写盘失败保留草稿与错误', () => {
  const failing = createHost({listError: '预设文件版本必须是 1'});
  const handler = new PromptsCommandHandler();
  let session = openPrompts(handler, failing.host);

  assert.deepEqual(session.surface.prompts, []);
  assert.equal(session.surface.error, '预设文件版本必须是 1');

  const saveFailing = createHost({saveError: {message: '无法保存预设文件：ENOSPC'}});
  session = openPrompts(handler, saveFailing.host);
  session = press(handler, saveFailing.host, {type: INPUT_EVENTS.SUBMIT});
  setField(handler, saveFailing.host, 0, 'alpha');
  setField(handler, saveFailing.host, 1, '描述');
  setField(handler, saveFailing.host, 2, '正文');
  session = saveForm(handler, saveFailing.host);

  assert.equal(session.surface.mode, 'edit');
  assert.equal(session.surface.error, '无法保存预设文件：ENOSPC');
  assert.equal(session.surface.draft.name, 'alpha');
  assert.equal(session.surface.draft.description, '描述');
  assert.equal(session.surface.draft.body, '正文');
});
