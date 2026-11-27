const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('createApp routes response-time commands and pending messages without replacing command surfaces', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-controller-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-response-time-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    assert.deepEqual(result, {
      configDeferred: true,
      configOpenedOnce: true,
      escapeKeptSecondTurn: true,
      helpStayedOpen: true,
      immediateHelp: true,
      pendingBeforeHelp: true,
      secondTurnUserText: 'queued ordinary',
      turnCount: 2
    });
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});


test('createApp isolates background main streaming while BTW owns the terminal projection', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-stream-owner-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-streaming-owner-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    assert.equal(result.commitsBeforeBtw, 1);
    assert.equal(result.commitsWhileBtw, 1);
    assert.match(result.restoredAssistant, /gamma/);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});


test('createApp suppresses timed footer redraws while a user question surface is open', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-question-timer-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-question-timed-render-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    assert.equal(result.composerTimedRenders > 0, true);
    assert.equal(result.rendersDuringQuestion, 0);
    assert.equal(result.rendersAfterCancel > 0, true);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('createApp selects the rendering backend from ui.renderMode', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-render-mode-'));

  try {
    const runScenario = (mode, tty = 'tty') => {
      const fixturePath = path.join(__dirname, 'fixtures/main-render-mode-scenario.js');
      const output = childProcess.execFileSync(process.execPath, [fixturePath, mode, tty], {
        cwd: path.resolve(__dirname, '../../..'),
        encoding: 'utf8',
        env: {...process.env, HOME: home},
        timeout: 15_000
      });
      return JSON.parse(output);
    };

    assert.deepEqual(runScenario('inline'), {backend: 'inline', setupFullscreen: false});
    assert.deepEqual(runScenario('fullscreen'), {backend: 'fullscreen', setupFullscreen: true});
    // stdin/stdout 任一不是 TTY 时退回 inline：不占用 alternate screen，也不把光标序列写进管道。
    assert.deepEqual(runScenario('fullscreen', 'nontty'), {backend: 'inline', setupFullscreen: false});
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('createApp gates UI mouse interaction by the saved setting and applies changes immediately', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-ui-mouse-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-ui-mouse-interaction-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    assert.equal(result.disabledEnabled, false);
    assert.equal(result.disabledRequests, 0);
    assert.equal(result.enabledInteractionId, 'user-question');
    assert.equal(result.enabledRequests > 0, true);
    assert.equal(result.disabledAfterEnable, true);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('createApp gates the session picker on the assistant loop and reuses the transcript port', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-session-picker-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-session-picker-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    // 运行中点击只提示，不打开浮层。
    assert.equal(result.duringTurn.opened, false);
    assert.match(result.duringTurn.notice, /正在生成回答/u);
    // 空闲点击打开会话列表，标题由快照给出。
    assert.equal(result.idle.opened, true);
    assert.equal(result.idle.title, '切换会话');
    // Enter 走组合根的切换事务：复用 transcript 端口的 loadSession，提交后浮层关闭。
    assert.equal(result.submittedSessionId, 'session-b');
    assert.equal(result.submitClosed, true);
    // 加载失败保持原会话并提示。
    assert.equal(result.failure.loadedLast, 'session-b');
    assert.match(result.failure.notice, /无法恢复该会话/u);
    assert.equal(result.failure.closed, true);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('createApp gates command pointer sessions, recovers calibration after resize, and disables tracking on close', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-command-pointer-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-command-pointer-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    assert.equal(result.disabledInteractionId, null);
    assert.equal(result.disabledCprRequests, 0);
    assert.equal(result.requestsBeforeHover > 0, true);
    assert.equal(result.requestsBeforeResize > result.requestsBeforeHover, true);
    assert.equal(result.destructiveFrames > 0, true);
    assert.equal(result.requestsAfterStaleCpr > result.requestsBeforeResize, true);
    assert.equal(result.trackingAfterClose, true);
    assert.equal(result.requestsBeforeClosedMouse, result.requestsAfterStaleCpr);
    assert.equal(result.effortInteractionId, null);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('createApp routes raw SGR wheel reports only to the right /copy preview', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-copy-wheel-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-command-pointer-scenario.js');
    const result = JSON.parse(childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    }));
    const wheel = result.copyWheel;

    // 初始选中项是最近一条消息，具体 id 由 transcript 生成，不作为契约。
    assert.equal(wheel.initialCopy.focus, 'list');
    assert.equal(wheel.initialCopy.previewScroll, 0);
    assert.match(wheel.initialCopy.selectedId, /^message-\d+$/u);
    assert.ok(wheel.requestsBeforeCopyCpr > result.requestsAfterStaleCpr);
    assert.equal(wheel.beforeCprScroll, 0);
    assert.equal(wheel.requestsAfterCopyCpr, wheel.requestsBeforeCopyCpr + 1);
    assert.equal(wheel.afterStaleCopyCprScroll, 0);
    assert.equal(wheel.rightScroll, 1);
    assert.equal(wheel.rightFocus, 'preview');
    assert.equal(wheel.selectedAfterListWheel, wheel.initialCopy.selectedId, '左栏滚轮不改变列表选中项');
    assert.equal(wheel.focusAfterListWheel, 'preview');
    assert.equal(wheel.scrollAfterListWheel, wheel.rightScroll);
    assert.equal(wheel.afterFreshWheel > wheel.afterStaleWheel, true);
    assert.equal(wheel.selectedIdsAfterWheel.length, 1);
    assert.equal(wheel.ownerIgnored, true);
    assert.equal(wheel.disabledScrollAfter, wheel.disabledScrollBefore);
    assert.equal(wheel.reenabledScroll, wheel.disabledScrollAfter + 1);
    assert.equal(wheel.requestsAfterCopyStaleCpr, wheel.requestsBeforeCopyResize + 1);
    assert.equal(wheel.afterStaleWheel, wheel.beforeFreshCprScroll);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('createApp destructively recovers when terminal rows expand to realign footer mouse calibration', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-resize-expansion-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-resize-expansion-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    assert.equal(result.destructiveAfter, result.destructiveBefore + 1);
    assert.equal(result.requestsAfterResize, result.requestsBeforeResize);
    assert.equal(result.requestsAfterStaleReply, result.requestsBeforeResize + 1);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('createApp persists an interrupted tool call as a paired result before the interrupt notice', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-interrupted-tool-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-interrupted-tool-pair-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    assert.deepEqual(result, {
      journalBatchRoles: ['user', 'tool_call,tool_result', 'local_notice'],
      journalInterruptedResultText: 'Tool execution was interrupted by the user before it returned a result.',
      noticeRenderedAfterPair: true,
      pairBatchRoles: ['tool_call', 'tool_result'],
      pendingAfterInterrupt: null,
      renderedInterruptedResultOk: false
    });
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('createApp defers the update request until the composer is empty and input is idle', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-update-gating-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-auto-update-gating-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 20_000
    });
    const result = JSON.parse(output);

    assert.deepEqual(result, {
      defaultFocus: 1,
      visibleAfterLater: false,
      visibleWhenIdle: true,
      visibleWhileComposerFilled: false,
      visibleWhileTyping: false
    });
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('createApp restores the terminal before applying an update and exits with the update result', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-update-apply-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-update-apply-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 20_000
    });
    const result = JSON.parse(output);

    assert.deepEqual(result.appliedUpdates, ['1.4.5']);
    assert.deepEqual(result.exitCodes, [0]);
    assert.equal(result.footerCleared, true);
    assert.equal(result.terminalCleanedUp, true);
    assert.match(result.autoUpdateOutput, /\n/);
    assert.equal(result.stdinListenersAttachedAtStart, true);
    assert.equal(result.resizeListenerAttachedAtStart, true);
    assert.equal(result.stdinDataListenersAfterUpdate, result.stdinDataListenersBefore);
    assert.equal(result.resizeListenersAfterUpdate, result.resizeListenersBefore);
    assert.equal(result.stdinPausedAfterUpdate, true);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

for (const outcome of ['resolve', 'reject']) {
  test(`createApp ignores late ${outcome} MCP bootstrap and config callbacks after shutdown`, () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-shutdown-'));

    try {
      const fixturePath = path.join(__dirname, 'fixtures/main-shutdown-lifecycle-scenario.js');
      const output = childProcess.execFileSync(process.execPath, [fixturePath, outcome], {
        cwd: path.resolve(__dirname, '../../..'),
        encoding: 'utf8',
        env: {...process.env, HOME: home},
        timeout: 15_000
      });
      const result = JSON.parse(output);

      assert.equal(result.appExits, 1);
      assert.equal(result.configCloses, 1);
      assert.equal(result.mcpCloses, 2);
      assert.equal(result.observationCloses, 1);
      assert.equal(result.rendersAfterLateCallbacks, result.rendersAfterExit);
      assert.equal(result.terminalCleanups, 1);
      assert.equal(result.unsubscribes, 1);
      assert.equal(result.watchErrors, 0);
    } finally {
      fs.rmSync(home, {recursive: true, force: true});
    }
  });
}
