const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {FOOTER_TOP_PADDING_LINES, calculateCommandSurfaceMaxLines} = require('../../src/render/footer');
const {pageSurfaceBodyHeight} = require('../../src/render-fullscreen/pages');
const {MIN_TRANSCRIPT_ROWS, TAB_BAR_ROWS} = require('../../src/render-fullscreen/frame-layout');

test('createApp projects the active session title onto the terminal window', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-window-title-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-window-title-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const {afterStart, afterExit} = JSON.parse(output);

    // 新会话还没有真标题：回退应用名，而不是占位文案。
    assert.deepEqual(afterStart, ['\x1b]2;echo-tui\x1b\\']);
    // 退出时把标题还给 shell：最后一条必须是空标题。
    assert.deepEqual(afterExit.at(-1), '\x1b]2;\x1b\\');
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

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

test('createApp lets a new tab submit and switch mode after the MCP bootstrap fails outright', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-bootstrap-failure-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-bootstrap-failure-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    // 整体失败是一条「已结束」的事实：失败提示照旧可见并补给新标签。
    assert.equal(result.failureShown, true);
    assert.equal(result.newTabCreated, true);
    assert.equal(result.newTabFailureShown, true);
    // 但新标签不得停在初始化中，否则 Enter 与 Tab 会被静默拦住、且没有补救途径。
    assert.equal(result.newTabInitializing, false);
    assert.equal(result.modeSwitched, true);
    assert.equal(result.turnStarted, 1);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('createApp keeps per-tab drafts and routes the tab bar by pointer', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-session-tabs-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-session-tabs-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    // 单标签也显示标签栏，并带新建与溢出入口。
    assert.match(result.singleTab, /新会话/u);
    assert.match(result.singleTab, /\+/u);
    assert.match(result.singleTab, /⋯/u);
    // 新建标签追加到末尾并成为活动标签。
    assert.match(result.afterCreate, /新会话 1.*新会话 2/u);
    // 每个标签的草稿互不串台：切走再切回都还是自己那份。
    assert.equal(result.betaVisible, true);
    assert.equal(result.betaHiddenOnFirst, true);
    assert.equal(result.alphaVisible, true);
    assert.equal(result.betaRestored, true);
    assert.equal(result.alphaHiddenOnSecond, true);
    // 有草稿时关闭先确认；Esc 只取消确认。
    assert.equal(result.confirmVisible, true);
    assert.equal(result.confirmDismissed, true);
    assert.equal(result.stillOnSecond, true);
    // 空白标签还没有记录：不创建任何会话 journal。
    assert.equal(result.journalsAfterCreate, 0);
    // 关闭标签后焦点落到剩余标签；关闭最后一个标签不退出应用，而是换成空标签。
    assert.match(result.afterFirstClose, /新会话/u);
    assert.equal(result.afterFirstClose.includes('新会话 2'), false);
    assert.match(result.afterLastClose, /新会话/u);
    assert.equal((result.afterLastClose.match(/新会话/gu) || []).length, 1);

    // 非活动标签第一次进入等待确认时提醒一次，并在结束后给出完成通知。
    assert.match(result.waitingNotice, /等待你的确认 · 「gamma」/u);
    assert.match(result.completedNotice, /已完成 · 「gamma」/u);
    assert.equal(result.approvalVisibleOnReturn, true);
    assert.equal(result.approvalPreservedAfterSwitch, true);
    assert.equal(result.transcriptContainsCrossTabNotice, false);
    // 反馈不抢焦点：用户仍停在原来的标签上。
    assert.equal(result.stillOnFirstTab, true);
    // 两个标签可以同时各跑一轮；活动标签自己的收尾不产生跨标签通知。
    assert.equal(result.concurrentTurns, 2);
    assert.equal(result.activeTabNotice, '');
    // 切走前的旧通知留在来源；新的后台通知只显示在活动标签，不抢焦点、不写 journal。
    assert.equal(result.foregroundNotice, true);
    assert.equal(result.retryVisibleOnActive, true);
    assert.equal(result.draftPreservedOnRetry, true);
    assert.equal(result.oldNoticePreserved, true);
    assert.equal(result.retryAbsentOnSource, true);
    assert.equal(result.retryPreservedOnTarget, true);
    assert.equal(result.generalNoticeVisible, true);
    assert.deepEqual(result.generalNoticeSnapshot, {kind: 'notice', level: 'error', text: '「gamma」· 后台动作失败', detail: '原因详情'});
    assert.equal(result.backgroundTaskNotice, true);
    assert.equal(result.backgroundTaskNotDuplicated, true);
    assert.equal(result.errorStayedInSource, true);
    assert.equal(result.lateRetryIgnored, true);
    assert.equal(result.btwStarted, true);
    assert.equal(result.btwRetryVisible, true);
    assert.equal(result.newerNoticeReplacedPrevious, true);
    assert.equal(result.closedSource, true);
    assert.equal(result.closedSourceNoticeIgnored, true);
    // 退出收尾只关一次终端、只关一次鼠标上报，即使同时开着两个标签。
    assert.deepEqual(result.cleanup, {cleanups: 1, mouseMode: 'off'});
    // 标签栏区域足以开启鼠标移动追踪。
    assert.equal(result.mouseMode, 'move');
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('fullscreen 跨标签取消真实拖选，普通重绘保留同标签拖选', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-selection-tabs-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-selection-tab-switch-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    await t.test('同标签跨帧继续拖选并复制真实文本', () => {
      assert.equal(result.uiCount, 2);
      assert.equal(result.selectedBeforeRedraw, true);
      assert.equal(result.selectedAfterRedraw, true);
      assert.equal(result.selectedAfterNotice, true);
      assert.deepEqual(result.sameTabCopy, ['ALPHA_DRAG_S']);
      assert.equal(result.sameTabSelectionCleared, true);
      assert.deepEqual(result.cleanup, {cleanups: 1, mouseMode: 'off', exitCode: 0});
    });

    await t.test('无按键移动按最后有效范围恢复，后续正常拖选仍可用', () => {
      assert.deepEqual(result.recoveryCopies, ['ALPHA']);
      assert.deepEqual(result.recoveryModes, ['off', 'move']);
      assert.equal(result.recoverySelectionCleared, true);
      assert.deepEqual(result.emptyRecoveryCopies, []);
      assert.equal(result.emptyRecoverySelectionCleared, false);
      assert.deepEqual(result.subsequentCopies, ['ALPHA']);
      assert.deepEqual(result.subsequentModes, []);
    });

    const expectedSwitch = {
      sourceSelectedBeforeSwitch: true,
      sourceSelectedWhenDetached: false,
      sourceSelectedAfterSwitch: false,
      targetSelectedBeforeLateEvents: false,
      targetSelectedAfterLateEvents: false,
      lateTargetPhases: [],
      lateCopies: [],
      sourceStillHadSelection: false,
      targetHadSelection: false
    };

    // 两个方向分别先送无按钮移动和先送迟到释放；切换前不人为释放鼠标。
    await t.test('A → B 的旧拖选在注销前取消，不流入 B', () => {
      assert.deepEqual(result.alphaToBeta, expectedSwitch);
    });
    await t.test('B → A 的旧拖选在注销前取消，不流入 A', () => {
      assert.deepEqual(result.betaToAlpha, expectedSwitch);
    });
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('createApp assembles one coherent UI from the effective render mode', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-render-mode-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-render-mode-scenario.js');
    const runScenario = (mode, tty = 'tty') => JSON.parse(childProcess.execFileSync(
      process.execPath,
      [fixturePath, mode, tty],
      {
        cwd: path.resolve(__dirname, '../../..'),
        encoding: 'utf8',
        env: {...process.env, HOME: home},
        timeout: 15_000
      }
    ));

    const pageSurface = {kind: 'usage'};
    const footerSurface = {kind: 'info'};
    // 预算期望直接取自绘制层用的函数：命令端口的滚动上界与整帧排版必须同源。
    const inlineResult = {
      backend: 'inline',
      // 有效模式在启动时判定一次：改配置只影响下次启动，运行期不重建外壳。
      backendAfterModeSwitch: 'inline',
      // inline 不创建 fullscreen 专属控制器，也只注册共享的 command 处理。
      controllers: [],
      controllerIds: [],
      newlineWrites: 1,
      pointerOwners: ['command'],
      policy: {
        bodyHeight: {
          page24: calculateCommandSurfaceMaxLines(24, FOOTER_TOP_PADDING_LINES),
          page36: calculateCommandSurfaceMaxLines(36, FOOTER_TOP_PADDING_LINES),
          surface24: calculateCommandSurfaceMaxLines(24, FOOTER_TOP_PADDING_LINES),
          surface36: calculateCommandSurfaceMaxLines(36, FOOTER_TOP_PADDING_LINES)
        },
        presentation: {page: 'surface', surface: 'surface'}
      },
      setupFullscreen: false,
      shellCountAfterModeSwitch: 1,
      suggestionLabels: ['/usage'],
      terminalCleanups: 1,
      // 共用 /usage 实现：卡片式日期视图。
      usageSurfaceTitle: 'Token 用量 · 按日期'
    };
    const fullscreenResult = {
      backend: 'fullscreen',
      backendAfterModeSwitch: 'fullscreen',
      controllers: ['NoticePopoverController', 'StatusLinePopoverController', 'ContextPopoverController', 'SessionPickerController', 'DirPickerController'],
      // fullscreen 已离开 alternate screen，回到宿主屏幕后不再补空行。
      newlineWrites: 0,
      // 标签栏 owner 排在最前：它属于外壳，先于会话内 owner 注册。
      policy: {
        bodyHeight: {
          page24: pageSurfaceBodyHeight(pageSurface, 24 - TAB_BAR_ROWS),
          page36: pageSurfaceBodyHeight(pageSurface, 36 - TAB_BAR_ROWS),
          surface24: calculateCommandSurfaceMaxLines(24 - TAB_BAR_ROWS, MIN_TRANSCRIPT_ROWS),
          surface36: calculateCommandSurfaceMaxLines(36 - TAB_BAR_ROWS, MIN_TRANSCRIPT_ROWS)
        },
        presentation: {page: 'page', surface: 'surface'}
      },
      setupFullscreen: true,
      shellCountAfterModeSwitch: 1,
      suggestionLabels: ['/usage'],
      terminalCleanups: 1,
      // 命令覆盖同样来自这次选择：整屏双栏页面。
      usageSurfaceTitle: 'Token 用量'
    };

    assert.deepEqual(runScenario('inline'), inlineResult);
    const {controllerIds, pointerOwners, ...fullscreenFacts} = runScenario('fullscreen');
    assert.deepEqual(fullscreenFacts, fullscreenResult);
    // 指针注册使用控制器自身身份，而不是另维护一组要求固定拼写的 owner。
    assert.equal(new Set(controllerIds).size, controllerIds.length);
    assert.deepEqual(pointerOwners, ['tab-bar', 'command', 'viewport', 'transcript-selection', 'transcript-fold', 'composer',
      controllerIds[1], controllerIds[2], controllerIds[3], controllerIds[4], controllerIds[0]]);
    // stdin/stdout 任一不是 TTY 时整套退回 inline：只换 renderer 会留下 fullscreen 的命令、
    // 页面预算与专属指针处理，同时又没有 alternate screen，属于半装配状态。
    for (const tty of ['stdin-nontty', 'stdout-nontty', 'nontty']) {
      assert.deepEqual(runScenario('fullscreen', tty), inlineResult);
    }
    assert.notEqual(fullscreenResult.policy.bodyHeight.page24, fullscreenResult.policy.bodyHeight.page36);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

test('标签悬停预览只对非活动标签生效，并在指针移开后立即恢复原会话', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-tab-preview-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-tab-hover-preview-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 15_000
    });
    const result = JSON.parse(output);

    // 悬停前：屏幕主体是活动标签，另一个标签的回复不在画面上。
    assert.equal(result.betaOnScreen, true);
    assert.equal(result.alphaOffScreen, true);
    // 悬停非活动标签：预览出现在标签栏下方，活动标签不变。
    assert.equal(result.previewVisible, true);
    assert.equal(result.previewBelowTabBar, true);
    assert.equal(result.tabBarKeepsActive, true);
    // 移开立即恢复；活动标签自己不预览；再次悬停重新取快照。
    assert.equal(result.clearedOnLeave, true);
    assert.equal(result.activeTabHasNoPreview, true);
    assert.equal(result.previewRestored, true);
    assert.equal(result.mouseMode, 'move');
    assert.ok(result.cleanups > 0);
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

test('fullscreen 配置广播保留活动标签刷新并阻止旧审批点击', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-config-tabs-'));
  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-fullscreen-config-tabs-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 10_000
    });
    const result = JSON.parse(output);
    assert.equal(result.sessionCount, 2);
    assert.deepEqual(result.changes.slice(0, 2), [{index: 0, result: 'none'}, {index: 1, result: 'none'}]);
    assert.equal(result.budgetVersion, result.oldVersion);
    assert.deepEqual(result.changes.slice(2, 4), [{index: 0, result: 'footer'}, {index: 1, result: 'footer'}]);
    assert.ok(result.afterVersion > result.oldVersion);
    assert.equal(result.footerRegionsRemoved, true);
    assert.equal(result.tabAndViewportRemain, true);
    assert.equal(result.decisionAfterStaleClick, 'pending');
    assert.equal(result.switchedAway, true);
    assert.equal(result.switchedBack, true);
    assert.equal(result.finalDecision, 'deny');
    assert.equal(result.activeRecoveryFrames, 1);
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
    // 首行固定是新建动作行，会话行整体后移一位。
    assert.equal(result.idle.firstRow, '＋ 新建会话');
    // Enter 走组合根的切换事务：复用 transcript 端口的 loadSession，提交后浮层关闭。
    assert.equal(result.submittedSessionId, 'session-b');
    assert.equal(result.submitClosed, true);
    // 加载失败保持原会话并提示。
    assert.equal(result.failure.loadedLast, 'session-b');
    assert.match(result.failure.notice, /无法恢复该会话/u);
    assert.equal(result.failure.closed, true);
    // 动作行提交走新建事务：清空一次且不加载任何历史会话。
    assert.equal(result.newSession.clearCalls, 1);
    assert.equal(result.newSession.loadedLast, 'session-b');
    assert.equal(result.newSession.closed, true);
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

test('createApp routes raw SGR wheel reports to the list column and the right /copy preview', () => {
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
    // 该 fixture 只有一条可复制消息：左栏滚轮落在边界，必须完全无副作用。
    assert.equal(wheel.selectedAfterListWheel, wheel.initialCopy.selectedId, '边界不改变选中项');
    assert.equal(wheel.focusAfterListWheel, 'preview', '边界不改变焦点');
    assert.equal(wheel.scrollAfterListWheel, wheel.rightScroll, '边界不重置预览偏移');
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

test('createApp publishes viewport frames for pointer hits and keeps Esc on the selection layer', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-fullscreen-input-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-fullscreen-input-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 20_000
    });
    const result = JSON.parse(output);

    // 视口滚动前「回到底部」区域还不存在；滚动新帧发布后同一次点击立即命中。
    assert.equal(result.scrollToBottomBeforeScroll, 0);
    assert.equal(result.scrollsAfterWheel, 1);
    assert.equal(result.scrollToBottomAfterScroll, 1);
    // 拖出窗口顶部按单行节奏滚动，Esc 清选区并停表，不中断正在执行的 turn。
    assert.equal(result.autoscrollSteps, 2);
    assert.equal(result.autoscrollBeforeEscape, 3);
    assert.equal(result.autoscrollAfterEscape, 0);
    assert.equal(result.selectionCleared, 1);
    assert.equal(result.turnInterruptedAfterEscape, false);
    // 瞬时通知在更高层接管时隐藏，回到普通输入态后按剩余时长重新出现。
    assert.match(result.noticeDuringTurn, /正在生成回答/u);
    assert.equal(result.noticeReappeared, true);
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

test('fullscreen 多标签共享更新提示，后台草稿也参与空闲门控', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-update-tabs-'));
  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-fullscreen-update-tabs-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'), encoding: 'utf8', env: {...process.env, HOME: home}, timeout: 20_000
    });
    assert.deepEqual(JSON.parse(output), {
      blockedByBackground: true,
      shownWhenIdle: true,
      retainedAfterSwitch: true,
      instanceCount: 1
    });
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});

for (const mode of ['inline', 'fullscreen']) {
  test(`createApp restores the terminal before applying an update and exits with the update result (${mode})`, () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-update-apply-'));

    try {
      const fixturePath = path.join(__dirname, 'fixtures/main-update-apply-scenario.js');
      const output = childProcess.execFileSync(process.execPath, [fixturePath, mode], {
        cwd: path.resolve(__dirname, '../../..'),
        encoding: 'utf8',
        env: {...process.env, HOME: home},
        timeout: 20_000
      });
      const result = JSON.parse(output);

      assert.deepEqual(result.appliedUpdates, ['1.4.5']);
      assert.deepEqual(result.exitCodes, [0]);
      assert.equal(result.backend, mode);
      assert.equal(result.footerCleared, true);
      assert.equal(result.terminalCleanedUp, true);
      assert.equal(result.stdinListenersAttachedAtStart, true);
      assert.equal(result.resizeListenerAttachedAtStart, true);
      assert.equal(result.stdinDataListenersAfterUpdate, result.stdinDataListenersBefore);
      assert.equal(result.resizeListenersAfterUpdate, result.resizeListenersBefore);
      assert.equal(result.stdinPausedAfterUpdate, true);
      // 收尾显示按启动时选定的模式：inline 补一行，fullscreen 交还 alternate screen 后不再写宿主屏幕。
      assert.equal(result.trailingNewlineWrites, mode === 'inline' ? 1 : 0);
      // 前台更新必须在终端交还完毕之后才启动，否则 npm 输出会落进 alternate screen。
      assert.deepEqual(result.events.slice(-2), ['terminal-cleanup', 'update-apply']);
    } finally {
      fs.rmSync(home, {recursive: true, force: true});
    }
  });
}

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

test('fullscreen 按落盘布局恢复标签并懒加载会话', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-main-tab-restore-'));

  try {
    const fixturePath = path.join(__dirname, 'fixtures/main-fullscreen-tab-restore-scenario.js');
    const output = childProcess.execFileSync(process.execPath, [fixturePath], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8',
      env: {...process.env, HOME: home},
      timeout: 20_000
    });
    const result = JSON.parse(output);

    // 顺序、活动标签与逐条工作目录都来自布局；未载入的标签显示快照标题而不是「新会话」。
    assert.equal(result.startActive, 0);
    assert.deepEqual(result.startTitles, ['会话 A 正文', '快照标题 B']);
    // 启动只重放活动标签：懒加载的意义就在这里。
    assert.deepEqual(result.loadedOnStart, [result.sessions.first]);
    // 恢复出的历史进首帧，且装配期没有先画一帧。
    assert.equal(result.firstFrameKind, 'destructive');
    assert.equal(result.firstFrameRecords, 1);
    // 待加载标签持有该会话：删除被拒，journal 保持原样。
    assert.ok(result.deleteRefusal.some((line) => line.includes('正在另一个标签中使用')));
    assert.equal(result.journalKept, true);
    // 恢复入口命中它时只切焦点，并在那个标签完成唯一一次载入。
    assert.equal(result.activeAfterClaim, 1);
    assert.deepEqual(result.claimLoads, [result.sessions.second]);
    // 载入后标题改用会话标题，标签栏不需要额外操作刷新。
    assert.deepEqual(result.titlesAfterClaim, ['会话 A 正文', '会话 B 正文']);
    assert.equal(result.claimFrameRecords, 1);
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
});
