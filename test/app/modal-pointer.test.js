const assert = require('node:assert/strict');
const test = require('node:test');

const {UserQuestionPrompt} = require('../../src/app/ui-controller/user-question-prompt');
const {ToolApprovalPrompt} = require('../../src/app/ui-controller/tool-approval-prompt');

const call = {callId: 'call-1', toolName: 'apply_patch', argumentsText: '{}'};

test('UserQuestionPrompt mouse option handling confirms single choice and only toggles multi choice', async () => {
  const single = new UserQuestionPrompt(() => {});
  const singleResult = single.request(call, {
    questions: [{question: '选择', multiSelect: false, options: [{label: 'A'}, {label: 'B'}]}]
  });

  assert.equal(single.handlePointer({kind: 'command', target: {kind: 'choice_option', index: 1, inlineInput: false}}, 'hover'), true);
  assert.equal(single.getView().focusedIndex, 1);
  single.handlePointer({kind: 'command', target: {kind: 'choice_option', index: 1, inlineInput: false}}, 'activate');
  assert.match((await singleResult).text, /"selected":"B"/);

  const multi = new UserQuestionPrompt(() => {});
  const multiResult = multi.request(call, {
    questions: [{question: '选择', multiSelect: true, options: [{label: 'A'}, {label: 'B'}]}]
  });
  multi.handlePointer({kind: 'command', target: {kind: 'choice_option', index: 1, inlineInput: false}}, 'activate');
  const multiSurface = multi.getView();
  assert.equal(multiSurface.options[1].checked, true);
  assert.equal(multi.isActive(), true);
  multi.cancelActiveRequest();
  await multiResult;
});

test('UserQuestionPrompt and ToolApprovalPrompt keep inline input clicks as focus-only actions', async () => {
  const question = new UserQuestionPrompt(() => {});
  const questionResult = question.request(call, {
    questions: [{question: '填写', multiSelect: false, options: [{label: 'A'}]}]
  });
  question.handlePointer({kind: 'command', target: {kind: 'choice_option', index: 1, inlineInput: true}}, 'activate');
  assert.equal(question.isActive(), true);
  assert.equal(question.getView().focusedIndex, 1);
  question.cancelActiveRequest();
  await questionResult;

  const approval = new ToolApprovalPrompt(() => {});
  const approvalResult = approval.request(call);
  const feedbackIndex = approval.getView().options.findIndex((option) => option.inlineInput);
  assert.equal(approval.handlePointer({kind: 'composer', control: 'model'}, 'activate'), false);
  assert.equal(approval.handlePointer({kind: 'command', target: {kind: 'choice_option', index: 99, inlineInput: false}}, 'activate'), false);
  approval.handlePointer({kind: 'command', target: {kind: 'choice_option', index: 0, inlineInput: true}}, 'activate');
  assert.equal(approval.isActive(), true);
  approval.handlePointer({kind: 'command', target: {kind: 'choice_option', index: feedbackIndex, inlineInput: true}}, 'activate');
  assert.equal(approval.isActive(), true);
  assert.equal(approval.getView().focusedIndex, feedbackIndex);
  approval.handlePointer({kind: 'command', target: {kind: 'choice_option', index: feedbackIndex, inlineInput: false}}, 'activate');
  assert.equal(approval.isActive(), true);
  approval.handlePointer({kind: 'command', target: {kind: 'choice_option', index: 0, inlineInput: false}}, 'activate');
  assert.deepEqual(await approvalResult, {kind: 'allow_once'});
});

test('UserQuestionPrompt routes question tabs through its semantic pointer entry', async () => {
  const question = new UserQuestionPrompt(() => {});
  const result = question.request(call, {questions: [
    {question: '第一题', options: [{label: 'A'}]},
    {question: '第二题', options: [{label: 'B'}]}
  ]});
  assert.equal(question.handlePointer({kind: 'command', target: {kind: 'choice_tab', index: 1}}, 'activate'), true);
  assert.equal(question.getView().activeTabIndex, 1);
  assert.equal(question.getView().message, '第二题');
  assert.equal(question.isActive(), true);
  question.cancelActiveRequest();
  await result;
});
