'use strict';

// command surface 渲染基线使用的确定性 fixture。
// 只由固定字面量构造，不读取时钟、随机数、用户配置或文件系统，
// 以便基线快照在任意机器与任意运行顺序下稳定。

const {DEFAULT_APP_SETTINGS} = require('../../src/config/app-settings-config');

const TABS = [
  {id: 'general', label: '常规'},
  {id: 'models', label: '模型与 Provider'},
  {id: 'tools', label: '工具'},
  {id: 'appearance', label: '外观'}
];

const SEGMENTS = DEFAULT_APP_SETTINGS.statusLineSegments;

function createOptions(count, prefix) {
  return Array.from({length: count}, (_value, index) => ({
    label: `${prefix}-${index + 1}`,
    description: `第 ${index + 1} 项说明`
  }));
}

function createDiffLine(kind, oldLine, newLine, text) {
  return {kind, oldLine, newLine, text};
}

function createDiffFile(index) {
  return {
    path: `src/module-${index + 1}.ts`,
    kind: index % 4 === 0 ? 'added' : index % 4 === 1 ? 'modified' : index % 4 === 2 ? 'deleted' : 'renamed',
    added: index + 3,
    removed: index,
    ...(index % 4 === 3 ? {oldPath: `src/legacy-${index + 1}.ts`} : {}),
    hunks: [{
      header: `@@ -${index + 1},4 +${index + 1},5 @@`,
      oldStart: index + 1,
      newStart: index + 1,
      lines: [
        createDiffLine('context', 1, 1, 'export function render() {'),
        createDiffLine('removed', 2, null, '  return oldValue;'),
        createDiffLine('added', null, 2, '  return newValue;'),
        createDiffLine('added', null, 3, '  // 新增注释'),
        createDiffLine('context', 3, 4, '}')
      ]
    }]
  };
}

function createSessions(count) {
  return Array.from({length: count}, (_value, index) => ({
    id: `session-${index + 1}`,
    label: `2026-05-${String(index + 10).padStart(2, '0')} 会话标题 ${index + 1}`,
    // 页面渲染器按分组标题投影；面板忽略该字段，因此内联基线不变。
    group: index < Math.ceil(count / 2) ? '今天' : '更早'
  }));
}

function createPreviewRecords() {
  const roles = ['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant'];
  return roles.map((role, index) => ({
    role,
    text: `${role === 'user' ? '请帮我检查' : '好的，我来看看'}第 ${index + 1} 条预览记录，内容会超过右栏安全宽度以便验证截断`,
    createdAt: `2026-05-19T10:0${index % 10}:00.000Z`
  }));
}

function createTaskView(index) {
  const taskId = `bash-${index + 1}`;
  return {
    reference: {
      taskId,
      sessionId: 'session-fixture',
      ownerInstanceId: 'instance-fixture',
      outputPath: `/tmp/echo/${taskId}/output.log`,
      statusPath: `/tmp/echo/${taskId}/status.json`
    },
    managed: index % 2 === 0,
    state: index % 3 === 0 ? 'running' : index % 3 === 1 ? 'exited' : 'stopped',
    command: `npm run build -- --workspace ${index + 1}`,
    startedAt: '2026-05-19T10:00:00.000Z',
    finishedAt: index % 3 === 0 ? null : '2026-05-19T10:02:30.000Z',
    exitCode: index % 3 === 0 ? null : 0,
    reason: index % 3 === 2 ? 'user_stop' : null,
    elapsedMs: (index + 1) * 15_000,
    outputTruncated: index % 2 === 1
  };
}

function createStatusSnapshot() {
  return {
    cwd: '/Users/fixture/project',
    sessionId: 'session-fixture',
    model: {agentType: 'openai-responses', model: 'gpt-fixture', provider: 'fixture-provider'},
    sandbox: {mode: 'workspace-write', network: false, provider: 'sandbox-exec', available: true},
    agentInstructionFileName: 'AGENTS.md',
    agentInstructions: [
      {filePath: '/Users/fixture/.echo/AGENTS.md', label: '全局', sourceKind: 'global'},
      {filePath: '/Users/fixture/project/AGENTS.md', label: '项目', sourceKind: 'project'}
    ],
    agentMemoryCatalogs: [
      {name: 'review-notes', scope: 'project'},
      {name: 'build-tips', scope: 'global'}
    ],
    userMemoryCount: 3,
    diagnostics: ['fixture-provider: 未配置 reasoning 摘要'],
    compaction: {
      summaryText: '较早的对话已压缩为摘要。\n摘要第二行说明被折叠的记录范围。\n摘要第三行继续描述实现约定。',
      activeStartIndex: 42,
      createdAt: '2026-05-19T09:00:00.000Z'
    },
    todoState: {
      updatedAt: '2026-05-19T09:30:00.000Z',
      items: [
        {id: 'todo-1', text: '梳理 command surface 现状', status: 'completed'},
        {id: 'todo-2', text: '建立渲染基线护栏', status: 'open'},
        {id: 'todo-3', text: '下沉视口语义', status: 'open'},
        {id: 'todo-4', text: '迁移选中标识到领域 id', status: 'open'},
        {id: 'todo-5', text: '重写条目模型', status: 'open'},
        {id: 'todo-6', text: '收口并更新规范', status: 'open'}
      ]
    }
  };
}

function createSurfaceFixtures() {
  return {
    info: [{
      kind: 'info',
      title: '/help',
      lines: [
        '可用命令：',
        '  /help     显示帮助',
        '  /model    选择模型',
        '  /memory   管理记忆',
        '',
        '输入 / 查看全部命令，输入 @ 选择文件路径。'
      ],
    }],

    select: [{
      kind: 'select',
      title: '/model',
      options: createOptions(8, 'openai/gpt-fixture'),
      selectedIndex: 5,
    }],

    scale: [{
      kind: 'scale',
      title: '/effort',
      leftLabel: 'low',
      rightLabel: 'high',
      options: [{label: 'low'}, {label: 'medium'}, {label: 'high'}, {label: 'xhigh'}],
      selectedIndex: 2,
    }],

    effort: [{
      kind: 'effort',
      modelLabel: 'gpt-fixture',
      appliedIndex: 2,
      selectedIndex: 3,
      options: [
        {value: 'none', label: 'NONE', description: '不使用额外推理预算'},
        {value: 'low', label: 'LOW', description: '偏向速度，适合简单任务'},
        {value: 'medium', label: 'MED', description: '兼顾响应速度和推理深度'},
        {value: 'high', label: 'HIGH', description: '投入更多推理，适合复杂任务'},
        {value: 'xhigh', label: 'XHIGH', description: '更深入地分析多步问题'},
        {value: 'max', label: 'MAX', description: '使用最高推理档位'}
      ]
    }],

    confirm: [{
      kind: 'confirm',
      title: '/clear',
      bodyLines: ['将清空当前会话的可见 transcript 并分离写入目标。', '原始 journal 不会被删除。'],
      confirmLabel: '清空',
      cancelLabel: '取消'
    }],

    choice: [{
      kind: 'choice',
      title: '工具授权',
      messageTitle: 'apply_patch',
      messageStyle: 'code',
      message: '*** Begin Patch\n*** Update File: src/app/main.ts\n@@\n-  const value = 1;\n+  const value = 2;\n*** End Patch',
      optionsTitle: '选择处理方式',
      options: [
        {label: '允许本次', description: '只放行这一次调用'},
        {label: '本会话允许该工具', description: '后续同类调用不再询问'},
        {label: '拒绝', description: '拒绝本次调用'}
      ],
      focusedIndex: 0,
    }],

    'choice-multiple': [{
      kind: 'choice',
      title: '选择需要启用的能力',
      message: '多选后按 Enter 提交。',
      optionsTitle: '能力',
      selectionMode: 'multiple',
      tabs: [
        {label: '项目', status: 'ready'},
        {label: '用户', status: 'missing'}
      ],
      activeTabIndex: 0,
      options: [
        {label: 'read_files', checked: true},
        {label: 'grep', checked: false},
        {label: 'apply_patch', checked: true},
        {label: 'run_bash_command', checked: false, description: '高风险'}
      ],
      focusedIndex: 1,
    }],

    'choice-inline-input': [{
      kind: 'choice',
      title: '补充说明',
      message: '请说明本次变更的目的。',
      optionsTitle: '输入',
      options: [
        {label: '填写说明', inlineInput: {placeholder: '输入补充说明', text: '整理 command surface', cursor: 3}},
        {label: '跳过'}
      ],
      focusedIndex: 0,
    }],

    btw: [{
      kind: 'btw',
      title: 'BTW',
    }],

    resume: [{
      kind: 'resume',
      action: 'restore',
      title: '/resume',
      sessions: createSessions(12),
      selectedId: 'session-9',
      previewStatus: 'ready',
      previewRecords: createPreviewRecords(),
      selectedMeta: '2026-05-18 10:03 · 12 条消息',
      notice: '按 d 删除选中会话',
      emptyPreviewHint: '该会话没有可预览的消息',
    }],

    'resume-preview': [{
      kind: 'resume',
      action: 'reference',
      title: '/resume',
      sessions: createSessions(4),
      selectedId: 'session-2',
      previewStatus: 'loading',
      previewRecords: [],
      emptyPreviewHint: '正在读取预览…',
    }],

    copy: [{
      kind: 'copy',
      title: '/copy',
      selectedId: 'message-8',
      selectedIds: ['message-2', 'message-5'],
      notice: '已选 2 条消息',
      messages: Array.from({length: 12}, (_value, index) => ({
        id: `message-${index + 1}`,
        role: index % 2 === 0 ? 'user' : 'assistant',
        text: `第 ${index + 1} 条可复制消息，正文会在右栏按安全宽度换行显示。`,
        createdAt: `2026-05-19T10:${String(index).padStart(2, '0')}:00.000Z`,
        selected: index === 1 || index === 4
      })),
    }],

    diff: [{
      kind: 'diff',
      title: '/diff',
      source: {kind: 'git', label: 'git worktree'},
      notices: ['已忽略未跟踪文件'],
      selectedId: 'src/module-6.ts',
      files: Array.from({length: 12}, (_value, index) => createDiffFile(index))
    }],

    'file-picker': [{
      kind: 'file_picker',
      title: '@ 选择文件',
      currentDir: 'src/render/footer',
      query: 'sur',
      entries: [
        {kind: 'directory', name: '..', path: 'src/render', selectable: false, selected: false},
        {kind: 'text', name: 'command-surfaces.ts', path: 'src/render/footer/command-surfaces.ts', selectable: true, selected: true},
        {kind: 'text', name: 'copy-surface.ts', path: 'src/render/footer/copy-surface.ts', selectable: true, selected: false},
        {kind: 'text', name: 'diff-surface.ts', path: 'src/render/footer/diff-surface.ts', selectable: true, selected: false},
        {kind: 'image', name: 'preview.png', path: 'src/render/footer/preview.png', selectable: true, selected: false},
        {kind: 'pdf', name: 'spec.pdf', path: 'src/render/footer/spec.pdf', selectable: true, selected: false},
        {kind: 'unsupported', name: 'binary.bin', path: 'src/render/footer/binary.bin', selectable: false, selected: false}
      ],
      selectedId: 'src/render/footer/command-surfaces.ts',
      selectedPaths: ['src/render/footer/command-surfaces.ts'],
      previewMode: 'code',
      previewLines: Array.from({length: 20}, (_value, index) => `export function render${index}(): FooterLayout {`),
    }],

    skills: [{
      kind: 'skills',
      title: 'SKILLS',
      activeField: 'model',
      selectedIndex: 2,
      emptyLines: ['未发现可用 skill'],
      skills: Array.from({length: 6}, (_value, index) => ({
        name: `skill-${index + 1}`,
        description: `第 ${index + 1} 个 skill 的说明文本，会在安全宽度内截断`,
        sourceKind: index % 2 === 0 ? 'builtin' : 'project',
        sourcePath: `/Users/fixture/.echo/skills/skill-${index + 1}`,
        enabled: index % 2 === 0,
        modelLabel: index % 3 === 0 ? 'inherit' : 'gpt-fixture'
      })),
    }],

    prompts: [{
      kind: 'prompts',
      title: '预设提示词',
      mode: 'list',
      prompts: Array.from({length: 10}, (_value, index) => ({
        name: `preset-${index + 1}`,
        description: `第 ${index + 1} 条预设的说明文本，会在安全宽度内截断`,
        body: `第 ${index + 1} 条预设的正文。\n按「变更摘要」「测试」「风险」分节。`
      })),
      selectedIndex: 4,
      confirmIndex: 0,
    }, {
      kind: 'prompts',
      title: '编辑预设',
      mode: 'edit',
      prompts: [{name: 'preset-1', description: '生成 PR 说明', body: '第一行\n第二行'}],
      selectedIndex: 0,
      confirmIndex: 0,
      editingName: 'preset-1',
      draft: {
        name: 'preset-1',
        description: '生成 PR 说明',
        body: '第一行',
        focusIndex: 2,
        cursor: 4,
        editField: 'body',
        editText: '第一行\n第二行'
      },
    }, {
      kind: 'prompts',
      title: '删除预设',
      mode: 'deleteConfirm',
      prompts: [{name: 'preset-1', description: '生成 PR 说明', body: '第一行'}],
      selectedIndex: 0,
      confirmIndex: 1,
      editingName: 'preset-1',
    }],

    'mcp-overview': [{
      kind: 'mcp',
      view: 'overview',
      title: 'MCP',
      dirty: false,
      selectedId: 'server:beta',
      content: {entries: [
        {kind: 'toggle', entry: {id: 'global', label: 'MCP', status: 'enabled'}},
        {kind: 'item', entry: {id: 'server:alpha', title: 'alpha', detail: 'stdio · 3 tools · 2 resources · 1 prompts', status: 'enabled'}},
        {kind: 'item', entry: {id: 'server:beta', title: 'beta', detail: 'http · 0 tools · 0 resources · 0 prompts', status: 'disabled'}},
        {kind: 'item', entry: {id: 'server:gamma', title: 'gamma', detail: '配置无法解析 · 仅可查看诊断', status: 'enabled'}},
        {kind: 'action', entry: {id: 'addServer', title: '+ 新增 server'}},
        {kind: 'action', entry: {id: 'save', title: '保存并重载', detail: '写入 config.json'}}
      ]},
    }],

    'mcp-server': [{
      kind: 'mcp',
      view: 'server',
      title: 'MCP · alpha',
      dirty: true,
      selectedId: 'command',
      feedback: '已更新草稿',
      content: {entries: [
        {kind: 'fact', entry: {id: 'name', label: '名称', value: 'alpha'}},
        {kind: 'toggle', entry: {id: 'enabled', label: '启用', status: 'enabled'}},
        {kind: 'fact', entry: {id: 'transport', label: 'transport', value: 'stdio'}},
        {kind: 'fact', entry: {id: 'command', label: 'command', value: 'npx'}},
        {kind: 'fact', entry: {id: 'args', label: 'args', value: '2 项'}},
        {kind: 'fact', entry: {id: 'cwd', label: 'cwd', value: '/Users/fixture/project'}},
        {kind: 'fact', entry: {id: 'env', label: 'env', value: '1 项'}},
        {kind: 'fact', entry: {id: 'timeoutMs', label: 'timeoutMs', value: '30000 ms'}},
        {kind: 'action', entry: {id: 'inventory:tools', title: 'Tools', detail: '3 项'}},
        {kind: 'action', entry: {id: 'inventory:resources', title: 'Resources', detail: '0 项'}},
        {kind: 'action', entry: {id: 'inventory:templates', title: 'Resource templates', detail: '未初始化 · 仅可查看诊断', disabled: true}},
        {kind: 'action', entry: {id: 'inventory:prompts', title: 'Prompts', detail: '1 项'}},
        {kind: 'action', entry: {id: 'deleteServer', title: '删除该 server', detail: '从草稿移除', tone: 'danger'}},
        {kind: 'action', entry: {id: 'save', title: '保存并重载', detail: '有未保存改动'}}
      ]},
      editing: true,
      editingId: 'command',
      editText: 'npx -y alpha-server',
    }],

    'mcp-entries': [{
      kind: 'mcp',
      view: 'entries',
      title: 'MCP · alpha · env',
      dirty: true,
      selectedId: 'entry:1',
      content: {entries: [
        {kind: 'item', entry: {id: 'entry:0', title: 'API_TOKEN', detail: '••••'}},
        {kind: 'item', entry: {id: 'entry:1', title: 'BASE_URL', detail: '（将清空）'}},
        {kind: 'action', entry: {id: 'addEntry', title: '+ 新增条目'}}
      ]},
    }],

    'mcp-entry-detail': [{
      kind: 'mcp',
      view: 'entryDetail',
      title: 'MCP · alpha · 条目 1',
      dirty: true,
      selectedId: 'value',
      content: {entries: [
        {kind: 'fact', entry: {id: 'key', label: '键', value: 'API_TOKEN'}},
        {kind: 'fact', entry: {id: 'value', label: '值', value: '••••'}}
      ]},
      editing: true,
      editingId: 'value',
      editText: 'tvly-secret',
      editMasked: true,
    }],

    'mcp-inventory': [{
      kind: 'mcp',
      view: 'inventory',
      title: 'MCP · alpha · Tools',
      dirty: false,
      selectedId: 'inventory:0',
      content: {entries: [
        {kind: 'item', entry: {id: 'inventory:0', title: 'alpha_search', note: '只读 · 检索'}},
        {kind: 'item', entry: {id: 'inventory:1', title: 'alpha_write', note: '破坏性'}},
        {kind: 'item', entry: {id: 'inventory:2', title: 'alpha_list', note: '只读'}}
      ]},
    }],

    'mcp-error': [{
      kind: 'mcp',
      view: 'error',
      title: 'MCP',
      dirty: true,
      selectedId: 'issue:0',
      error: '草稿存在需要修正的问题',
      content: {entries: [
        {kind: 'fact', entry: {id: 'issue:0', label: 'beta', value: '缺少 url'}},
        {kind: 'fact', entry: {id: 'issue:1', label: 'gamma', value: 'command 不能为空'}}
      ]},
    }],

    'mcp-confirm': [{
      kind: 'mcp',
      view: 'deleteConfirm',
      title: 'MCP',
      dirty: true,
      selectedId: 'confirm:cancel',
      content: {entries: [
        {kind: 'action', entry: {id: 'confirm:accept', title: '确认删除 alpha', tone: 'danger'}},
        {kind: 'action', entry: {id: 'confirm:cancel', title: '取消'}}
      ]},
    }],

    'memory-types': [{
      kind: 'memory',
      title: 'MEMORY',
      mode: 'list',
      section: 'types',
      selectedId: 'type:user',
      itemCounts: {user: 3, global: 2, project: 1},
      content: {entries: [
        {kind: 'item', entry: {id: 'type:user', title: 'User memories', detail: '3 items'}},
        {kind: 'item', entry: {id: 'type:global', title: 'Agent memories · global', detail: '2 items'}},
        {kind: 'item', entry: {id: 'type:project', title: 'Agent memories · project', detail: '1 items'}}
      ]},
    }],

    'memory-user-list': [{
      kind: 'memory',
      title: 'USER MEMORIES',
      mode: 'list',
      section: 'user-list',
      selectedId: 'entry:memory-2',
      content: {entries: [
        {kind: 'item', entry: {id: 'entry:memory-1', title: '偏好使用中文回答，并在回答前先确认实现方案。', status: 'enabled'}},
        {kind: 'item', entry: {id: 'entry:memory-2', title: '不要擅自提交代码', status: 'disabled'}},
        {kind: 'action', entry: {id: 'action:add-user', title: '+ 新增 memory'}}
      ]},
    }],

    'memory-user-detail': [{
      kind: 'memory',
      title: 'USER MEMORY',
      mode: 'list',
      section: 'user-detail',
      selectedId: 'toggle:enabled',
      detailContent: '偏好使用中文回答，并在回答前先确认实现方案。\n第二段说明：不要擅自进入代码实现环节。',
      content: {entries: [
        {kind: 'toggle', entry: {id: 'toggle:enabled', label: '启用', status: 'enabled'}},
        {kind: 'action', entry: {id: 'action:edit-user', title: '编辑内容'}},
        {kind: 'action', entry: {id: 'action:delete-user', title: '删除 memory', tone: 'danger'}}
      ]},
    }],

    'memory-catalog-list': [{
      kind: 'memory',
      title: 'AGENT CATALOGS · project',
      mode: 'list',
      section: 'catalog-list',
      scope: 'project',
      selectedId: 'entry:catalog-1',
      content: {entries: [
        {kind: 'item', entry: {id: 'entry:catalog-1', title: 'rendering', detail: '代码评审时的稳定约定', status: 'enabled'}},
        {kind: 'item', entry: {id: 'entry:catalog-2', title: 'build-tips', detail: '构建相关的注意事项', status: 'disabled'}},
        {kind: 'action', entry: {id: 'action:add-catalog', title: '+ 新建 catalog'}}
      ]},
    }],

    'memory-catalog-detail': [{
      kind: 'memory',
      title: 'CATALOG · rendering',
      mode: 'list',
      section: 'catalog-detail',
      scope: 'project',
      selectedId: 'entry:item-1',
      content: {entries: [
        {kind: 'fact', entry: {id: 'field:name', label: '名称', value: 'rendering'}},
        {kind: 'fact', entry: {id: 'field:description', label: '描述', value: '代码评审时的稳定约定'}},
        {kind: 'toggle', entry: {id: 'toggle:enabled', label: '启用', status: 'enabled'}},
        {kind: 'item', entry: {id: 'entry:item-1', title: '先读再改', status: 'enabled'}},
        {kind: 'item', entry: {id: 'entry:item-2', title: '保持注释中文', status: 'disabled'}},
        {kind: 'action', entry: {id: 'action:add-item', title: '+ 新增 item'}},
        {kind: 'action', entry: {id: 'action:edit-catalog', title: '编辑 catalog'}},
        {kind: 'action', entry: {id: 'action:delete-catalog', title: '删除 catalog', tone: 'danger'}}
      ]},
    }],

    'memory-catalog-form': [{
      kind: 'memory',
      title: 'EDIT CATALOG · project',
      mode: 'edit',
      section: 'catalog-detail',
      scope: 'project',
      selectedId: '',
      editText: 'review-notes',
      editCursor: 4,
      catalogForm: {
        fields: [
          {label: '名称', text: 'review-notes', cursor: 12},
          {label: '描述', text: '代码评审时的稳定约定', cursor: 5}
        ],
        selectedIndex: 1
      },
      content: {entries: []},
    }],

    'memory-delete-confirm': [{
      kind: 'memory',
      title: 'USER MEMORY · 确认删除',
      mode: 'deleteConfirm',
      section: 'user-detail',
      selectedId: 'option:cancel',
      content: {entries: [
        {kind: 'fact', entry: {id: 'field:delete-target', label: '目标', value: '不要擅自提交代码'}},
        {kind: 'action', entry: {id: 'option:cancel', title: '取消'}},
        {kind: 'action', entry: {id: 'option:delete', title: '删除', tone: 'danger'}}
      ]},
      error: '这是一条不可恢复的操作',
    }],

    'hooks-events': [{
      kind: 'hooks',
      title: 'HOOKS · 事件',
      mode: 'events',
      eventIndex: 0,
      entryIndex: 0,
      selectedEvent: 'assistant_turn_start',
      events: [
        {event: 'assistant_turn_start', count: 2},
        {event: 'assistant_turn_end', count: 1},
        {event: 'tool_call_start', count: 0},
        {event: 'tool_call_end', count: 0},
        {event: 'compaction_end', count: 1}
      ],
      entries: [],
      diagnostics: ['hooks.json: 未知事件名 legacy_event'],
    }],

    'hooks-entries': [{
      kind: 'hooks',
      title: 'HOOKS · assistant_turn_start',
      mode: 'entries',
      eventIndex: 0,
      entryIndex: 1,
      selectedEvent: 'assistant_turn_start',
      events: [{event: 'assistant_turn_start', count: 2}],
      entries: [
        {command: 'echo start', enabled: true, timeoutMs: 5000},
        {command: 'printf "turn %s\\n" "$ECHO_EVENT"', enabled: false, timeoutMs: 1500}
      ],
    }],

    'hooks-entry-detail': [{
      kind: 'hooks',
      title: 'HOOKS · entry',
      mode: 'entryDetail',
      eventIndex: 0,
      entryIndex: 1,
      detailIndex: 0,
      selectedEvent: 'assistant_turn_start',
      events: [{event: 'assistant_turn_start', count: 2}],
      entries: [{command: 'printf "turn %s\\n" "$ECHO_EVENT" && echo done', enabled: false, timeoutMs: 1500}],
      error: '上一次测试超时',
    }],

    'agents-list': [{
      kind: 'agents',
      title: 'AGENTS · project',
      mode: 'list',
      activeTab: 'project',
      tabs: [
        {id: 'overview', label: '概览'},
        {id: 'project', label: '项目'},
        {id: 'user', label: '用户'},
        {id: 'builtin', label: '内置'}
      ],
      notice: '委派工具已关闭',
      stats: {agentCount: 3, enabledCount: 1, disabledCount: 1, issueCount: 1},
      summary: {
        title: 'reviewer',
        description: '代码评审专用子 Agent',
        status: 'active',
        sourceKind: 'project',
        diagnostics: [],
        fields: [
          {label: '模型', value: 'gpt-fixture'},
          {label: 'effort', value: 'inherit'},
          {label: '工具', value: 'readonly'},
          {label: 'Skills', value: '2 个'}
        ]
      },
      selectedId: 'agent:project:reviewer',
      content: {entries: [
        {kind: 'item', entry: {
          id: 'agent:builtin:explorer',
          title: 'explorer',
          status: 'active',
          badges: [{kind: 'enablement', value: 'enabled'}, {kind: 'source', value: 'builtin'}, {kind: 'capability', value: 'readonly'}]
        }},
        {kind: 'item', entry: {
          id: 'agent:project:reviewer',
          title: 'reviewer',
          status: 'active',
          badges: [{kind: 'enablement', value: 'disabled'}, {kind: 'source', value: 'project'}, {kind: 'capability', value: 'readonly'}]
        }},
        {kind: 'item', entry: {
          id: 'agent:user:worker',
          title: 'worker',
          status: 'shadowed',
          badges: [{kind: 'enablement', value: 'unavailable'}, {kind: 'source', value: 'user'}, {kind: 'capability', value: 'general'}]
        }},
        {kind: 'item', entry: {id: 'overview:diagnostic:0', title: 'legacy_field', status: 'diagnostic'}},
        {kind: 'action', entry: {id: 'create:project', title: '新建 Agent', detail: '在 project scope 创建规范化 Markdown 定义'}}
      ]},
    }],

    'agents-detail': [{
      kind: 'agents',
      title: 'AGENT · reviewer',
      mode: 'detail',
      activeTab: 'project',
      tabs: [{id: 'project', label: '项目'}],
      selectedId: 'actions:delete',
      feedback: '已保存',
      content: {entries: [
        {group: 'identity', kind: 'fact', entry: {id: 'identity:name', label: '名称', value: 'reviewer', readonly: true}},
        {group: 'identity', kind: 'fact', entry: {id: 'identity:source', label: '来源', value: 'project', readonly: true}},
        {group: 'policy', kind: 'fact', entry: {id: 'policy:model', label: '模型', value: 'gpt-fixture'}},
        {group: 'policy', kind: 'fact', entry: {id: 'policy:effort', label: 'effort', value: 'inherit'}},
        {group: 'capability', kind: 'item', entry: {id: 'capability:tools', title: 'read_files', selected: true}},
        {group: 'capability', kind: 'action', entry: {id: 'capability:skills', title: 'Skills 策略'}},
        {group: 'capability', kind: 'action', entry: {id: 'capability:instructions', title: '编辑 instructions'}},
        {group: 'actions', kind: 'action', entry: {id: 'actions:enable', title: '全局启用'}},
        {group: 'actions', kind: 'action', entry: {id: 'actions:delete', title: '删除 Agent', tone: 'danger'}}
      ]},
    }],

    'agents-tools': [{
      kind: 'agents',
      title: 'AGENT · reviewer · tools',
      mode: 'tools',
      activeTab: 'project',
      tabs: [{id: 'project', label: '项目'}],
      selectedId: 'tool:apply_patch',
      content: {entries: [
        {group: 'capability', kind: 'item', entry: {id: 'tool:read_files', title: 'read_files', selected: true}},
        {group: 'capability', kind: 'item', entry: {id: 'tool:grep', title: 'grep', selected: true}},
        {group: 'capability', kind: 'item', entry: {id: 'tool:apply_patch', title: 'apply_patch', selected: false, detail: '当前 capability 不允许，保存前必须取消选择', status: 'invalid'}},
        {group: 'actions', kind: 'action', entry: {id: 'confirm:cancel', title: '取消'}},
        {group: 'actions', kind: 'action', entry: {id: 'confirm:save', title: '保存'}}
      ]},
    }],

    'tasks-list': [{
      kind: 'tasks',
      title: 'TASKS · 3 个任务',
      mode: 'list',
      selectedIndex: 1,
      tasks: [createTaskView(0), createTaskView(1), createTaskView(2)],
    }],

    'tasks-detail': [{
      kind: 'tasks',
      title: 'TASK · bash-2',
      mode: 'detail',
      selectedIndex: 1,
      tasks: [createTaskView(0), createTaskView(1)],
      logLines: Array.from({length: 18}, (_value, index) => `[build] chunk ${index + 1} emitted`),
      logTruncated: true,
    }],

    'tasks-confirm': [{
      kind: 'tasks',
      title: 'TASK · bash-1 · 确认停止',
      mode: 'confirmStop',
      selectedIndex: 0,
      tasks: [createTaskView(0)],
      error: '该任务仍可能写入工作区',
    }],

    'config-general': [{
      kind: 'config',
      view: 'general',
      activeTab: 'general',
      tabs: TABS,
      state: {
        approvalModelProfiles: [{id: 'approval-1', model: 'gpt-fixture', provider: 'fixture'}],
        draft: DEFAULT_APP_SETTINGS,
        initialDraftFingerprint: 'fixture-fingerprint',
        selectedIndex: 2,
        systemPromptSummary: {kind: 'project'}
      }
    }],

    'config-models': [{
      kind: 'config',
      view: 'models',
      activeTab: 'models',
      tabs: [{id: 'general', label: '常规', status: 'dirty'}, ...TABS.slice(1)],
      state: {
        draft: {
          providers: [{
            id: 'fixture',
            label: 'Fixture Provider',
            preset: 'openai-responses',
            apiKey: 'sk-fixture-key',
            baseURL: 'https://example.test/v1',
            headers: {'X-Fixture': '1'},
            models: [
              {id: 'fixture-model-1', model: 'gpt-fixture', contextWindow: 128000},
              {id: 'fixture-model-2', model: 'gpt-fixture-mini', reasoning: {effort: 'high'}}
            ]
          }],
          selectedModelId: 'fixture-model-1',
          rootConfig: {}
        },
        editBuffer: 'gpt-fixture',
        editReplacePending: false,
        formIndex: 2,
        headerDetailIndex: 0,
        headerIndex: 0,
        initialDraftFingerprint: 'fixture-fingerprint',
        modelDetailIndex: 1,
        modelIndex: 0,
        presetIndex: 0,
        providerIndex: 0,
        mode: 'list',
        feedback: '已读取模型列表',
        modelList: {models: [{id: 'gpt-fixture'}, {id: 'gpt-fixture-mini'}], requestId: 1, selectedIndex: 0, status: 'ready'}
      },
      rows: [{kind: 'preset'}, {kind: 'field', field: 'apiKey'}, {kind: 'headers'}, {kind: 'model', modelIndex: 0}, {kind: 'model', modelIndex: 1}, {kind: 'addModel'}, {kind: 'save'}]
    }],

    'config-tools': [{
      kind: 'config',
      view: 'tools',
      activeTab: 'tools',
      tabs: TABS,
      state: {
        draft: {disabledTools: ['web_search']},
        items: [
          {names: ['read_files'], label: '读取文件', description: '读取本地文件内容', available: true},
          {names: ['grep'], label: '搜索文件', description: '按模式搜索工作区', available: true},
          {names: ['web_search'], label: '网页搜索', description: '调用搜索引擎', available: false},
          {names: ['apply_patch'], label: '应用补丁', description: '按 hunk 修改文件', available: true},
          {names: ['mcp__alpha__search'], label: 'alpha · search', description: 'MCP 工具', available: true, serverName: 'alpha'}
        ],
        initialDraftFingerprint: 'fixture-fingerprint',
        selectedIndex: 2
      }
    }],

    'config-sandbox': [{
      kind: 'config',
      view: 'sandbox',
      activeTab: 'general',
      tabs: TABS,
      state: {
        draft: {mode: 'workspace-write', network: false, extraWritablePaths: ['/Users/fixture/data']},
        initialDraftFingerprint: 'fixture-fingerprint',
        selectedIndex: 2,
        feedback: '已保存'
      }
    }],

    'config-appearance': [{
      kind: 'config',
      view: 'appearance',
      activeTab: 'appearance',
      tabs: TABS,
      state: {
        selectedIndex: 1,
        themes: [
          {id: 'default', label: 'Echo Default', description: '默认青色渲染主题。', selected: false},
          {id: 'graphite', label: 'Graphite', description: '低饱和灰阶主题。', selected: true},
          {id: 'paper-light', label: 'Paper Light', description: '浅色纸张主题。', selected: false}
        ]
      }
    }],

    'config-system-prompt': [{
      kind: 'config',
      view: 'systemPrompt',
      activeTab: 'general',
      tabs: TABS,
      state: {
        mode: 'menu',
        sourceKind: 'project',
        baseContent: Array.from({length: 20}, (_value, index) => `系统提示词第 ${index + 1} 行：说明运行时约束。`).join('\n'),
        global: {exists: true, filePath: '/Users/fixture/.echo/SYSTEM.md', lines: 4, content: '全局覆盖'},
        project: {exists: false, filePath: '/Users/fixture/project/SYSTEM.md', lines: 0},
        dynamicSections: [
          {label: 'Runtime environment', detail: 'cwd、node 版本与平台', estimatedTokens: 120},
          {label: 'Skill catalog', detail: '8 个 enabled skill', estimatedTokens: 640}
        ],
        menuRows: [
          {id: 'view', available: true},
          {id: 'editProject', available: true},
          {id: 'editGlobal', available: true},
          {id: 'deleteProject', available: false},
          {id: 'deleteGlobal', available: true},
          {id: 'back', available: true}
        ],
        selectedIndex: 1,
        target: 'project',
        pendingOverwrites: false
      }
    }],

    'config-error': [{
      kind: 'config',
      view: 'error',
      activeTab: 'models',
      tabs: [{id: 'general', label: '常规'}, {id: 'models', label: '模型与 Provider', status: 'error'}],
      error: 'llm.models[0].model 不能为空'
    }],

    context: [{
      kind: 'context',
      title: 'CONTEXT',
      usage: {
        usedTokens: 48_320,
        contextWindow: 128_000,
        source: 'provider',
        segments: [
          {category: 'system', tokens: 2_400},
          {category: 'memory', tokens: 1_200},
          {category: 'skills', tokens: 3_600},
          {category: 'tools', tokens: 4_800},
          {category: 'messages', tokens: 33_000},
          {category: 'reasoning', tokens: 3_320}
        ]
      },
    }],

    'usage-daily': [{
      kind: 'usage',
      title: '/usage',
      view: 'daily',
      offset: 2,
      selectedIndex: 6,
      modelUsage: [],
      dailyUsage: Array.from({length: 14}, (_value, index) => ({
        localDay: `2026-05-${String(index + 1).padStart(2, '0')}`,
        inputTokens: 12_000 + index * 1_100,
        outputTokens: 3_000 + index * 240,
        cacheCreationInputTokens: 900 + index * 20,
        cacheReadInputTokens: 6_000 + index * 500,
        uncachedInputTokens: 5_100 + index * 580,
        totalTokens: 15_000 + index * 1_340,
        eventCount: 4 + index,
        hitRate: 0.32 + index * 0.01
      })),
    }],

    'usage-day-models': [{
      kind: 'usage',
      title: '/usage · 2026-05-07',
      view: 'dayModels',
      offset: 0,
      selectedIndex: 6,
      dailyUsage: [
        {
          localDay: '2026-05-07',
          inputTokens: 18_000,
          outputTokens: 4_500,
          cacheCreationInputTokens: 1_000,
          cacheReadInputTokens: 9_000,
          uncachedInputTokens: 8_000,
          totalTokens: 22_500,
          eventCount: 11,
          hitRate: 0.5
        }
      ],
      modelUsage: [
        {providerId: 'fixture', providerType: 'openai-responses', model: 'gpt-fixture', inputTokens: 12_000, outputTokens: 3_000, cacheCreationInputTokens: 600, cacheReadInputTokens: 6_000, uncachedInputTokens: 5_400, totalTokens: 15_000, eventCount: 7, hitRate: 0.5, share: 0.66},
        {providerId: 'fixture', providerType: 'anthropic', model: 'claude-fixture', inputTokens: 6_000, outputTokens: 1_500, cacheCreationInputTokens: 400, cacheReadInputTokens: 3_000, uncachedInputTokens: 2_600, totalTokens: 7_500, eventCount: 4, hitRate: 0.5, share: 0.34}
      ],
    }],

    'status-overview': [{
      kind: 'status',
      title: '/status',
      page: 'overview',
      compactionScroll: 0,
      todoScroll: 0,
      snapshot: createStatusSnapshot(),
      usage: {status: 'available', primary: {usedPercent: 62, resetAt: 1_779_000_000_000}, secondary: {usedPercent: 18, resetAt: 1_780_000_000_000}},
      deepseekBalance: {status: 'not_applicable'},
      opencodeUsage: {status: 'not_applicable'},
    }],

    'status-compaction': [{
      kind: 'status',
      title: '/status · 压缩摘要',
      page: 'compaction',
      compactionScroll: 1,
      todoScroll: 0,
      snapshot: createStatusSnapshot(),
      usage: {status: 'loading'},
      deepseekBalance: {status: 'unavailable', error: 'fixture-provider 不支持余额查询'},
      opencodeUsage: {status: 'not_applicable'},
    }],

    'status-todos': [{
      kind: 'status',
      title: '/status · Todo',
      page: 'todos',
      compactionScroll: 0,
      todoScroll: 0,
      snapshot: createStatusSnapshot(),
      usage: {status: 'not_applicable'},
      deepseekBalance: {status: 'not_applicable'},
      opencodeUsage: {status: 'available', windows: [{name: 'rolling', status: 'active', percent: 34, resetsAtMs: 1_779_500_000_000}]},
    }],

    'config-status-line': [{
      kind: 'config',
      view: 'statusLine',
      activeTab: 'general',
      tabs: TABS,
      segments: SEGMENTS,
      state: {selectedIndex: 3, feedback: '已保存'}
    }]
  };
}

module.exports = {createSurfaceFixtures};
