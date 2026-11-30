const assert = require('node:assert/strict');
const test = require('node:test');

const {ToolApprovalPrompt} = require('../../src/app/modal/tool-approval-prompt');

const FEEDBACK_PLACEHOLDER = 'Type instruction for the model...';

function createPrompt(cwd = '/demo/echo-tui') {
  return new ToolApprovalPrompt(() => {}, {
    getCwd: () => cwd,
    getSessionId: () => null,
    store: {read: () => ({kind: 'missing'}), write: () => {}, remove: () => {}}
  });
}

const bashCall = {
  callId: 'call-1',
  toolName: 'run_bash_command',
  argumentsText: JSON.stringify({command: 'npm run typecheck'})
};

test('tool approval projects the permission surface variant and display fields', async () => {
  const prompt = createPrompt();
  const decision = prompt.request(bashCall, {preview: 'npm run typecheck', previewTitle: 'command'});
  const surface = prompt.getSurface();

  assert.equal(surface.kind, 'choice');
  assert.equal(surface.variant, 'permission-surface');
  assert.equal(surface.message, 'npm run typecheck');
  assert.equal(surface.messageMeta, '/demo/echo-tui');
  assert.equal(surface.messageSyntax, 'shell');
  assert.equal(surface.title, 'PERMISSION');
  assert.equal(surface.focusedIndex, 0);
  assert.deepEqual(surface.options.map((option) => option.label), [
    'Allow once',
    'Allow this command for this session',
    'Allow all tools for this session',
    'Deny',
    'Tell model what to do'
  ]);
  assert.equal(surface.options[4].inlineInput.placeholder, FEEDBACK_PLACEHOLDER);
  assert.equal(surface.options[4].inlineInput.displayPlaceholder, '输入给模型的修改建议');

  prompt.handleEvent({type: 'escape'});
  assert.deepEqual(await decision, {kind: 'deny'});
});

test('tool approval only marks bash previews as shell commands', async () => {
  const prompt = createPrompt('/demo/other');
  const decision = prompt.request(
    {callId: 'call-2', toolName: 'apply_patch', argumentsText: '{}'},
    {preview: '*** Begin Patch\n*** Update File: a.ts', previewTitle: 'patch'}
  );
  const surface = prompt.getSurface();

  assert.equal(surface.variant, 'permission-surface');
  assert.equal(surface.messageMeta, '/demo/other');
  assert.equal(surface.messageSyntax, undefined);

  prompt.handleEvent({type: 'escape'});
  await decision;
});

test('tool approval without a preview keeps only the surface variant', async () => {
  const prompt = createPrompt();
  const decision = prompt.request({callId: 'call-3', toolName: 'list_mcp_resources', argumentsText: '{}'});
  const surface = prompt.getSurface();

  assert.equal(surface.variant, 'permission-surface');
  assert.equal(surface.message, undefined);
  assert.equal(surface.messageMeta, undefined);
  assert.equal(surface.messageSyntax, undefined);

  prompt.handleEvent({type: 'escape'});
  await decision;
});

test('subagent approvals show the request exec directory instead of the parent cwd', async () => {
  const prompt = createPrompt('/project');
  const decision = prompt.request(bashCall, {
    preview: 'rm output.log',
    origin: {kind: 'subagent', agentName: 'worker', runId: 'run-1', cwd: '/project/.echo/worktrees/w1/packages/app'}
  });
  const surface = prompt.getSurface();

  assert.equal(surface.messageMeta, '/project/.echo/worktrees/w1/packages/app');
  assert.equal(surface.title, 'PERMISSION');
  assert.equal(surface.source, 'WORKER');

  prompt.handleEvent({type: 'escape'});
  await decision;
});

test('subagent approvals without an exec directory omit the cwd instead of showing the parent path', async () => {
  const prompt = createPrompt('/project');
  const decision = prompt.request(bashCall, {
    preview: 'rm output.log',
    origin: {kind: 'subagent', agentName: 'worker', runId: 'run-2'}
  });
  const surface = prompt.getSurface();

  assert.equal(surface.message, 'rm output.log');
  assert.equal(surface.messageMeta, undefined);

  prompt.handleEvent({type: 'escape'});
  await decision;
});
