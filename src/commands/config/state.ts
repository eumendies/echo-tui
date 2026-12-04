import type {MainAgentToolsConfig} from '../../config/main-agent-tools-config';
import {getProviderPreset, providerRequiresApiKey} from '../../config/provider-presets';
import {normalizeConfigDraft} from '../../config/llm-config-editor';
import {STATUS_LINE_SEGMENT_KEYS, type StatusLineSegment} from '../../config/app-settings-config';
import {REASONING_EFFORTS} from '../../types/agent';

import type {
  AppearanceConfigState,
  CommandConfigSaveChanges,
  CommandConfigSaveResult,
  ConfigCommandState,
  ConfigCommandSurface,
  ConfigFormRow,
  ConfigModelDraft,
  ConfigProviderDraft,
  ConfigSurfaceTab,
  ConfigTabId,
  GeneralConfigState,
  LlmConfigDraft,
  SandboxConfigDraft,
  SandboxConfigState,
  StatusLineConfigRowId,
  StatusLineConfigState,
  SystemPromptConfigState,
  SystemPromptDynamicSection,
  SystemPromptMenuRow,
  SystemPromptMenuRowId,
  SystemPromptSummary,
  ToolApprovalModelProfile,
  ToolsConfigState
} from '../../types/command';
import type {SystemPromptSnapshot, SystemPromptTarget} from '../../types/agent';
import type {MainAgentToolCatalogEntry} from '../../types/tool';
import type {AppSettings} from '../../config/app-settings-config';
import type {ReasoningEffort} from '../../types/agent';

type ConfigStateSlot<T> = {
  error?: string;
  state?: T;
};

type ConfigCommandData = {
  activeTab: ConfigTabId;
  appearance?: ConfigStateSlot<AppearanceConfigState>;
  discardConfirm?: {
    dirtyTabs: string[];
    selectedIndex: number;
  };
  general?: ConfigStateSlot<GeneralConfigState>;
  models?: ConfigStateSlot<ConfigCommandState>;
  sandbox?: ConfigStateSlot<SandboxConfigState>;
  sandboxOpen?: boolean; // 沙箱子面板是否处于打开状态；未打开时数据仍用于常规入口行摘要。
  statusLine?: StatusLineConfigState; // 常规 Tab 内状态栏显示项子面板的焦点状态；省略表示未进入。
  systemPrompt?: SystemPromptConfigState; // 常规 Tab 内的系统提示词子视图；与 Tab 草稿互不影响。
  tools?: ConfigStateSlot<ToolsConfigState>; // 主 Agent 工具页的独立草稿或读取错误。
};

const GENERAL_CONFIG_BASE_ROW_IDS = [
  'compactionThreshold',
  'skillCatalogRatio',
  'slashSuggestionLimit',
  'reasoningSummary',
  'statusLine',
  'historyRenderLineLimit',
  'mouseInteraction',
  'renderMode',
  'defaultInteractionMode',
  'autoCompressImages',
  'checkUpdatesOnStartup',
  'toolApprovalMode',
  'titleModel',
  'instructionFile',
  'systemPrompt',
  'activeTurnMessagePolicy',
  'sandbox',
  'save'
] as const;

export type GeneralConfigRowId = typeof GENERAL_CONFIG_BASE_ROW_IDS[number] | 'toolApprovalModel';

/** 常规页的语义分组：分组与行顺序由 command 层给出，列宽与排版由渲染层决定。 */
export type GeneralConfigGroup = {
  id: string; // 分组稳定标识。
  label: string; // 分组标题。
  rowIds: GeneralConfigRowId[]; // 该组当前实际存在的设置行。
};

const GENERAL_CONFIG_GROUP_DEFINITIONS: ReadonlyArray<{id: string; label: string; rows: readonly GeneralConfigRowId[]}> = [
  {id: 'session', label: '会话与界面', rows: ['renderMode', 'historyRenderLineLimit', 'checkUpdatesOnStartup', 'autoCompressImages', 'mouseInteraction', 'defaultInteractionMode', 'activeTurnMessagePolicy', 'reasoningSummary']},
  {id: 'context', label: '上下文与预算', rows: ['compactionThreshold', 'skillCatalogRatio', 'slashSuggestionLimit']},
  {id: 'approval', label: '工具与审批', rows: ['toolApprovalMode', 'toolApprovalModel', 'titleModel']},
  {id: 'project', label: '项目与提示词', rows: ['instructionFile', 'systemPrompt']},
  {id: 'statusline', label: '状态栏', rows: ['statusLine']},
  {id: 'sandbox', label: '沙箱', rows: ['sandbox']},
  {id: 'save', label: '保存', rows: ['save']}
];

/**
 * 根据常规草稿投影当前真实行集合；handler 和 renderer 必须共享该结果以避免动态焦点错位。
 */
function getGeneralConfigRowIds(state: Pick<GeneralConfigState, 'draft'>): GeneralConfigRowId[] {
  const rows = [...GENERAL_CONFIG_BASE_ROW_IDS] as GeneralConfigRowId[];
  if (state.draft.toolApprovalMode === 'auto') {
    rows.splice(rows.indexOf('toolApprovalMode') + 1, 0, 'toolApprovalModel');
  }
  return rows;
}

/** 投影当前草稿下实际可用的分组；动态审批模型行不存在时不会出现在组内。 */
export function getGeneralConfigGroups(state: Pick<GeneralConfigState, 'draft'>): GeneralConfigGroup[] {
  const present = new Set(getGeneralConfigRowIds(state));
  return GENERAL_CONFIG_GROUP_DEFINITIONS
    .map((group) => ({id: group.id, label: group.label, rowIds: group.rows.filter((rowId) => present.has(rowId))}))
    .filter((group) => group.rowIds.length > 0);
}

/**
 * 状态栏显示项子面板的固定行集合：六个 segment 开关加一行保存动作。
 * handler 与 renderer 共用该投影，行顺序与配置面板展示顺序一致。
 */
function getStatusLineConfigRowIds(): StatusLineConfigRowId[] {
  return [...STATUS_LINE_SEGMENT_KEYS, 'save'];
}

function createInitialStatusLineConfigState(): StatusLineConfigState {
  return {selectedIndex: 0};
}

const CONFIG_TABS: ReadonlyArray<{id: ConfigTabId; label: string}> = [
  {id: 'general', label: '常规'},
  {id: 'models', label: '模型与 Provider'},
  {id: 'tools', label: '工具'},
  {id: 'appearance', label: '外观'}
];

// 状态栏与沙箱档位的展示文案：两套渲染层共用一份，避免措辞静默分叉。
const STATUS_LINE_SEGMENT_LABELS: Record<StatusLineSegment, string> = {
  approval: '全部工具已授权',
  contextUsage: '上下文用量',
  dir: '目录',
  effort: '推理强度',
  model: '模型',
  rate: '输出速率',
  title: '会话标题'
};

const SANDBOX_MODE_LABELS: Record<SandboxConfigDraft['mode'], string> = {
  off: '关闭',
  'read-only': '只读',
  'workspace-write': '工作区可写'
};

const CONFIG_MODEL_EFFORT_OPTIONS: readonly (ReasoningEffort | undefined)[] = [undefined, ...REASONING_EFFORTS];

/**
 * 读取模型草稿中的有效默认 effort；未知手写值按未设置展示，等待用户重新选择。
 */
function getConfigModelReasoningEffort(model: ConfigModelDraft | undefined): ReasoningEffort | undefined {
  const effort = model?.reasoning?.effort;
  return typeof effort === 'string' && (REASONING_EFFORTS as readonly string[]).includes(effort)
    ? effort as ReasoningEffort
    : undefined;
}

/**
 * 更新单个模型的默认 effort，同时保留 summary 等其它 reasoning 配置。
 */
function setConfigModelReasoningEffort(model: ConfigModelDraft, effort: ReasoningEffort | undefined): void {
  const reasoning = {...(model.reasoning || {})};

  if (effort === undefined) {
    delete reasoning.effort;
  } else {
    reasoning.effort = effort;
  }

  model.reasoning = Object.keys(reasoning).length > 0 ? reasoning : undefined;
}

function configProviderSupportsReasoningEffort(provider: ConfigProviderDraft | undefined): boolean {
  const preset = provider ? getProviderPreset(provider.preset) : undefined;
  return Boolean(preset && preset.agentType !== 'fake');
}

/**
 * 把配置中心 command data 投影为当前 Tab 的只读 surface 快照。
 */
function createConfigSurface(data: ConfigCommandData): ConfigCommandSurface {
  const tabs = createConfigTabs(data);

  if (data.discardConfirm) {
    return {
      kind: 'config',
      view: 'discardConfirm',
      activeTab: data.activeTab,
      tabs,
      dirtyTabs: [...data.discardConfirm.dirtyTabs],
      selectedIndex: data.discardConfirm.selectedIndex
    };
  }

  if (data.systemPrompt) {
    return {
      kind: 'config',
      view: 'systemPrompt',
      activeTab: data.activeTab,
      tabs,
      state: structuredClone(data.systemPrompt)
    };
  }

  if (data.statusLine && data.general?.state) {
    return {
      kind: 'config',
      view: 'statusLine',
      activeTab: data.activeTab,
      tabs,
      state: structuredClone(data.statusLine),
      segments: {...data.general.state.draft.statusLineSegments}
    };
  }

  if (data.sandboxOpen) {
    if (data.sandbox?.state) {
      return {kind: 'config', view: 'sandbox', activeTab: data.activeTab, tabs, state: structuredClone(data.sandbox.state)};
    }

    return {
      kind: 'config',
      view: 'error',
      activeTab: data.activeTab,
      tabs,
      error: data.sandbox?.error || '沙箱设置不可用'
    };
  }

  const slot = data[data.activeTab];
  if (slot?.error) {
    return {kind: 'config', view: 'error', activeTab: data.activeTab, tabs, error: slot.error};
  }

  if (data.activeTab === 'general' && data.general?.state) {
    return {
      kind: 'config',
      view: 'general',
      activeTab: data.activeTab,
      tabs,
      state: {...structuredClone(data.general.state), sandboxSummary: formatSandboxSummary(data.sandbox)}
    };
  }

  if (data.activeTab === 'models' && data.models?.state) {
    return {
      kind: 'config',
      view: 'models',
      activeTab: data.activeTab,
      tabs,
      state: cloneConfigState(data.models.state),
      rows: getConfigRows(data.models.state)
    };
  }

  if (data.activeTab === 'appearance' && data.appearance?.state) {
    const statusLineSegments = data.general?.state?.draft.statusLineSegments;
    return {
      kind: 'config',
      view: 'appearance',
      activeTab: data.activeTab,
      tabs,
      state: {...structuredClone(data.appearance.state), ...(statusLineSegments ? {statusLineSegments: {...statusLineSegments}} : {})}
    };
  }

  if (data.activeTab === 'tools' && data.tools?.state) {
    return {kind: 'config', view: 'tools', activeTab: data.activeTab, tabs, state: structuredClone(data.tools.state)};
  }

  return {kind: 'config', view: 'error', activeTab: data.activeTab, tabs, error: '配置页面未初始化'};
}

/** 常规页「沙箱设置」入口行摘要：只投影数量与档位，不展开草稿内容。 */
function formatSandboxSummary(slot: ConfigCommandData['sandbox']): string {
  if (slot?.error) {
    return '读取失败';
  }

  if (!slot?.state) {
    return '打开设置';
  }

  const paths = slot.state.draft.extraWritablePaths.length;
  return `${SANDBOX_MODE_LABELS[slot.state.draft.mode]} · 网络${slot.state.draft.network ? '开' : '关'} · ${paths} 个目录`;
}

function createInitialConfigState(initialDraft: LlmConfigDraft): ConfigCommandState {
  const draft = normalizeConfigDraft(initialDraft);

  return {
    draft,
    editBuffer: '',
    editReplacePending: false,
    formIndex: 0,
    headerDetailIndex: 0,
    headerIndex: 0,
    initialDraftFingerprint: createDraftFingerprint(draft),
    mode: 'list',
    modelDetailIndex: 0,
    modelIndex: 0,
    presetIndex: 0,
    providerIndex: 0
  };
}

function createInitialGeneralConfigState(settings: AppSettings, approvalModelProfiles: ToolApprovalModelProfile[] = [], systemPromptSummary: SystemPromptSummary = {kind: 'builtin'}): GeneralConfigState {
  const draft = structuredClone(settings) as AppSettings;
  return {
    approvalModelProfiles: approvalModelProfiles.map((profile) => ({...profile})),
    draft,
    initialDraftFingerprint: createGeneralDraftFingerprint({draft}),
    savedRenderMode: draft.renderMode,
    selectedIndex: 0,
    systemPromptSummary
  };
}

/**
 * 把沙箱草稿挂到常规页并重算脏基线；只在初始化阶段调用，
 * 避免把已有未保存修改的常规草稿误标成“已保存”。
 */
function attachSandboxDraft(state: GeneralConfigState, draft: SandboxConfigDraft): GeneralConfigState {
  const next = {...state, sandbox: structuredClone(draft)};
  return {...next, initialDraftFingerprint: createGeneralDraftFingerprint(next)};
}

function createInitialAppearanceConfigState(themes: AppearanceConfigState['themes']): AppearanceConfigState {
  return {
    selectedIndex: Math.max(0, themes.findIndex((theme) => theme.selected)),
    themes: themes.map((theme) => ({...theme}))
  };
}

// 配置页只维护面向用户的短说明；候选名称来自轻量目录，模型完整描述仍由 handler 提供。
const TOOL_CONFIG_DESCRIPTIONS: Readonly<Record<string, string>> = {
  run_bash_command: '运行 Bash 命令（必选）',
  apply_patch: '应用文件补丁',
  edit_file: '替换文件内容',
  ask_user_questions: '向用户提问',
  glob: '查找文件路径',
  grep: '搜索文件内容',
  read_files: '读取文件与目录',
  use_skill: '加载技能说明',
  web_fetch: '获取网页内容',
  web_search: '搜索网页',
  run_subagent: '委派子 Agent',
  list_mcp_resources: '列出 MCP 资源',
  read_mcp_resource: '读取 MCP 资源'
};

/** 复制已归一化的 snapshot 草稿并投影中文配置行；Todo 只占一项，离线及未知偏好仍保留。 */
function createInitialToolsConfigState(initialDraft: MainAgentToolsConfig, catalog: MainAgentToolCatalogEntry[]): ToolsConfigState {
  const draft = structuredClone(initialDraft);
  const todoNames = ['create_todos', 'complete_todo'];
  const items: ToolsConfigState['items'] = [];
  for (const entry of catalog) {
    if (todoNames.includes(entry.name)) {
      if (!items.some((item) => item.names.includes('create_todos'))) {
        items.push({
          names: todoNames,
          label: 'Todo',
          description: '创建与完成任务',
          available: todoNames.every((name) => catalog.some((tool) => tool.name === name && tool.available))
        });
      }
    } else {
      items.push({
        names: [entry.name], label: entry.name,
        description: entry.unknown ? '未发现工具定义' : entry.serverName ? '调用 MCP 工具' : TOOL_CONFIG_DESCRIPTIONS[entry.name] || '调用内置工具',
        available: entry.available,
        ...(entry.serverName ? {serverName: entry.serverName} : {}),
        ...(entry.unknown ? {unknown: true} : {})
      });
    }
  }
  items.sort((left, right) => (left.serverName || '').localeCompare(right.serverName || ''));
  return {draft, items, selectedIndex: 0, initialDraftFingerprint: createToolsDraftFingerprint(draft)};
}

/** 禁用名单按集合比较，反复切换后不因插入顺序产生虚假的 dirty。 */
function createToolsDraftFingerprint(draft: MainAgentToolsConfig): string {
  return JSON.stringify([...draft.disabledTools].sort());
}

/** 工具页的脏跟踪不依赖其他 Tab 草稿或当前 MCP 可用性。 */
function isToolsConfigDirty(state: ToolsConfigState | undefined): boolean {
  return Boolean(state && createToolsDraftFingerprint(state.draft) !== state.initialDraftFingerprint);
}

/** 成功保存后只重置工具页的基线，保留焦点并明确运行快照边界。 */
function markToolsConfigSaved(state: ToolsConfigState): ToolsConfigState {
  return {...structuredClone(state), error: undefined, feedback: '✓ 主 Agent 工具已保存，下轮生效', initialDraftFingerprint: createToolsDraftFingerprint(state.draft)};
}

const SANDBOX_MODE_CYCLE: readonly SandboxConfigDraft['mode'][] = ['off', 'read-only', 'workspace-write'];

type SandboxConfigRowId = 'mode' | 'network' | 'header' | 'addPath' | 'save' | `path:${number}`;
// header:「额外可写目录」分组标题行,仅用于渲染分组,焦点移动时必须跳过它。

/**
 * 根据沙箱草稿投影当前真实行集合；handler 和 renderer 必须共享该结果以避免动态焦点错位。
 */
function getSandboxConfigRowIds(state: Pick<SandboxConfigState, 'draft'>): SandboxConfigRowId[] {
  const rows: SandboxConfigRowId[] = ['mode', 'network'];
  if (state.draft.extraWritablePaths.length > 0) {
    // 仅在存在路径行时插入标题行,让额外可写目录区在面板中自解释。
    rows.push('header');
  }
  state.draft.extraWritablePaths.forEach((_path, index) => rows.push(`path:${index}`));
  rows.push('addPath', 'save');
  return rows;
}

function createInitialSandboxConfigState(draft: SandboxConfigDraft): SandboxConfigState {
  return {
    draft,
    initialDraftFingerprint: createSandboxDraftFingerprint(draft),
    selectedIndex: 0
  };
}

function createSandboxDraftFingerprint(draft: SandboxConfigDraft): string {
  return JSON.stringify(draft);
}

/** 沙箱档位循环：两套 UI 共用同一取模语义，新增档位后不会只改到一边。 */
function cycleSandboxMode(draft: SandboxConfigDraft, direction: number): void {
  const currentIndex = SANDBOX_MODE_CYCLE.indexOf(draft.mode);
  const next = (Math.max(0, currentIndex) + direction + SANDBOX_MODE_CYCLE.length) % SANDBOX_MODE_CYCLE.length;
  draft.mode = SANDBOX_MODE_CYCLE[next];
}

function isSandboxConfigDirty(state: SandboxConfigState | undefined): boolean {
  return Boolean(state && createSandboxDraftFingerprint(state.draft) !== state.initialDraftFingerprint);
}

function markSandboxConfigSaved(state: SandboxConfigState): SandboxConfigState {
  return {
    ...structuredClone(state),
    error: undefined,
    feedback: '✓ 沙箱设置已保存',
    initialDraftFingerprint: createSandboxDraftFingerprint(state.draft)
  };
}

function cloneConfigState(state: ConfigCommandState): ConfigCommandState {
  return structuredClone(state);
}

function createDraftFingerprint(draft: LlmConfigDraft): string {
  return JSON.stringify({
    providers: draft.providers,
    selectedModelId: draft.selectedModelId
  });
}

function createGeneralDraftFingerprint(state: Pick<GeneralConfigState, 'draft' | 'sandbox'>): string {
  return JSON.stringify({draft: state.draft, sandbox: state.sandbox});
}

function isModelConfigDirty(state: ConfigCommandState | undefined): boolean {
  return Boolean(state && createDraftFingerprint(state.draft) !== state.initialDraftFingerprint);
}

function isGeneralConfigDirty(state: GeneralConfigState | undefined): boolean {
  return Boolean(state && createGeneralDraftFingerprint(state) !== state.initialDraftFingerprint);
}

function markModelConfigSaved(state: ConfigCommandState): ConfigCommandState {
  return {
    ...cloneConfigState(state),
    error: undefined,
    feedback: '✓ 模型配置已保存',
    initialDraftFingerprint: createDraftFingerprint(state.draft)
  };
}

function markGeneralConfigSaved(state: GeneralConfigState): GeneralConfigState {
  return {
    ...structuredClone(state),
    error: undefined,
    feedback: '✓ 常规设置已保存',
    savedRenderMode: state.draft.renderMode,
    initialDraftFingerprint: createGeneralDraftFingerprint(state)
  };
}

/** 常规草稿落盘结果：成功携带已标记保存的草稿，失败只携带原因，由调用方决定呈现位置。 */
type GeneralSaveOutcome =
  | {ok: true; state: GeneralConfigState; feedback: string} // 已落盘并清掉 error 的草稿。
  | {ok: false; error: string}; // 写入失败原因；整次事务未落盘，草稿保持不变。

/**
 * 写入常规草稿并生成反馈文案。
 *
 * 常规页、状态栏显示项子面板与 fullscreen 页面共用同一实现，避免某个入口漏掉
 * 「渲染模式需重启生效」这条提示，也避免落盘点分散后彼此漂移。
 * 保存器由调用方提供：inline 只提交 settings，fullscreen 用 saveConfigDomains
 * 把 settings 与 sandbox 作为同一次事务写盘。
 */
function saveGeneralConfigDraft(
  state: GeneralConfigState,
  save: (changes: CommandConfigSaveChanges) => CommandConfigSaveResult
): GeneralSaveOutcome {
  // 沙箱与常规设置作为同一次事务提交：一次读盘、一次原子写回。
  const result = save({settings: state.draft, ...(state.sandbox ? {sandbox: state.sandbox} : {})});
  const renderModeChanged = state.savedRenderMode !== state.draft.renderMode;

  if (!result.ok) {
    return {ok: false, error: result.error || '无法保存常规设置'};
  }

  const sandboxSaved = Boolean(state.sandbox);
  const feedback = renderModeChanged
    ? `✓ ${sandboxSaved ? '常规与沙箱设置' : '常规设置'}已保存；渲染模式需重启 echo-tui 生效`
    : `✓ ${sandboxSaved ? '常规与沙箱设置' : '常规设置'}已保存`;

  return {ok: true, state: {...markGeneralConfigSaved(state), feedback}, feedback};
}

function getConfigRows(state: ConfigCommandState): ConfigFormRow[] {
  const provider = state.draft.providers[state.providerIndex];

  if (!provider) {
    return [];
  }

  const preset = getProviderPreset(provider.preset);
  const rows: ConfigFormRow[] = [
    {kind: 'preset'},
    {kind: 'field', field: 'label'}
  ];

  if (!preset || providerRequiresApiKey(preset) || provider.apiKey !== '') {
    rows.push({kind: 'field', field: 'apiKey'});
  }

  if (!preset || preset.baseURLMode !== 'hidden') {
    rows.push({kind: 'field', field: 'baseURL'});
  }

  if (preset?.codexOAuth) {
    rows.push({kind: 'field', field: 'codexAuthFile'});
  }

  rows.push({kind: 'headers'});
  provider.models.forEach((_model, modelIndex) => rows.push({kind: 'model', modelIndex}));
  rows.push({kind: 'addModel'});
  rows.push({kind: 'listModels'});
  rows.push({kind: 'deleteProvider'});
  rows.push({kind: 'save'});
  return rows;
}

function createConfigTabs(data: ConfigCommandData): ConfigSurfaceTab[] {
  return CONFIG_TABS.map((tab) => {
    const slot = data[tab.id];
    const dirty = tab.id === 'general'
      ? isGeneralConfigDirty(data.general?.state) || isSandboxConfigDirty(data.sandbox?.state)
      : tab.id === 'models'
        ? isModelConfigDirty(data.models?.state)
        : tab.id === 'tools'
          ? isToolsConfigDirty(data.tools?.state)
          : false;
    return {
      ...tab,
      ...(slot?.error ? {status: 'error' as const} : dirty ? {status: 'dirty' as const} : {})
    };
  });
}

// 菜单按钮顺序固定；文件不存在时保留按钮位置，避免焦点跳动。
const SYSTEM_PROMPT_MENU_ROW_IDS: readonly SystemPromptMenuRowId[] = [
  'view',
  'editProject',
  'editGlobal',
  'deleteProject',
  'deleteGlobal',
  'back'
];

/**
 * 按文件事实计算按钮可用性；删除只在目标存在时可用，编辑同时承担新建。
 */
function createSystemPromptMenuRows(facts: Pick<SystemPromptConfigState, 'global' | 'project'>): SystemPromptMenuRow[] {
  return SYSTEM_PROMPT_MENU_ROW_IDS.map((id) => ({
    available: id === 'deleteProject' ? facts.project.exists : id === 'deleteGlobal' ? facts.global.exists : true,
    id
  }));
}

/**
 * 用文件快照覆盖事实字段；初始状态与写入后刷新共用同一实现。
 */
function withSystemPromptSnapshot(base: SystemPromptConfigState, snapshot: SystemPromptSnapshot, dynamicSections: SystemPromptDynamicSection[]): SystemPromptConfigState {
  return {
    ...base,
    baseContent: snapshot.baseContent,
    dynamicSections,
    global: snapshot.global,
    project: snapshot.project,
    sourceKind: snapshot.sourceKind,
    menuRows: createSystemPromptMenuRows(snapshot)
  };
}

const EMPTY_SYSTEM_PROMPT_STATE: SystemPromptConfigState = {
  baseContent: '',
  confirmIndex: 0,
  dynamicSections: [],
  global: {exists: false, filePath: '', lines: 0},
  menuRows: [],
  mode: 'menu',
  pendingOverwrites: false,
  project: {exists: false, filePath: '', lines: 0},
  selectedIndex: 0,
  sourceKind: 'builtin',
  target: 'project'
};

/**
 * 用文件快照创建子视图初始状态；进入时固定为 menu，避免残留上一轮阶段。
 */
function createInitialSystemPromptConfigState(snapshot: SystemPromptSnapshot, dynamicSections: SystemPromptDynamicSection[]): SystemPromptConfigState {
  return withSystemPromptSnapshot({...EMPTY_SYSTEM_PROMPT_STATE}, snapshot, dynamicSections);
}

/**
 * 删除某目标后的回落来源；确认框与成功提示共用同一口径。
 */
function describeSystemPromptFallback(state: Pick<SystemPromptConfigState, 'global' | 'project'>, deleted: SystemPromptTarget): string {
  if (deleted === 'project') {
    return state.global.exists ? `全局 ${state.global.filePath}` : '内置默认';
  }

  return state.project.exists ? `项目 ${state.project.filePath}` : '内置默认';
}

export {
  CONFIG_MODEL_EFFORT_OPTIONS,
  attachSandboxDraft,
  getGeneralConfigRowIds,
  getStatusLineConfigRowIds,
  SANDBOX_MODE_LABELS,
  STATUS_LINE_SEGMENT_LABELS,
  CONFIG_TABS,
  SANDBOX_MODE_CYCLE,
  cycleSandboxMode,
  cloneConfigState,
  configProviderSupportsReasoningEffort,
  createConfigSurface,
  createDraftFingerprint,
  createInitialAppearanceConfigState,
  createInitialConfigState,
  createInitialGeneralConfigState,
  createInitialSandboxConfigState,
  createInitialStatusLineConfigState,
  createInitialSystemPromptConfigState,
  createInitialToolsConfigState,
  createSystemPromptMenuRows,
  describeSystemPromptFallback,
  isToolsConfigDirty,
  markToolsConfigSaved,
  getConfigRows,
  getConfigModelReasoningEffort,
  getSandboxConfigRowIds,
  isGeneralConfigDirty,
  isModelConfigDirty,
  isSandboxConfigDirty,
  markGeneralConfigSaved,
  markModelConfigSaved,
  markSandboxConfigSaved,
  saveGeneralConfigDraft,
  setConfigModelReasoningEffort
  ,withSystemPromptSnapshot
};

export type {
  ConfigCommandData,
  ConfigStateSlot
};
