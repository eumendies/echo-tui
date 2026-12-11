const test = require('node:test');
const assert = require('node:assert/strict');

const {createComposer} = require('../../src/input/composer');
const {ActiveInputResolver} = require('../../src/app/active-input-resolver');
const {AutoUpdateController} = require('../../src/app/ui-controller/auto-update-controller');
const {FilePickerController} = require('../../src/app/ui-controller/file-picker-controller');
const {ToolApprovalPrompt} = require('../../src/app/ui-controller/tool-approval-prompt');
const {UserQuestionPrompt} = require('../../src/app/ui-controller/user-question-prompt');
const {NoticePopoverController} = require('../../src/app/fullscreen/ui-controller/notice-popover-controller');
const {ContextPopoverController} = require('../../src/app/fullscreen/ui-controller/context-popover-controller');
const {StatusLinePopoverController} = require('../../src/app/fullscreen/ui-controller/status-line-popover-controller');
const {SessionPickerController} = require('../../src/app/fullscreen/ui-controller/session-picker-controller');
const {DirPickerController} = require('../../src/app/fullscreen/ui-controller/dir-picker-controller');
const {SubagentViewController} = require('../../src/app/ui-controller/subagent-view-controller');

function createControllers() {
  return [
    new UserQuestionPrompt(() => {}),
    new ToolApprovalPrompt(() => {}),
    new FilePickerController(createComposer(''), {cwd: () => process.cwd(), onChange() {}, viewPort: {}}),
    new AutoUpdateController({
      applyUpdate: async () => 0, canPresent: () => true,
      checkUpdate: async () => ({status: 'disabled'}), exit() {}, persistIgnoredVersion() {}, render() {}, shutdown: async () => {}
    })
  ];
}

function createOtherControllers() {
  return [
    new SubagentViewController({getRecords: () => [], getActivity: () => null, hasActiveRuns: () => false, repaint() {}}),
    new StatusLinePopoverController({modelContext: {}, onChange() {}, onError() {}}),
    new ContextPopoverController({getUsage: () => null, onChange() {}}),
    new SessionPickerController({candidates: () => [], currentSessionId: () => null, onSwitch() {}, onNewSession() {}, onChange() {}}),
    new DirPickerController({workspace: () => ({}), switchTo: () => ({ok: true, cwd: '', changed: false, migrated: false}), onChange() {}, onNotice() {}}),
    new NoticePopoverController({getSessionGeneration: () => 1, onChange() {}})
  ];
}

test('同一会话的控制器身份非空、稳定且不冲突', () => {
  const controllers = [...createControllers(), ...createOtherControllers()];
  const sameKinds = [...createControllers(), ...createOtherControllers()];
  const identities = controllers.map((controller) => controller.id);
  assert.ok(identities.every((id) => typeof id === 'string' && id.trim() !== ''));
  assert.equal(new Set(identities).size, identities.length);
  assert.deepEqual(identities, controllers.map((controller) => controller.id));
  assert.deepEqual(identities, sameKinds.map((controller) => controller.id));
});

test('四类共享提示直接提供稳定身份、surface 视图和独立 modal 分类', () => {
  const controllers = createControllers();
  for (const controller of controllers) {
    assert.equal(controller.isModal, true);
    assert.equal(controller.isActive(), false);
    assert.equal(controller.getView(), null);
    assert.equal(typeof controller.handleEvent, 'function');
  }
  assert.equal(controllers[0].handleWheel, undefined);
  assert.equal(controllers[3].handlePointer, undefined);
  assert.equal(controllers[3].handleWheel, undefined);
});

test('活动提示本身成为输入赢家，视图与指针动作共享同一份状态', async () => {
  const [question, approval, picker, update] = createControllers();
  const identity = question.id;
  const pending = question.request({callId: 'question', toolName: 'ask_user_questions', argumentsText: '{}'}, {
    questions: [{question: '请选择', options: [{label: 'A'}, {label: 'B'}]}]
  });
  assert.equal(question.id, identity);
  const resolver = new ActiveInputResolver([question, approval, picker, update]);
  assert.strictEqual(resolver.resolve(), question);
  assert.strictEqual(resolver.getPointerConsumer(), question);
  assert.equal(resolver.getSurface('main').message, '请选择');
  question.handlePointer({kind: 'command', target: {kind: 'choice_option', index: 1, inlineInput: false}}, 'activate');
  assert.match((await pending).text, /"selected":"B"/);
  assert.equal(question.id, identity);
  assert.equal(resolver.resolve(), null);
});

test('通知与只读卡片不伪造没有的输入能力', () => {
  const notice = new NoticePopoverController({getSessionGeneration: () => 1, onChange() {}});
  const context = new ContextPopoverController({getUsage: () => null, onChange() {}});
  assert.equal(typeof notice.getView, 'function');
  assert.equal(typeof notice.handlePointer, 'function');
  assert.equal(notice.handleEvent, undefined);
  assert.equal(notice.isActive, undefined);
  assert.equal(notice.handleWheel, undefined);
  assert.equal(context.isModal, undefined);
  assert.equal(context.handleWheel, undefined);
});
