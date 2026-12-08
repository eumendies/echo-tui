const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_APP_SETTINGS, DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {createComposer} = require('../../src/input/composer');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {resolveFooterTheme, tokenText} = require('../../src/render/colors');
const {getFullscreenGeneralRowIds} = require('../../src/commands/fullscreen/general-config-rows');
const {attachSandboxDraft, createInitialGeneralConfigState} = require('../../src/commands/config/state');
const {surfaceScrollMetrics} = require('../../src/render/footer/surface-metrics');
const {pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');
const {composeFullscreenFrame, renderFullscreenFrameLayout} = require('../../src/render-fullscreen/frame-layout');

const theme = createTuiTheme({});
const TABS = [{id: 'general', label: '常规'}, {id: 'models', label: '模型与 Provider'}, {id: 'tools', label: '工具'}, {id: 'appearance', label: '外观'}];

function createDraft() {
  return {
    activeTurnMessagePolicy: 'pending',
    agentInstructionFileName: 'AGENTS.md',
    autoCompressImages: true,
    checkUpdatesOnStartup: true,
    compactionThresholdRatio: 0.8,
    defaultInteractionMode: 'normal',
    historyRenderLineLimit: 1000,
    mouseInteractionEnabled: false,
    renderMode: 'inline',
    skillCatalogContextRatio: 0.02,
    showReasoningSummary: true,
    slashSuggestionMaxVisible: 8,
    statusLineSegments: {approval: true, contextUsage: true, dir: true, effort: true, model: true, rate: true, title: true},
    titleGenerationEnabled: true,
    toolApprovalMode: 'manual'
  };
}

function generalState(overrides = {}) {
  return {
    approvalModelProfiles: [],
    draft: createDraft(),
    initialDraftFingerprint: '',
    savedRenderMode: 'inline',
    selectedIndex: 0,
    systemPromptSummary: {kind: 'builtin'},
    ...overrides
  };
}

function generalSurface(overrides = {}) {
  const state = generalState(overrides);
  const rows = getFullscreenGeneralRowIds(state);
  return {
    kind: 'config',
    view: 'general',
    activeTab: 'general',
    tabs: TABS,
    state: {...state, selectedIndex: rows.indexOf('renderMode')}
  };
}

function systemPromptReadSurface(content) {
  return {
    kind: 'config',
    view: 'systemPrompt',
    activeTab: 'general',
    tabs: TABS,
    state: {
      baseContent: content,
      confirmIndex: 0,
      dynamicSections: [],
      global: {exists: false, filePath: '/home/.echo/SYSTEM.md', lines: 0},
      menuRows: [],
      mode: 'read',
      pendingOverwrites: false,
      project: {exists: true, filePath: '/repo/SYSTEM.md', lines: content.split('\n').length},
      selectedIndex: 0,
      sourceKind: 'project',
      target: 'project'
    }
  };
}

function systemPromptEditSurface(content) {
  return {
    kind: 'config',
    view: 'systemPrompt',
    activeTab: 'general',
    tabs: TABS,
    state: {
      baseContent: '',
      confirmIndex: 0,
      draft: createComposer(content),
      dynamicSections: [],
      global: {exists: false, filePath: '/home/.echo/SYSTEM.md', lines: 0},
      menuRows: [],
      mode: 'edit',
      pendingOverwrites: false,
      project: {exists: true, filePath: '/repo/SYSTEM.md', lines: content.split('\n').length},
      selectedIndex: 0,
      sourceKind: 'project',
      target: 'project'
    }
  };
}

function render(surface, options = {}) {
  const layout = renderPageSurface(surface, {width: 100, rows: 24, theme, view: {focusedPane: 'list', scroll: {}}, ...options});
  assert.notEqual(layout, null);
  return layout;
}

function firstDividerColumn(line) {
  let column = 0;
  for (const char of line) {
    if (char === '│') return column;
    column += displayWidth(char);
  }
  return -1;
}

/** 分栏页的竖线必须落在同一列，且任何一行都不能越过终端安全宽度。 */
function assertSplitColumnsAligned(layout, width) {
  const lines = layout.lines.map(stripAnsi);
  const columns = [...new Set(lines.map(firstDividerColumn).filter((column) => column >= 0))];

  assert.equal(columns.length, 1, `divider drifts across rows: ${columns.join(', ')}`);
  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(width), `line exceeds safe width: ${JSON.stringify(line)}`);
  }
}

test('the config page fills the frame with four tabs and general groups', () => {
  const layout = render(generalSurface());
  const text = layout.lines.map(stripAnsi);

  assert.equal(layout.lines.length, 24);
  assert.equal(text[0], '配置中心');
  assert.match(text[1], /常规/);
  assert.match(text[1], /模型与 Provider/);
  assert.match(text[1], /工具/);
  assert.match(text[1], /外观/);
  assert.doesNotMatch(text[1], /沙箱/);
  assert.match(text.join('\n'), /设置分组/);
  assert.match(text.join('\n'), /设置详情/);
  assert.match(text.join('\n'), /会话与界面/);
  assert.match(text.join('\n'), /沙箱/);
  assert.match(text[23], /分组/);
  assert.doesNotMatch(text.join('\n'), /\d+ \/ \d+/);
  for (const line of layout.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(100));
  }
});

test('group focus enters fields, moves inside the group, and renders inline editing', () => {
  const surface = generalSurface();
  const content = render(surface, {view: {focusedPane: 'content', scroll: {}}});
  assert.match(content.lines.map(stripAnsi).join('\n'), /▌ 设置详情/);
  assert.match(content.lines.map(stripAnsi).join('\n'), /▌ 渲染模式/);

  const rows = getFullscreenGeneralRowIds(surface.state);
  const editing = render({...surface, state: {...surface.state, selectedIndex: rows.indexOf('compactionThreshold'), inlineEdit: {replace: true, rowId: 'compactionThreshold', text: '75'}}}, {view: {focusedPane: 'content', scroll: {}}});
  assert.match(editing.lines.map(stripAnsi).join('\n'), /75█/);
});

test('the save group drops the detail column and rewrites the hint as an action', () => {
  const surface = generalSurface();
  const rows = getFullscreenGeneralRowIds(surface.state);
  const layout = render({...surface, state: {...surface.state, selectedIndex: rows.indexOf('save')}});
  const text = layout.lines.map(stripAnsi);

  assert.match(text.join('\n'), /设置分组/);
  assert.doesNotMatch(text.join('\n'), /设置详情/);
  assert.doesNotMatch(text.join('\n'), /保存常规设置/);
  // 状态行说明这一行会直接落盘，键位行给出 Enter 保存。
  assert.match(text[22], /Enter 直接写入 ~\/\.echo\/config\.json/);
  assert.match(text[23], /Enter 保存/);
  for (const line of layout.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(100));
  }
});

test('hiding the detail column keeps the group list at its split width', () => {
  const surface = generalSurface();
  const rows = getFullscreenGeneralRowIds(surface.state);
  // 列表项本身不带右栏：取竖线左侧并按可见文本裁剪尾部空白，才能和单栏时的同一行对比。
  const listWidth = (rowId) => {
    const layout = render({...surface, state: {...surface.state, selectedIndex: rows.indexOf(rowId)}});
    const line = layout.lines.find((candidate) => stripAnsi(candidate).includes('会话与界面'));
    return displayWidth(stripAnsi(line).split('│')[0].trimEnd());
  };

  assert.equal(listWidth('save'), listWidth('sandbox'));
});

test('the save group is tinted so it stands apart from the setting groups', () => {
  const footerTheme = resolveFooterTheme(theme);
  const layout = render(generalSurface());
  const line = (label) => layout.lines.find((candidate) => stripAnsi(candidate).includes(label));

  // 保存项在未选中时就用 accent，普通分组仍是正文色。
  assert.ok(line('保存').includes(tokenText(footerTheme, 'accent', '保存')));
  assert.ok(line('工具与审批').includes(tokenText(footerTheme, 'text', '工具与审批')));
});

test('the models page shows the provider list and detail side by side', () => {
  const state = {
    draft: {
      providers: [{id: 'chat', label: 'Chat', preset: 'openai-chat-compatible-api', apiKey: 'key', models: [{id: 'm1', model: 'gpt-chat'}]}],
      selectedModelId: 'm1',
      rootConfig: {}
    },
    editBuffer: '',
    editReplacePending: false,
    formIndex: 0,
    headerDetailIndex: 0,
    headerIndex: 0,
    initialDraftFingerprint: '',
    mode: 'list',
    modelDetailIndex: 0,
    modelIndex: 0,
    presetIndex: 0,
    providerIndex: 0
  };
  const layout = render({kind: 'config', view: 'models', activeTab: 'models', tabs: TABS, state, rows: []});
  const lines = layout.lines.map(stripAnsi);
  const text = lines.join('\n');

  assert.match(text, /Providers/);
  assert.match(text, /Chat/);
  assert.match(text, /详情/);
  assert.equal(lines[5].split('│')[1].trim(), '');
  assert.match(lines[6], /Chat \/ 配置/);
  assert.match(lines[7], /OpenAI Chat Compatible API/);
  assert.match(lines[8], /Provider 类型/);
  assert.match(text, /API Key/);
  assert.match(text, /\+ 新增 Provider/);
  assert.match(text, /保存更改/);
});

test('a long provider name keeps the models divider column stable', () => {
  const width = 92;
  const provider = {
    id: 'custom',
    label: 'Provider with a very long label name',
    preset: 'openai-chat-compatible-api',
    apiKey: 'key',
    models: [{id: 'm1', model: 'gpt-chat'}]
  };
  const layout = render({
    kind: 'config',
    view: 'models',
    activeTab: 'models',
    tabs: TABS,
    rows: [],
    state: {
      draft: {providers: [provider], selectedModelId: 'm1', rootConfig: {}},
      editBuffer: '',
      editReplacePending: false,
      formIndex: 0,
      headerDetailIndex: 0,
      headerIndex: 0,
      initialDraftFingerprint: '',
      mode: 'list',
      modelDetailIndex: 0,
      modelIndex: 0,
      presetIndex: 0,
      providerIndex: 0
    }
  }, {width});

  assertSplitColumnsAligned(layout, width);
  // 名称优先于统计：模型数整块让位，名称以省略号收尾，而不是把竖线顶向右。
  assert.match(stripAnsi(layout.lines[6]), /● Provider w…/);
});

test('a long theme label keeps the appearance divider column stable', () => {
  const width = 92;
  const layout = render({
    kind: 'config',
    view: 'appearance',
    activeTab: 'appearance',
    tabs: TABS,
    state: {
      selectedIndex: 0,
      themes: [{id: 'default', label: 'Echo Default 默认主题长名称', description: '深色高对比，适合长时间阅读', selected: true, preview: theme}]
    }
  }, {width});

  assertSplitColumnsAligned(layout, width);
  assert.match(stripAnsi(layout.lines[6]), /● Echo Default/);
});

function formSurface(models, formIndex = 0) {
  return {
    kind: 'config',
    view: 'models',
    activeTab: 'models',
    tabs: TABS,
    rows: [
      {kind: 'preset'},
      {kind: 'field', field: 'apiKey'},
      {kind: 'headers'},
      ...models.map((_model, modelIndex) => ({kind: 'model', modelIndex})),
      {kind: 'addModel'},
      {kind: 'listModels'},
      {kind: 'deleteProvider'},
      {kind: 'save'}
    ],
    state: {
      draft: {
        providers: [{id: 'chat', label: 'Chat', preset: 'openai-chat-compatible-api', apiKey: 'key', models}],
        selectedModelId: models[0]?.id,
        rootConfig: {}
      },
      editBuffer: '',
      editReplacePending: false,
      formIndex,
      headerDetailIndex: 0,
      headerIndex: 0,
      initialDraftFingerprint: '',
      mode: 'form',
      modelDetailIndex: 0,
      modelIndex: 0,
      presetIndex: 0,
      providerIndex: 0
    }
  };
}

function rightPane(layout) {
  return layout.lines.map((line) => stripAnsi(line.split('│')[1] ?? '')).join('\n');
}

test('the models form separates connection fields, models and actions', () => {
  const models = [{id: 'm1', model: 'gpt-chat'}, {id: 'm2', model: 'gpt-mini'}];
  const layout = render(formSurface(models), {rows: 26, view: {focusedPane: 'content', scroll: {}}});
  const right = rightPane(layout);

  assert.match(right, /连接信息 ─+/);
  assert.match(right, /模型 \(2\) ─+/);
  // 分区顺序：连接信息 → 模型 → 操作。
  assert.ok(right.indexOf('连接信息') < right.indexOf('模型 (2)'));
  assert.ok(right.indexOf('模型 (2)') < right.indexOf('删除 Provider'));

  // 焦点落在模型项时，分区标题仍留在窗口内。
  const focused = rightPane(render(formSurface(models, 3), {rows: 26, view: {focusedPane: 'content', scroll: {}}}));
  assert.match(focused, /模型 \(2\) ─+/);
  assert.match(focused, /▌.*gpt-chat/);

  // 窄屏单栏沿用同一组分区标题。
  const narrow = render(formSurface(models), {width: 80, rows: 24}).lines.map(stripAnsi).join('\n');
  assert.match(narrow, /连接信息 ─+/);
  assert.match(narrow, /模型 \(2\) ─+/);
});

test('a long models form shrinks its window instead of overflowing the pane', () => {
  const width = 100;
  const models = Array.from({length: 20}, (_value, index) => ({id: `m${index}`, model: `model-${index}`}));
  const layout = render(formSurface(models), {rows: 22, view: {focusedPane: 'content', scroll: {}}});
  const right = rightPane(layout);

  assertSplitColumnsAligned(layout, width);
  assert.match(right, /模型 \(20\) ─+/);
  assert.match(right, /更多/);
  // 焦点在首条配置项时，窗口仍从连接信息开始，不因收缩而丢掉标题。
  assert.match(right, /连接信息 ─+/);
  assert.match(right, /Provider 类型/);
});

test('model page action rows use action and danger colors', () => {
  const state = {
    draft: {
      providers: [{id: 'chat', label: 'Chat', preset: 'openai-chat-compatible-api', apiKey: 'key', models: [{id: 'm1', model: 'gpt-chat'}]}],
      selectedModelId: 'm1',
      rootConfig: {}
    },
    editBuffer: '',
    editReplacePending: false,
    formIndex: 0,
    headerDetailIndex: 0,
    headerIndex: 0,
    initialDraftFingerprint: '',
    mode: 'form',
    modelDetailIndex: 0,
    modelIndex: 0,
    presetIndex: 0,
    providerIndex: 0
  };
  const rows = [
    {kind: 'preset'},
    {kind: 'field', field: 'apiKey'},
    {kind: 'addModel'},
    {kind: 'listModels'},
    {kind: 'deleteProvider'},
    {kind: 'save'}
  ];
  const layout = render({kind: 'config', view: 'models', activeTab: 'models', tabs: TABS, state, rows}, {rows: 26, view: {focusedPane: 'content', scroll: {}}});
  const footerTheme = resolveFooterTheme(theme);
  const rightLine = (text) => layout.lines.find((line) => stripAnsi(line.split('│')[1] ?? '').includes(text));
  const addModel = rightLine('+ 新增模型');
  const deleteProvider = rightLine('删除 Provider');
  const save = rightLine('保存更改');

  assert.ok(addModel);
  assert.ok(addModel.includes(tokenText(footerTheme, 'accentStrong', '+ 新增模型')));
  assert.ok(deleteProvider);
  assert.ok(deleteProvider.includes(tokenText(footerTheme, 'danger', '删除 Provider')));
  assert.ok(save);
  assert.ok(save.includes(tokenText(footerTheme, 'accentStrong', '保存更改')));
});

test('model detail rows follow whether the provider supports reasoning effort', () => {
  const createSurface = (preset, modelDetailIndex) => ({
    kind: 'config',
    view: 'models',
    activeTab: 'models',
    tabs: TABS,
    state: {
      draft: {
        providers: [{id: 'p', label: 'P', preset, apiKey: 'key', models: [{id: 'm', model: 'm1'}]}],
        selectedModelId: 'm',
        rootConfig: {}
      },
      editBuffer: '',
      editReplacePending: false,
      formIndex: 0,
      headerDetailIndex: 0,
      headerIndex: 0,
      initialDraftFingerprint: '',
      mode: 'modelDetail',
      modelDetailIndex,
      modelIndex: 0,
      presetIndex: 0,
      providerIndex: 0
    },
    rows: []
  });

  const fake = createSurface('fake-agent', 2);
  const fakeSelected = render(fake, {rows: 26, view: {focusedPane: 'content', scroll: {}}});
  assert.doesNotMatch(fakeSelected.lines.map(stripAnsi).join('\n'), /默认 Effort/);
  assert.match(fakeSelected.lines.map(stripAnsi).join('\n'), /▌ 设为默认模型/);

  const fakeDelete = render({...fake, state: {...fake.state, modelDetailIndex: 3}}, {rows: 26, view: {focusedPane: 'content', scroll: {}}});
  assert.match(fakeDelete.lines.map(stripAnsi).join('\n'), /▌ 删除模型/);

  const effort = render(createSurface('openai-chat-compatible-api', 2), {rows: 26, view: {focusedPane: 'content', scroll: {}}});
  assert.match(effort.lines.map(stripAnsi).join('\n'), /▌ 默认 Effort/);
});

test('tools and appearance pages render toggles and a theme preview', () => {
  const tools = render({
    kind: 'config',
    view: 'tools',
    activeTab: 'tools',
    tabs: TABS,
    state: {
      draft: {disabledTools: ['edit_file']},
      items: [
        {names: ['read_files'], label: 'read_files', description: '读取文件', available: true},
        {names: ['edit_file'], label: 'edit_file', description: '替换文件内容', available: true},
        {names: ['run_bash_command'], label: 'bash', description: '运行命令', available: true}
      ],
      initialDraftFingerprint: '',
      selectedIndex: 0
    }
  });
  assert.match(tools.lines.map(stripAnsi).join('\n'), /主 Agent 工具/);
  assert.match(tools.lines.map(stripAnsi).join('\n'), /● read_files/);
  // 开关圆点与 /skills、/mcp 同一套标记色，且不与标签共用同一个渲染 token。
  const footerTheme = resolveFooterTheme(theme);
  const enabledRow = tools.lines.find((line) => stripAnsi(line).includes(' read_files'));
  assert.ok(enabledRow.includes(tokenText(footerTheme, 'success', '●')), enabledRow);
  const disabledRow = tools.lines.find((line) => stripAnsi(line).includes(' edit_file'));
  assert.ok(disabledRow.includes(tokenText(footerTheme, 'off', '○')), disabledRow);

  const appearance = render({
    kind: 'config',
    view: 'appearance',
    activeTab: 'appearance',
    tabs: TABS,
    state: {
      selectedIndex: 0,
      themes: [
        {id: 'default', label: 'Echo Default', description: '默认主题', selected: true, preview: theme},
        {id: 'paper-light', label: 'Paper Light', description: '浅色主题', selected: false}
      ]
    }
  });
  const text = appearance.lines.map(stripAnsi).join('\n');
  assert.match(text, /内置主题/);
  assert.match(text, /实时预览/);
  assert.equal(text.split('\n')[5].split('│')[1].trim(), '');
  assert.match(text, /Echo Default/);
  assert.match(text, /视口锚点/);
  assert.match(text, /Read files/);
  assert.match(text, /frame-layout\.ts/);
  assert.match(text, /viewport\.anchor/);
  assert.match(text, /总结这次改动/);
  assert.match(text, /gpt-5\.4/);

  const hiddenStatusSegments = render({
    kind: 'config',
    view: 'appearance',
    activeTab: 'appearance',
    tabs: TABS,
    state: {
      selectedIndex: 0,
      statusLineSegments: {...DEFAULT_APP_SETTINGS.statusLineSegments, dir: false, model: false},
      themes: [{id: 'default', label: 'Echo Default', description: '默认主题', selected: true, preview: theme}]
    }
  });
  const hiddenStatusText = hiddenStatusSegments.lines.map(stripAnsi).join('\n');
  assert.doesNotMatch(hiddenStatusText, /gpt-5\.4/);
  assert.doesNotMatch(hiddenStatusText, /echo_tui/);
});

test('the sandbox group renders on the general page and the discard page centers the options', () => {
  const state = attachSandboxDraft(
    createInitialGeneralConfigState(DEFAULT_APP_SETTINGS),
    {mode: 'read-only', network: false, extraWritablePaths: ['/tmp/a']}
  );
  state.selectedIndex = getFullscreenGeneralRowIds(state).indexOf('sandbox:mode');
  const sandbox = render({kind: 'config', view: 'general', activeTab: 'general', tabs: TABS, state});
  assert.match(sandbox.lines.map(stripAnsi).join('\n'), /沙箱档位\s+只读/);
  assert.match(sandbox.lines.map(stripAnsi).join('\n'), /↳ \/tmp\/a/);
  assert.match(sandbox.lines.map(stripAnsi).join('\n'), /\+ 添加可写目录/);
  // 目录行是可删除动作，保留 danger 色，避免与普通「打开」行动作混淆。
  const pathLine = sandbox.lines.find((line) => stripAnsi(line).includes('↳ /tmp/a'));
  assert.ok(pathLine.includes(tokenText(resolveFooterTheme(theme), 'danger', '↳ /tmp/a')));

  const discard = render({kind: 'config', view: 'discardConfirm', activeTab: 'general', tabs: TABS, dirtyTabs: ['常规'], selectedIndex: 0});
  assert.match(discard.lines.map(stripAnsi).join('\n'), /放弃未保存的更改/);
  assert.match(discard.lines.map(stripAnsi).join('\n'), /继续编辑/);
  assert.ok(discard.lines.join('\n').includes(tokenText(resolveFooterTheme(theme), 'danger', '放弃并关闭')));
  // 确认页从主体第一行开始，不再垂直居中。
  assert.equal(stripAnsi(discard.lines[4]).trim(), '放弃未保存的更改？');
});

test('system prompt subpages render as full pages', () => {
  const menu = render({
    kind: 'config',
    view: 'systemPrompt',
    activeTab: 'general',
    tabs: TABS,
    state: {
      baseContent: 'builtin prompt',
      confirmIndex: 0,
      dynamicSections: [],
      global: {exists: false, filePath: '/home/.echo/SYSTEM.md', lines: 0},
      menuRows: [
        {id: 'view', available: true},
        {id: 'editProject', available: true},
        {id: 'back', available: true}
      ],
      mode: 'menu',
      pendingOverwrites: false,
      project: {exists: false, filePath: '/repo/SYSTEM.md', lines: 0},
      selectedIndex: 0,
      sourceKind: 'builtin',
      target: 'project'
    }
  });
  assert.match(menu.lines.map(stripAnsi).join('\n'), /查看当前生效的提示词/);
  assert.match(menu.lines.map(stripAnsi).join('\n'), /编辑项目 SYSTEM\.md/);

  const read = render(systemPromptReadSurface(Array.from({length: 20}, (_value, index) => `第 ${index + 1} 行提示词`).join('\n')));
  assert.match(read.lines.map(stripAnsi).join('\n'), /只读 · 项目 SYSTEM\.md/);
  assert.match(read.lines.map(stripAnsi).join('\n'), /1 │ 第 1 行提示词/);

});

test('system prompt read metrics and page share the same geometry', () => {
  const rows = 26;
  const width = 100;
  // 85 列：页面正文 87 列不折行，inline 面板 83 列会折成两行。
  const narrow = systemPromptReadSurface(Array.from({length: 60}, (_value, index) => `${String(index + 1).padStart(2, '0')} ${'x'.repeat(82)}`).join('\n'));
  const bodyHeight = pageSurfaceBodyHeight(narrow, rows);
  const metrics = surfaceScrollMetrics(narrow, {width, bodyHeight, presentation: 'page'});

  assert.equal(bodyHeight, 19);
  assert.equal(metrics.windowSize, 17);
  assert.equal(metrics.maxScroll, 43);

  const bottom = render(narrow, {rows, view: {focusedPane: 'list', scroll: {read: metrics.maxScroll}}});
  const bottomText = bottom.lines.map(stripAnsi).join('\n');
  assert.match(bottomText, /44 │ 44 /);
  assert.match(bottomText, /60 │ 60 /);
  assert.doesNotMatch(bottomText, /43 │ 43 /);
  assert.equal(stripAnsi(bottom.lines[22]).trim(), '60 │ 60 ' + 'x'.repeat(82));

  const previous = render(narrow, {rows, view: {focusedPane: 'list', scroll: {read: metrics.maxScroll - 1}}});
  assert.notDeepEqual(previous.lines, bottom.lines);

  const over = render(narrow, {rows, view: {focusedPane: 'list', scroll: {read: metrics.maxScroll + 3}}});
  assert.deepEqual(over.lines, bottom.lines);

  // 92 列：页面正文和滚动上界都要按两行折行，maxScroll 仍须一致。
  const wrapped = systemPromptReadSurface(Array.from({length: 60}, (_value, index) => `${String(index + 1).padStart(2, '0')} ${'y'.repeat(89)}`).join('\n'));
  const wrappedMetrics = surfaceScrollMetrics(wrapped, {width, bodyHeight: pageSurfaceBodyHeight(wrapped, rows), presentation: 'page'});
  assert.equal(wrappedMetrics.windowSize, 17);
  assert.equal(wrappedMetrics.maxScroll, 103);
});

test('system prompt edit window keeps the composer cursor visible', () => {
  const rows = 26;
  const content = Array.from({length: 40}, (_value, index) => `第 ${index + 1} 行内容`).join('\n');
  const layout = render(systemPromptEditSurface(content), {rows});
  const text = layout.lines.map(stripAnsi).join('\n');

  assert.ok(layout.cursorRow < rows);
  assert.match(stripAnsi(layout.lines[layout.cursorRow]), /第 40 行内容/);
  assert.match(text, /第 40 行内容/);
  assert.doesNotMatch(text, /第 1 行内容/);
});

test('tiny terminals degrade to a single resize hint', () => {
  const layout = render(generalSurface(), {width: 28, rows: 10});
  assert.equal(layout.lines.length, 10);
  assert.match(stripAnsi(layout.lines[0]), /Resize terminal · Esc/);
});

test('the fullscreen frame hands the whole screen to config', () => {
  const layout = renderFullscreenFrameLayout({
    composer: createComposer('draft'),
    commandSurface: generalSurface(),
    commandView: {focusedPane: 'list', scroll: {}},
    footerInteractionId: 'command-session',
    pending: null,
    working: null,
    statusLine: {projectName: 'echo_tui', model: {kind: 'default', label: 'gpt-4o'}, mode: 'idle'},
    theme,
    renderPreferences: DEFAULT_RENDER_PREFERENCES,
    mouseInteractionEnabled: true,
    rows: 20,
    width: 100
  });

  assert.equal(layout.windowRows, 0);
  assert.equal(layout.footer.lines.length, layout.rows - 1);
  assert.deepEqual(composeFullscreenFrame([], layout), [...layout.tabBarLines, ...layout.footer.lines]);
});

test('获取到的模型列表超出可视区时窗口跟随焦点，而不是让焦点条走出画面', () => {
  const models = Array.from({length: 40}, (_value, index) => ({id: `model-${index}`}));
  const createSurface = (selectedIndex) => ({
    kind: 'config',
    view: 'models',
    activeTab: 'models',
    tabs: TABS,
    rows: [],
    state: {
      draft: {
        providers: [{id: 'p', label: 'P', preset: 'openai-chat-compatible-api', apiKey: 'key', models: []}],
        selectedModelId: '',
        rootConfig: {}
      },
      editBuffer: '',
      editReplacePending: false,
      formIndex: 0,
      headerDetailIndex: 0,
      headerIndex: 0,
      initialDraftFingerprint: '',
      mode: 'modelList',
      modelDetailIndex: 0,
      modelIndex: 0,
      modelList: {models, requestId: 1, selectedIndex, status: 'ready'},
      presetIndex: 0,
      providerIndex: 0
    }
  });

  // 24 行终端下详情栏只有 12 行：选中第 40 个模型时窗口必须整体下移。
  const text = render(createSurface(models.length - 1)).lines.map(stripAnsi).join('\n');
  assert.match(text, /▌ model-39/);
  assert.match(text, /更多/);
  // 顶部已被窗口裁掉的模型不再出现在画面上。
  assert.doesNotMatch(text, /model-0\b/);
});

test('可编辑行在编辑态显示输入缓冲，而不是停留在落库值', () => {
  const modelSurface = (editTarget, editBuffer) => ({
    kind: 'config',
    view: 'models',
    activeTab: 'models',
    tabs: TABS,
    rows: [],
    state: {
      draft: {
        providers: [{id: 'p', label: 'P', preset: 'openai-chat-compatible-api', apiKey: 'key', models: [{id: 'm', model: 'gpt-chat', contextWindow: 200000}]}],
        selectedModelId: 'm',
        rootConfig: {}
      },
      editBuffer,
      editReplacePending: false,
      editTarget,
      formIndex: 0,
      headerDetailIndex: 0,
      headerIndex: 0,
      initialDraftFingerprint: '',
      mode: 'modelDetail',
      modelDetailIndex: 0,
      modelIndex: 0,
      presetIndex: 0,
      providerIndex: 0
    }
  });
  const headerSurface = (editTarget, editBuffer) => ({
    kind: 'config',
    view: 'models',
    activeTab: 'models',
    tabs: TABS,
    rows: [],
    state: {
      draft: {
        providers: [{id: 'p', label: 'P', preset: 'openai-chat-compatible-api', apiKey: 'key', models: [], headers: {'X-Trace': 'secret'}}],
        selectedModelId: '',
        rootConfig: {}
      },
      editBuffer,
      editReplacePending: false,
      editTarget,
      formIndex: 0,
      headerDetailIndex: 1,
      headerEditor: {name: 'X-Trace', value: 'secret', originalName: 'X-Trace', isNew: false},
      headerIndex: 0,
      initialDraftFingerprint: '',
      mode: 'headerDetail',
      modelDetailIndex: 0,
      modelIndex: 0,
      presetIndex: 0,
      providerIndex: 0
    }
  });
  const text = (surface) => render(surface, {rows: 26, view: {focusedPane: 'content', scroll: {}}}).lines.map(stripAnsi).join('\n');

  // Context window：未编辑时是千分位数字，按 Enter 后显示输入缓冲。
  assert.match(text(modelSurface(undefined, '')), /Context window\s+200,000/u);
  assert.match(text(modelSurface({kind: 'contextWindow'}, '8192')), /Context window\s+8192█/u);
  // Model API ID 同样跟着 buffer 走。
  assert.match(text(modelSurface({kind: 'modelName'}, 'new-id')), /Model API ID\s+new-id█/u);

  // Header 的名称直接显示，值在编辑时只打点。
  assert.match(text(headerSurface({kind: 'headerName'}, 'X-Renamed')), /名称\s+X-Renamed█/u);
  const valueEdit = text(headerSurface({kind: 'headerValue'}, 'abc'));
  assert.match(valueEdit, /值\s+•••█/u);
  assert.doesNotMatch(valueEdit, /abc/u);
});
