import {isDeepStrictEqual} from 'node:util';

import {INPUT_EVENTS} from '../input/event-types';
import * as composer from '../input/composer';
import {moveFocusId, resolveFocusId, resolveSelectionId, surfaceFocusIds} from '../types/command';
import {
  GENERAL_SUBAGENT_TOOL_CEILING,
  READONLY_SUBAGENT_TOOL_CEILING
} from '../agent/subagent/definition';
import {MAX_CUSTOM_SUBAGENT_BODY_BYTES, MAX_CUSTOM_SUBAGENT_DESCRIPTION_CODE_POINTS, SUBAGENT_EFFORT_POLICIES} from '../agent/subagent/manifest';
import {MAX_SUBAGENT_NAME_CODE_POINTS, isBuiltinSubagentName, isValidSubagentName} from '../agent/subagent/name';
import {selectSubagentEnablement} from '../agent/subagent/settings';

import type {ComposerState} from '../types/composer';
import type {
  AgentsCommandDraft,
  AgentsCommandSummary,
  AgentsCommandSurface,
  AgentsCommandTab,
  CommandAgentBuiltinPolicy,
  CommandAgentSkillInfo,
  CommandAgentsSnapshot,
  CommandHandler,
  CommandHost,
  CommandSession,
  SurfaceBadge,
  SurfaceContent,
  SurfaceFocusEntry,
  SurfaceStatus
} from '../types/command';
import type {InputEvent} from '../types/input';
import type {AgentManagementItem, AgentManagementScope} from '../agent/subagent/management-store';
import type {BuiltinSubagentName, BuiltinSubagentOverride} from '../agent/subagent/settings';
import type {CustomSubagentManifest} from '../agent/subagent/manifest';

type AgentsSelection = {
  name: string; // 当前详情对应的稳定 Agent 名称。
  sourceKind: 'builtin' | AgentManagementScope; // 当前详情的物理来源层级。
};

type AgentsCustomForm = {
  draft: AgentsCommandDraft; // 与已加载文件隔离的完整可编辑草稿。
  original: AgentsCommandDraft; // 最近成功保存的定义，用于避免未修改定义时重写 Markdown。
  fieldIndex: number; // 自定义表单当前可聚焦字段或动作行。
  fingerprint?: string; // 编辑已有定义时打开文件取得的乐观冲突指纹。
  kind: 'create' | 'edit'; // 当前表单是排他创建还是指纹更新。
  returnMode: 'detail' | 'list'; // 取消表单时返回的父层级。
  scope: AgentManagementScope; // 新文件或已有文件所在的受控 scope。
};

type AgentsBuiltinForm = {
  draft: Readonly<BuiltinSubagentOverride>; // 内置模型、effort 与 Skills 策略草稿。
  fieldIndex: number; // 内置策略表单当前字段或动作焦点。
  fingerprint: string | null; // 打开 sidecar 时的完整文件指纹；null 表示预期缺失。
  name: BuiltinSubagentName; // Explorer 或 Worker 固定名称。
  scope: AgentManagementScope; // 当前编辑的用户级或项目级 sidecar。
};

type AgentsEnablement = {
  value: boolean | undefined; // 当前二态草稿；undefined 表示来源异常，只读且不可伪默认启用。
  original: boolean | undefined; // 打开或最近成功保存的全局值；合法来源缺省为 true。
  fingerprint: string | null; // 整个 sidecar 最近成功写入的指纹。
};

type AgentsFieldEdit = {
  composer: ComposerState; // 当前 name/description 行内编辑器状态。
  field: 'name' | 'description'; // 提交后写回的自定义草稿字段。
  original: string; // Esc 取消字段编辑时恢复的原值。
};

type AgentsConfirmation = {
  kind: 'create' | 'delete' | 'removeOverride'; // 需要二次确认的破坏或排他创建动作。
  selectedIndex: number; // 0 固定为默认取消，1 才是明确执行动作。
  sourcePath: string; // 确认页显示的受控目标路径。
};

type AgentsManageData = {
  activeTab: AgentsCommandTab; // 当前顶层来源范围。
  builtinForm?: AgentsBuiltinForm; // 内置策略编辑中的隔离草稿。
  confirm?: AgentsConfirmation; // 当前默认取消的二次确认状态。
  customForm?: AgentsCustomForm; // 自定义定义创建或编辑草稿。
  edit?: AgentsFieldEdit; // 最内层行内字段编辑状态。
  enablement?: AgentsEnablement; // 一级详情持有的全局开关草稿，策略与定义子表单不重复持有。
  error?: string; // 最近一次校验、冲突或 I/O 失败提示。
  feedback?: string; // 成功刷新后的下一 turn 生效提示。
  instructionsComposer?: ComposerState; // instructions 独立多行 composer 状态。
  mode: AgentsCommandSurface['mode']; // 当前列表、详情、表单或子页面层级。
  selected?: AgentsSelection; // 当前详情或删除目标身份。
  selectedId: string; // 动态行层级的焦点行 id；form/confirm 的固定菜单由各自下标字段表达。
  snapshot: CommandAgentsSnapshot; // 当前管理扫描、sidecar 与模型目录快照。
};

const AGENTS_TABS: AgentsCommandSurface['tabs'] = [
  {id: 'overview', label: '总览'},
  {id: 'project', label: '项目'},
  {id: 'user', label: '用户'},
  {id: 'builtin', label: '内置'}
];
const CUSTOM_FORM_ROW_IDS = ['name', 'description', 'model', 'effort', 'capability', 'tools', 'skills', 'mcp', 'instructions', 'save', 'cancel'] as const;
const BUILTIN_FORM_ROW_IDS = ['policy', 'model', 'effort', 'skills', 'save', 'remove', 'cancel'] as const;
const NEXT_TURN_FEEDBACK = '✓ 已保存，将在下一次 assistant turn 生效';
const INSTRUCTIONS_PREVIEW_MAX_CHARS = 1200; // 列表摘要只带正文预览：整篇 instructions 可达 32 KB。

/** 把 controller 状态投影为与文件系统完全隔离的 Agents surface 快照。 */
function createAgentsSurface(data: AgentsManageData): AgentsCommandSurface {
  const selectedId = selectedRowId(data);
  const editText = data.edit ? composer.getText(data.edit.composer) : data.instructionsComposer ? composer.getText(data.instructionsComposer) : undefined;
  const editCursor = data.edit?.composer.cursor ?? data.instructionsComposer?.cursor;
  const notice = createNotice(data);
  return {
    activeTab: data.activeTab,
    unsavedEnablement: Boolean(data.enablement && data.enablement.value !== data.enablement.original),
    ...(editCursor !== undefined ? {editCursor} : {}),
    ...(data.edit ? {editField: data.edit.field} : {}),
    ...(editText !== undefined ? {editText} : {}),
    ...(data.error ? {error: data.error} : {}),
    ...(data.feedback ? {feedback: data.feedback} : {}),
    kind: 'agents',
    mode: data.mode,
    ...(notice ? {notice} : {}),
    content: createContent(data),
    selectedId,
    ...(data.mode === 'list' ? {stats: createListStats(data)} : {}),
    ...(data.mode === 'list' && selectedId ? {summary: createListSummary(data, selectedId)} : {}),
    tabs: AGENTS_TABS.map((tab) => ({...tab})),
    title: createTitle(data, editText)
  };
}

function createTitle(data: AgentsManageData, editText?: string): string {
  if (data.mode === 'instructions') return `AGENTS · INSTRUCTIONS · ${editText === undefined ? '' : 'EDIT'}`;
  if (data.mode === 'tools') return 'AGENTS · TOOLS';
  if (data.mode === 'skills') return 'AGENTS · SKILLS';
  if (data.mode === 'confirm') return 'AGENTS · CONFIRM';
  if (data.customForm) return `AGENTS · ${data.customForm.kind.toUpperCase()} · ${data.customForm.scope}`;
  if (data.builtinForm) return `AGENTS · ${data.builtinForm.name} · ${data.builtinForm.scope} POLICY`;
  if (data.mode === 'detail') return `AGENTS · ${data.selected?.name || 'DETAIL'}`;
  return `AGENTS · ${AGENTS_TABS.find((tab) => tab.id === data.activeTab)?.label || 'Overview'}`;
}

/** 按当前层级产出内容集合；界面如何分区与排版由渲染层决定。 */
function createContent(data: AgentsManageData): SurfaceContent {
  if (data.mode === 'confirm' && data.confirm) return createConfirmContent(data);
  if (data.mode === 'tools' && data.customForm) return createToolContent(data.customForm.draft);
  if (data.mode === 'skills' && (data.customForm || data.builtinForm)) return createSkillContent(data);
  if (data.mode === 'instructions') {
    return {entries: [{kind: 'action', entry: {id: 'instructions-done', title: '完成 instructions 编辑'}}]};
  }
  if (data.mode === 'form' && data.customForm) return createCustomFormContent(data);
  if (data.mode === 'form' && data.builtinForm) return createBuiltinFormContent(data);
  if (data.mode === 'detail') return createDetailContent(data);
  return createListContent(data);
}

/** 动态层级的条目 id 即领域身份（`agent:<来源>:<名>`、`tool:<名>`、`create:<scope>` 等）。 */
const rowIdOf = (id: string): string => id;

/** 当前层级的可聚焦 id 序列。 */
function focusIds(data: AgentsManageData): string[] {
  return surfaceFocusIds(createContent(data));
}

/** 按 id 取当前层级的条目描述，用于读取只影响行为的标记（例如字段是否只读）。 */
function focusEntryOf(data: AgentsManageData, rowId: string): SurfaceFocusEntry | undefined {
  return createContent(data).entries.find((focus) => focus.entry.id === rowId);
}

/** 多选行以 `selected` 是否存在为判据：只有工具与 Skill 行携带该字段。 */
function isMultiSelectRow(data: AgentsManageData, rowId: string): boolean {
  const focus = focusEntryOf(data, rowId);
  return focus?.kind === 'item' && focus.entry.selected !== undefined;
}

/** 当前层级的焦点条目 id；选中标识失效时回落到首项。 */
function currentRowId(data: AgentsManageData): string {
  return resolveFocusId(createContent(data), data.selectedId);
}

/** 移动一格后的条目 id；到达边界时保持原值。 */
function moveRowId(data: AgentsManageData, event: InputEvent): string {
  return moveFocusId(createContent(data), data.selectedId, moveDirection(event));
}

/**
 * 当前模式的焦点行 id。
 * form 与 confirm 是固定菜单，分别以 fieldIndex / confirm.selectedIndex 为准；
 * 其余模式的行集合会随数据变化，使用领域选中标识。
 */
function selectedRowId(data: AgentsManageData): string {
  if (data.mode === 'form') {
    const fieldIndex = data.customForm?.fieldIndex ?? data.builtinForm?.fieldIndex ?? 0;
    return focusIds(data)[fieldIndex] ?? '';
  }

  if (data.mode === 'confirm') {
    return focusIds(data)[data.confirm?.selectedIndex ?? 0] ?? '';
  }

  return resolveFocusId(createContent(data), data.selectedId);
}

/** 当前 Tab 下的定义项；overview 只列生效候选，其他 Tab 按来源过滤。 */
function listItems(data: AgentsManageData): CommandAgentsSnapshot['items'] {
  const source = data.activeTab;
  if (source === 'overview') return data.snapshot.items.filter((item) => item.status === 'active');
  if (source === 'builtin') return data.snapshot.items.filter((item) => item.sourceKind === 'builtin');
  return data.snapshot.items.filter((item) => item.sourceKind === source);
}

/** 列表条目的附加标记：启停、来源、能力模板；渲染层负责本地化文案。 */
function listBadges(data: AgentsManageData, item: CommandAgentsSnapshot['items'][number]): SurfaceBadge[] {
  const builtin = item.sourceKind === 'builtin' ? data.snapshot.builtins.find((candidate) => candidate.name === item.name) : undefined;
  const capability = builtin?.capability || item.draft?.capability;
  return [
    {
      kind: 'enablement',
      value: item.enablement.enabled === undefined ? 'unavailable' : item.enablement.enabled ? 'enabled' : 'disabled'
    },
    {kind: 'source', value: item.sourceKind},
    ...(capability ? [{kind: 'capability' as const, value: capability}] : [])
  ];
}

function createListContent(data: AgentsManageData): SurfaceContent {
  const source = data.activeTab;
  const entries: SurfaceFocusEntry[] = listItems(data).map((item) => ({
    kind: 'item',
    entry: {
      id: `agent:${item.sourceKind}:${item.name}`,
      title: item.name,
      status: item.status as SurfaceStatus,
      badges: listBadges(data, item)
    }
  }));

  if (source === 'project' || source === 'user') {
    entries.push({kind: 'action', entry: {id: `create:${source}`, title: '新建 Agent', detail: `在 ${source} scope 创建规范化 Markdown 定义`}});
  }

  if (source === 'overview') {
    for (const [index, diagnostic] of data.snapshot.diagnostics.entries()) {
      entries.push({kind: 'item', entry: {id: `overview:diagnostic:${index}`, title: diagnostic.code, status: 'diagnostic'}});
    }

    for (const item of data.snapshot.items.filter((candidate) => candidate.status === 'invalid' || candidate.status === 'reserved')) {
      const diagnostic = item.diagnostics[0];

      if (diagnostic) {
        entries.push({
          kind: 'item',
          entry: {
            id: `overview:item-diagnostic:${item.sourceKind}:${item.name}`,
            title: `${item.name} · ${diagnostic.code}`,
            status: item.status as SurfaceStatus
          }
        });
      }
    }
  }

  return {entries};
}

/** 统计定义胜出且启用的候选；配置异常时不发布有效启停计数，停用不算异常。 */
function createListStats(data: AgentsManageData): NonNullable<AgentsCommandSurface['stats']> {
  const items = listItems(data);
  const unavailable = data.snapshot.overrides.some((source) => source.sourceKind === 'user' && source.status === 'invalid');
  // overview 的异常来自目录级诊断与无效/保留定义；其他 Tab 只有定义自身的异常与失效 override。
  const issueCount = data.activeTab === 'overview'
    ? data.snapshot.diagnostics.length
      + data.snapshot.items.filter((item) => (item.status === 'invalid' || item.status === 'reserved') && item.diagnostics[0]).length
    : items.filter((item) => item.status === 'invalid' || item.status === 'reserved').length
      + data.snapshot.overrides.filter((source) => source.status === 'invalid').length;

  return {
    agentCount: items.length,
    issueCount,
    ...(unavailable ? {unavailable: true} : {
      enabledCount: items.filter((item) => item.status === 'active' && item.enablement.enabled === true).length,
      disabledCount: items.filter((item) => (item.status === 'active' || item.status === 'shadowed') && item.enablement.enabled === false).length
    })
  };
}

/** 所有层级均暴露委派不可用原因；候选统计不等同于主工具可调用状态。 */
function createNotice(data: AgentsManageData): string {
  return [
    data.snapshot.overrides.some((source) => source.sourceKind === 'user' && source.status === 'invalid') ? `配置异常，委派不可用；有效值/来源不可用 · ${data.snapshot.overrides.filter((source) => source.status === 'invalid').map((source) => `${policyScopeLabel(source)} ${source.error?.code || 'invalid_settings'}`).join('；')}` : '',
    data.snapshot.overrides.some((source) => source.sourceKind === 'project' && source.status === 'invalid') ? '项目策略配置异常' : '',
    data.snapshot.delegationToolEnabled === false ? '委派工具已关闭（run_subagent）；启用候选不会开启主工具' : '',
    data.snapshot.delegationToolEnabled === undefined ? '主工具配置异常，委派工具状态不可用' : ''
  ].filter(Boolean).join(' · ');
}

/** 为当前焦点重算策略摘要；启停由列表状态表达，动作或诊断不沿用上一 Agent 内容。 */
function createListSummary(data: AgentsManageData, selectedId: string): AgentsCommandSummary {
  if (selectedId.startsWith('create:')) {
    const scope = selectedId.slice('create:'.length);
    return {
      description: `在 ${scope} scope 创建规范化 Markdown 定义`,
      diagnostics: [],
      fields: [],
      sourceKind: scope as AgentManagementScope,
      title: '新建 Agent'
    };
  }

  if (selectedId.startsWith('agent:')) {
    const item = findAgentItem(data, selectedId);

    if (!item) {
      return {diagnostics: [], fields: [], title: selectedId};
    }

    const builtin = item.sourceKind === 'builtin' ? data.snapshot.builtins.find((candidate) => candidate.name === item.name) : undefined;
    const draft = item.draft;
    const effort = builtin?.effort || draft?.effort;
    // 没有可解析定义时 capability 缺失：此时不投影任何继承策略，只保留身份、路径与诊断。
    const fields: AgentsCommandSummary['fields'] = [];

    if (builtin || draft) {
      fields.push(
        {label: '模型', value: builtin?.modelProfileId || draft?.modelProfileId || '继承父模型'},
        {label: 'Effort', value: !effort || effort === 'inherit' ? '继承父 effort' : effort},
        {label: '工具', value: `${builtin?.localToolNames.length || draft?.tools.length || 0} 个`},
        {label: 'Skills', value: formatSkillSummary(builtin?.skillNames ?? draft?.skillNames, data.snapshot.skills)},
        {label: 'MCP', value: builtin?.includeMcpTools || draft?.mcp ? '启用' : '关闭'}
      );
    }

    if (item.sourcePath) {
      fields.push({label: '来源路径', value: item.sourcePath});
    }

    const description = draft?.description || builtin?.description;

    return {
      ...(description ? {description} : {}),
      diagnostics: item.diagnostics.map((diagnostic) => diagnostic.message),
      fields,
      // 内置 prompt 由代码拥有、不在快照里，因此只有可解析的自定义定义才带正文预览。
      ...(draft?.instructions ? {instructionsPreview: previewInstructions(draft.instructions)} : {}),
      sourceKind: item.sourceKind,
      status: item.status,
      title: item.name
    };
  }

  if (selectedId.startsWith('overview:diagnostic:')) {
    const diagnostic = data.snapshot.diagnostics[Number(selectedId.slice('overview:diagnostic:'.length))];
    return {
      diagnostics: diagnostic ? [diagnostic.message] : [],
      fields: [],
      status: 'diagnostic',
      title: diagnostic?.code || selectedId
    };
  }

  const item = findItemForDiagnosticRow(data, selectedId);

  return {
    diagnostics: item?.diagnostics.map((diagnostic) => diagnostic.message) || [],
    fields: item?.sourcePath ? [{label: '来源路径', value: item.sourcePath}] : [],
    ...(item?.sourceKind ? {sourceKind: item.sourceKind} : {}),
    ...(item ? {status: item.status} : {}),
    title: item ? `${item.name} · ${item.diagnostics[0]?.code || ''}` : selectedId
  };
}

/** `agent:<来源>:<名称>` → 快照项；Agent 名称不含冒号，可按段直接解析。 */
function findAgentItem(data: AgentsManageData, selectedId: string): Readonly<AgentManagementItem & {
  enablement: Readonly<{enabled?: boolean}>;
}> | undefined {
  const [, sourceKind, name] = selectedId.split(':');
  return data.snapshot.items.find((item) => item.sourceKind === sourceKind && item.name === name);
}

/** 诊断行 id 形如 overview:item-diagnostic:<sourceKind>:<name>。 */
function findItemForDiagnosticRow(data: AgentsManageData, selectedId: string): Readonly<AgentManagementItem> | undefined {
  const prefix = 'overview:item-diagnostic:';
  if (!selectedId.startsWith(prefix)) return undefined;
  const [sourceKind, ...nameParts] = selectedId.slice(prefix.length).split(':');
  const name = nameParts.join(':');
  return data.snapshot.items.find((item) => item.sourceKind === sourceKind && item.name === name);
}

/** 一级详情统一呈现名称开关与现有策略/定义入口，子菜单不重复提供开关。 */
function createDetailContent(data: AgentsManageData): SurfaceContent {
  const item = getSelectedItem(data);
  if (!item) return {entries: []};
  const entries: SurfaceFocusEntry[] = [];
  const pushEnablementActions = () => {
    if (item.sourceKind !== 'builtin' && !item.draft) return;
    entries.push({group: 'actions', kind: 'action', entry: {id: 'enablement:save', title: '保存更改'}});
    entries.push({group: 'actions', kind: 'action', entry: {id: 'enablement:cancel', title: '取消'}});
  };

  if (item.sourceKind === 'builtin') {
    const builtin = data.snapshot.builtins.find((candidate) => candidate.name === item.name);
    if (!builtin) return {entries: []};
    const name = builtin.name;
    entries.push(
      {group: 'identity', kind: 'fact', entry: {id: 'builtin:description', label: 'description', value: builtin.description, readonly: true}}
    );
    entries.push(...createEnablementDetailEntries(data, item));
    entries.push(
      {group: 'policy', kind: 'fact', entry: {id: 'builtin:policy', label: 'policy', value: formatBuiltinPolicy(data, name), readonly: true}},
      {group: 'policy', kind: 'fact', entry: {id: 'builtin:model', label: 'model', value: `${builtin.modelProfileId || '继承父模型'}${formatPolicyOrigin(builtin.policy, 'model')}`, readonly: true}},
      {group: 'policy', kind: 'fact', entry: {id: 'builtin:effort', label: 'effort', value: builtin.effort === 'inherit' ? 'inherit（继承父 effort）' : `${builtin.effort}${formatPolicyOrigin(builtin.policy, 'effort')}`, readonly: true}},
      {group: 'capability', kind: 'fact', entry: {id: 'builtin:capability', label: 'capability', value: builtin.capability, readonly: true}},
      {group: 'capability', kind: 'fact', entry: {id: 'builtin:tools', label: 'tools', value: `${builtin.localToolNames.length} 个（只读）`, readonly: true}},
      {group: 'capability', kind: 'fact', entry: {id: 'builtin:skills', label: 'skills', value: `${formatSkillSummary(builtin.skillNames, data.snapshot.skills)}${formatPolicyOrigin(builtin.policy, 'skills')}`, readonly: true}},
      {group: 'capability', kind: 'fact', entry: {id: 'builtin:mcp', label: 'MCP', value: builtin.includeMcpTools ? '启用（固定）' : '关闭（固定）', readonly: true}}
    );
    pushEnablementActions();
    entries.push(
      {group: 'actions', kind: 'action', entry: {id: 'builtin:project', title: '配置项目级策略', detail: formatBuiltinScopeStatus(data, name, 'project')}},
      {group: 'actions', kind: 'action', entry: {id: 'builtin:user', title: '配置用户级策略', detail: formatBuiltinScopeStatus(data, name, 'user')}}
    );
    return {entries};
  }

  entries.push(
    {group: 'identity', kind: 'fact', entry: {id: 'custom:path', label: 'source', value: item.sourcePath || '', readonly: true}},
    {group: 'identity', kind: 'fact', entry: {id: 'custom:status', label: 'status', value: item.status, readonly: true}},
    ...item.diagnostics.map((diagnostic, index): SurfaceFocusEntry => ({
      group: 'identity',
      kind: 'fact',
      entry: {id: `diagnostic:${index}`, label: diagnostic.code, value: diagnostic.message, readonly: true, tone: 'warning'}
    }))
  );

  if (item.draft) {
    entries.push({
      group: 'policy',
      kind: 'fact',
      entry: {id: 'custom:skills', label: 'skills', value: formatSkillSummary(item.draft.skillNames, data.snapshot.skills), readonly: true}
    });
  }

  entries.push(...createEnablementDetailEntries(data, item));

  if (item.draft) {
    entries.push({group: 'actions', kind: 'action', entry: {id: 'custom:edit', title: '编辑配置'}});
  }

  entries.push({group: 'actions', kind: 'action', entry: {id: 'custom:delete', title: '删除 Agent', tone: 'danger'}});
  pushEnablementActions();
  return {entries};
}

/** 一级详情仅用全局开关表达启停；无合法定义不提供开关，全局异常时退化为只读事实行。 */
function createEnablementDetailEntries(data: AgentsManageData, item: Readonly<AgentManagementItem>): SurfaceFocusEntry[] {
  if (item.sourceKind !== 'builtin' && !item.draft) return [];
  const entry = data.enablement || loadEnablement(data, item.name);
  const source = data.snapshot.overrides.find((candidate) => candidate.sourceKind === 'user');
  const unavailable = entry.value === undefined || source?.status === 'invalid';

  if (unavailable) {
    return [{
      group: 'policy',
      kind: 'fact',
      entry: {id: 'enablement:toggle', label: '全局启用', value: '不可用（全局配置异常，只读）', readonly: true, tone: 'warning'}
    }];
  }

  return [{
    group: 'policy',
    kind: 'item',
    entry: {id: 'enablement:toggle', title: '全局启用', detail: entry.value ? '启用' : '停用', selected: entry.value}
  }];
}

/** 全局名称未配置时默认开启；全局配置异常保持只读。 */
function loadEnablement(data: AgentsManageData, name: string): AgentsEnablement {
  const source = data.snapshot.overrides.find((entry) => entry.sourceKind === 'user');
  const value = selectSubagentEnablement(name, data.snapshot.overrides).enabled;
  return {value, original: value, fingerprint: source?.fingerprint ?? null};
}

function createCustomFormContent(data: AgentsManageData): SurfaceContent {
  const form = data.customForm!;
  const draft = form.draft;
  const disallowed = findDisallowedTools(draft);
  return {entries: [
    {group: 'identity', kind: 'fact', entry: {id: 'name', label: 'name', value: draft.name || '<必填>', readonly: form.kind === 'edit'}},
    {group: 'identity', kind: 'fact', entry: {id: 'description', label: 'description', value: draft.description || '<必填>'}},
    {group: 'policy', kind: 'fact', entry: {id: 'model', label: 'model', value: draft.modelProfileId || '继承父模型'}},
    {group: 'policy', kind: 'fact', entry: {id: 'effort', label: 'effort', value: draft.effort}},
    {group: 'capability', kind: 'fact', entry: {id: 'capability', label: 'capability', value: draft.capability}},
    {group: 'capability', kind: 'fact', entry: {id: 'tools', label: 'tools', value: disallowed.length > 0 ? `${draft.tools.length} 个；需移除 ${disallowed.join(', ')}` : `${draft.tools.length} 个`}},
    {group: 'capability', kind: 'fact', entry: {id: 'skills', label: 'skills', value: formatSkillSummary(draft.skillNames, data.snapshot.skills)}},
    {group: 'capability', kind: 'fact', entry: {id: 'mcp', label: 'MCP', value: draft.capability === 'readonly' ? '关闭（readonly）' : draft.mcp ? '启用' : '关闭'}},
    {group: 'capability', kind: 'fact', entry: {id: 'instructions', label: 'instructions', value: draft.instructions ? `${Array.from(draft.instructions).length} 字符` : '<必填>'}},
    {group: 'actions', kind: 'action', entry: {id: 'save', title: form.kind === 'edit' ? '保存更改' : '创建 Agent'}},
    {group: 'actions', kind: 'action', entry: {id: 'cancel', title: '取消'}}
  ]};
}

/** 策略表单仅针对可读取的来源；显式保存继承策略也会建立该来源的整体覆盖。 */
function createBuiltinFormContent(data: AgentsManageData): SurfaceContent {
  const form = data.builtinForm!;
  const hasOverride = Boolean(getScopeOverride(data, form.scope, form.name));
  return {entries: [
    {group: 'policy', kind: 'fact', entry: {id: 'policy', label: '生效策略', value: formatBuiltinPolicy(data, form.name, form.scope), readonly: true}},
    {group: 'policy', kind: 'fact', entry: {id: 'model', label: 'model', value: form.draft.modelProfileId || '继承父模型'}},
    {group: 'policy', kind: 'fact', entry: {id: 'effort', label: 'effort', value: form.draft.effort}},
    {group: 'capability', kind: 'fact', entry: {id: 'skills', label: 'skills', value: formatSkillSummary(form.draft.skillNames, data.snapshot.skills)}},
    {group: 'actions', kind: 'action', entry: {id: 'save', title: '保存策略'}},
    {group: 'actions', kind: 'action', entry: {id: 'remove', title: '移除 override', detail: hasOverride ? '恢复低优先级或父策略' : '当前 scope 未配置', tone: 'danger'}},
    {group: 'actions', kind: 'action', entry: {id: 'cancel', title: '取消'}}
  ]};
}

/**
 * Skills 多选层：首行表达“全部 enabled Skills”缺省策略，其余行为 enabled Skills 与已配置的 stale 名称。
 */
function createSkillContent(data: AgentsManageData): SurfaceContent {
  const skillNames = getDraftSkillNames(data);
  const allSkills = skillNames === undefined;
  const enabledSkills = data.snapshot.skills.filter((skill) => skill.enabled);
  const staleNames = (skillNames || []).filter((name) => !enabledSkills.some((skill) => skill.name === name));
  const skillEntry = (name: string, stale: boolean): SurfaceFocusEntry => ({
    kind: 'item',
    entry: {
      id: `skill:${name}`,
      title: name,
      detail: stale ? '已配置但当前 disabled 或缺失；保留以备再次启用' : `来源 ${data.snapshot.skills.find((skill) => skill.name === name)?.sourceKind || 'unknown'}`,
      selected: !allSkills && (skillNames || []).includes(name),
      ...(stale ? {status: 'stale' as const} : {})
    }
  });
  return {entries: [
    {kind: 'item', entry: {id: 'skills:all', title: '全部 enabled Skills', detail: allSkills ? '关闭后改为逐项 allowlist' : '切换回缺省全部策略', selected: allSkills}},
    ...enabledSkills.map((skill) => skillEntry(skill.name, false)),
    ...staleNames.map((name) => skillEntry(name, true)),
    {kind: 'action', entry: {id: 'skills:done', title: '完成 Skills 选择'}}
  ]};
}

/** Skill 摘要不把暂时不可用的配置名称计入当前 effective 数量。 */
function formatSkillSummary(skillNames: readonly string[] | undefined, skills: CommandAgentSkillInfo[]): string {
  if (skillNames === undefined) return '全部 enabled Skills';
  if (skillNames.length === 0) return '无 Skills';
  const enabledNames = new Set(skills.filter((skill) => skill.enabled).map((skill) => skill.name));
  const staleCount = skillNames.filter((name) => !enabledNames.has(name)).length;
  return `${skillNames.length - staleCount} 个${staleCount > 0 ? `；${staleCount} 个不可用` : ''}`;
}

/** 读取指定 scope 的 sidecar 中该内置名称的 override；settings 无效或未配置时返回 undefined。 */
function getScopeOverride(data: AgentsManageData, scope: AgentManagementScope, name: BuiltinSubagentName): Readonly<BuiltinSubagentOverride> | undefined {
  return data.snapshot.overrides.find((candidate) => candidate.sourceKind === scope)?.settings?.overrides[name];
}

/** 读取内置 Agent 的生效策略投影；快照缺少该内置条目时返回 undefined。 */
function getBuiltinPolicy(data: AgentsManageData, name: BuiltinSubagentName): Readonly<CommandAgentBuiltinPolicy> | undefined {
  return data.snapshot.builtins.find((candidate) => candidate.name === name)?.policy;
}

/** 把 scope 映射为展示用策略名称；没有胜出来源时统一显示为未配置。 */
function policyScopeLabel(source: {sourceKind?: 'project' | 'user'} | undefined): string {
  return source?.sourceKind === 'project' ? '项目级' : source?.sourceKind === 'user' ? '用户级' : '未配置';
}

/** 标注被当前生效 override 覆盖的字段来源；字段仍继承父策略时返回空串。 */
function formatPolicyOrigin(policy: Readonly<CommandAgentBuiltinPolicy> | undefined, field: 'model' | 'effort' | 'skills'): string {
  return policy?.status === 'applied' && policy.fields.includes(field) ? `（${policyScopeLabel(policy)}策略）` : '';
}

/**
 * 描述内置 Agent 当前生效的策略来源。
 * 传入 editingScope 时改为回答“本 scope 保存后是否生效”，供策略表单首行使用。
 */
function formatBuiltinPolicy(data: AgentsManageData, name: BuiltinSubagentName, editingScope?: AgentManagementScope): string {
  const policy = getBuiltinPolicy(data, name);
  if (policy?.status === 'applied') {
    if (editingScope === undefined) return `${policyScopeLabel(policy)} override 生效 · ${policy.sourcePath}`;
    if (policy.sourceKind === editingScope) return `本 scope 生效 · ${policy.sourcePath}`;
    // 只有项目级能整体覆盖用户级；用户级保存后在项目级策略移除前不会生效。
    return editingScope === 'project'
      ? `${policyScopeLabel(policy)} override 生效；保存后将整体覆盖它`
      : `${policyScopeLabel(policy)} override 生效；本 scope 保存后不会生效`;
  }
  if (policy?.status === 'ignored') {
    const reason = `缺少模型 profile "${policy.missingModelProfileId}"`;
    return editingScope !== undefined && editingScope === policy.sourceKind
      ? `本 scope override 已声明但失效（${reason}）`
      : `${policyScopeLabel(policy)} override 已声明但整体失效（${reason}），当前完整继承父策略`;
  }
  const blocked = data.snapshot.overrides.find((source) => source.status === 'invalid');
  if (blocked) {
    const reason = `${policyScopeLabel(blocked)} settings 无效（${blocked.error?.message || '格式无效'}）`;
    return editingScope === undefined ? `${reason}，当前完整继承父策略` : `${reason}；保存后不生效`;
  }
  return editingScope === undefined ? '未配置 override；完整继承父策略' : '未配置 override；保存后完整继承父策略';
}

/** 标注单个 scope 当前是否生效，供详情页的两个策略配置选项展示。 */
function formatBuiltinScopeStatus(data: AgentsManageData, name: BuiltinSubagentName, scope: AgentManagementScope): string {
  const policy = getBuiltinPolicy(data, name);
  const declared = getScopeOverride(data, scope, name);
  if (policy?.status === 'applied') {
    if (policy.sourceKind === scope) return '当前生效';
    // 只有本 scope 真的声明了条目才谈得上被覆盖；未配置就只报未配置。
    return declared ? `已配置，被${policyScopeLabel(policy)}策略整体覆盖` : '未配置';
  }
  if (policy?.status === 'ignored' && policy.sourceKind === scope) {
    return '已声明但缺少模型 profile，未生效';
  }
  return declared ? '已配置，当前未生效' : '未配置';
}

function createToolContent(draft: AgentsCommandDraft): SurfaceContent {
  const ceiling = getToolCeiling(draft.capability);
  const allTools = [...new Set([...ceiling, ...draft.tools])];
  return {entries: [
    ...allTools.map((tool): SurfaceFocusEntry => ({
      kind: 'item',
      entry: {
        id: `tool:${tool}`,
        title: tool,
        ...(ceiling.includes(tool) ? {} : {detail: '当前 capability 不允许，保存前必须取消选择', status: 'invalid' as const}),
        selected: draft.tools.includes(tool)
      }
    })),
    {kind: 'action', entry: {id: 'tools:done', title: '完成工具选择'}}
  ]};
}

/** 确认页只保留取消与执行两项；删除提示优先目标路径，仅补充用户定义接替的后果。 */
function createConfirmContent(data: AgentsManageData): SurfaceContent {
  const confirm = data.confirm!;
  const actionLabel = confirm.kind === 'create'
    ? `创建 ${data.customForm?.draft.name || 'Agent'}`
    : confirm.kind === 'delete'
      ? `删除 ${data.selected?.name || 'Agent'}`
      : `移除 ${data.builtinForm?.name || 'Agent'} override`;
  let description = confirm.sourcePath;
  if (confirm.kind === 'delete') {
    const item = getSelectedItem(data)!;
    const userDefinition = item.sourceKind === 'project'
      ? data.snapshot.items.find((candidate) => candidate.sourceKind === 'user' && candidate.name === item.name && candidate.draft)
      : undefined;
    if (userDefinition) {
      const enabled = selectSubagentEnablement(item.name, data.snapshot.overrides).enabled;
      description += `；用户定义接替·${enabled === undefined ? '不可执行' : enabled ? '启用' : '停用'}`;
    }
  } else if (confirm.kind === 'removeOverride' && data.builtinForm?.scope === 'project') {
    description += '；移除后用户级策略可能在下一 turn 重新生效';
  }
  return {entries: [
    {kind: 'action', entry: {id: 'confirm:cancel', title: '取消', detail: '默认安全选项'}},
    {kind: 'action', entry: {id: 'confirm:execute', title: actionLabel, detail: description, tone: 'danger'}}
  ]};
}

export class AgentsCommandHandler implements CommandHandler<AgentsManageData> {
  name = 'agents';
  description = '查看和管理自定义与内置 Agents';

  match(text: string): boolean {
    return text.trimEnd() === '/agents';
  }

  start(_text: string, host: CommandHost): void {
    const data = normalizeData({activeTab: 'overview', mode: 'list', selectedId: '', snapshot: host.agents.list()});
    host.session.open({commandName: 'agents', handler: this, surface: createAgentsSurface(data), data});
  }

  handleEvent(session: CommandSession<AgentsManageData>, event: InputEvent, host: CommandHost): void {
    const data = session.data;
    if (!data) return;
    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.handleEscape(data, host);
      return;
    }
    if (data.edit) {
      this.handleFieldEdit(data, event, host);
      return;
    }
    if (data.mode === 'instructions') {
      this.handleInstructions(data, event, host);
      return;
    }
    if (data.mode === 'confirm') {
      this.handleConfirm(data, event, host);
      return;
    }
    if (data.mode === 'tools') {
      this.handleTools(data, event, host);
      return;
    }
    if (data.mode === 'skills') {
      this.handleSkills(data, event, host);
      return;
    }
    if (data.mode === 'form') {
      this.handleForm(data, event, host);
      return;
    }
    if (data.mode === 'detail') {
      this.handleDetail(data, event, host);
      return;
    }
    this.handleList(data, event, host);
  }

  /** Esc 只退出最内层：字段/确认/子页、表单、详情、列表，最后才关闭 command。 */
  private handleEscape(data: AgentsManageData, host: CommandHost): void {
    if (data.edit) {
      const customForm = data.customForm ? {...data.customForm, draft: {...data.customForm.draft, [data.edit.field]: data.edit.original}} : undefined;
      this.update(host, {...data, customForm, edit: undefined, error: undefined});
      return;
    }
    if (data.mode === 'instructions' || data.mode === 'tools' || data.mode === 'skills') {
      this.update(host, {...data, instructionsComposer: undefined, mode: 'form', error: undefined});
      return;
    }
    if (data.mode === 'confirm') {
      // 删除确认取消后回到详情首行；form 的焦点由 fieldIndex 派生，无需镜像。
      const backToDetail = data.confirm?.kind === 'delete';
      this.update(host, {...data, confirm: undefined, mode: backToDetail ? 'detail' : 'form', ...(backToDetail ? {selectedId: ''} : {}), error: undefined});
      return;
    }
    if (data.mode === 'form') {
      const returnMode = data.customForm?.returnMode || 'detail';
      this.update(host, {...data, builtinForm: undefined, customForm: undefined, mode: returnMode, selectedId: '', error: undefined});
      return;
    }
    if (data.mode === 'detail') {
      this.update(host, {...data, mode: 'list', selected: undefined, enablement: undefined, selectedId: '', error: undefined, snapshot: host.agents.list()});
      return;
    }
    host.session.close();
  }

  private handleList(data: AgentsManageData, event: InputEvent, host: CommandHost): void {
    if (event.type === INPUT_EVENTS.TAB || event.type === INPUT_EVENTS.SHIFT_TAB) {
      const direction = event.type === INPUT_EVENTS.TAB ? 1 : -1;
      const current = AGENTS_TABS.findIndex((tab) => tab.id === data.activeTab);
      const next = (current + direction + AGENTS_TABS.length) % AGENTS_TABS.length;
      this.update(host, {...data, activeTab: AGENTS_TABS[next].id, selectedId: '', error: undefined, feedback: undefined});
      return;
    }
    if (isMove(event)) {
      this.update(host, {...data, selectedId: moveRowId(data, event), error: undefined});
      return;
    }
    if (event.type !== INPUT_EVENTS.SUBMIT) return;
    const rowId = currentRowId(data);
    if (!rowId) return;
    if (rowId.startsWith('create:')) {
      this.beginCustomForm(data, rowId.endsWith('project') ? 'project' : 'user', 'create', createEmptyDraft(), 'list', host);
      return;
    }
    const item = rowId.startsWith('agent:') ? findAgentItem(data, rowId) : undefined;
    if (item) {
      this.update(host, {...data, mode: 'detail', enablement: loadEnablement(data, item.name), selected: {name: item.name, sourceKind: item.sourceKind}, selectedId: '', error: undefined, feedback: undefined});
    }
  }

  /** 详情中的开关只改草稿；策略和定义入口与它们同层，保存/取消不进入新页面。 */
  private handleDetail(data: AgentsManageData, event: InputEvent, host: CommandHost): void {
    if (isMove(event)) {
      this.update(host, {...data, selectedId: moveRowId(data, event), error: undefined});
      return;
    }
    const rowId = currentRowId(data);
    const focus = focusEntryOf(data, rowId);
    const item = getSelectedItem(data);
    if (!focus || !item || (focus.kind === 'fact' && focus.entry.readonly)) return;
    if (rowId === 'enablement:toggle' &&
      (event.type === INPUT_EVENTS.SUBMIT || (event.type === INPUT_EVENTS.TEXT && event.value === ' ') ||
        event.type === INPUT_EVENTS.MOVE_LEFT || event.type === INPUT_EVENTS.MOVE_RIGHT)) {
      const entry = data.enablement || loadEnablement(data, item.name);
      this.update(host, {...data, enablement: {...entry, value: !entry.value}, error: undefined, feedback: undefined});
      return;
    }
    if (event.type !== INPUT_EVENTS.SUBMIT) return;
    if (rowId === 'enablement:save') {
      this.saveEnablement(data, host);
      return;
    }
    if (rowId === 'enablement:cancel') {
      this.handleEscape(data, host);
      return;
    }
    if (rowId === 'custom:edit' && item.draft && item.sourceKind !== 'builtin') {
      this.beginCustomForm(data, item.sourceKind, 'edit', fromManifest(item.name, item.draft), 'detail', host, item.fingerprint);
    } else if (rowId === 'custom:delete') {
      this.beginDelete(data, item, host);
    } else if (rowId === 'builtin:project' || rowId === 'builtin:user') {
      this.beginBuiltinForm(data, rowId.endsWith('project') ? 'project' : 'user', item.name as BuiltinSubagentName, host);
    }
  }

  /** 子表单只编辑模型策略或定义，一级详情的开关草稿不参与表单提交。 */
  private handleForm(data: AgentsManageData, event: InputEvent, host: CommandHost): void {
    const form = data.customForm || data.builtinForm;
    if (!form) return;
    if (isMove(event)) {
      const next = form.fieldIndex + moveDirection(event);
      if (data.customForm) this.update(host, {...data, customForm: {...data.customForm, fieldIndex: next}, error: undefined});
      else this.update(host, {...data, builtinForm: {...data.builtinForm!, fieldIndex: next}, error: undefined});
      return;
    }
    if (event.type === INPUT_EVENTS.MOVE_LEFT || event.type === INPUT_EVENTS.MOVE_RIGHT) {
      this.cycleFormField(data, event.type === INPUT_EVENTS.MOVE_RIGHT ? 1 : -1, host);
      return;
    }
    if (event.type !== INPUT_EVENTS.SUBMIT) return;
    if (data.customForm) this.activateCustomFormRow(data, host);
    else this.activateBuiltinFormRow(data, host);
  }

  private activateCustomFormRow(data: AgentsManageData, host: CommandHost): void {
    const form = data.customForm!;
    const rowId = CUSTOM_FORM_ROW_IDS[clampIndex(form.fieldIndex, CUSTOM_FORM_ROW_IDS.length)];
    if (rowId === 'name' || rowId === 'description') {
      if (rowId === 'name' && form.kind === 'edit') return;
      const value = form.draft[rowId];
      this.update(host, {...data, edit: {composer: composer.createComposer(value), field: rowId, original: value}, error: undefined});
    } else if (rowId === 'capability' || rowId === 'model' || rowId === 'effort') {
      this.cycleFormField(data, 1, host);
    } else if (rowId === 'tools') {
      this.update(host, {...data, mode: 'tools', selectedId: '', error: undefined});
    } else if (rowId === 'skills') {
      this.update(host, {...data, mode: 'skills', selectedId: '', error: undefined});
    } else if (rowId === 'mcp') {
      if (form.draft.capability === 'general') this.updateCustomDraft(data, {...form.draft, mcp: !form.draft.mcp}, host);
    } else if (rowId === 'instructions') {
      this.update(host, {...data, instructionsComposer: composer.createComposer(form.draft.instructions), mode: 'instructions', selectedId: '', error: undefined});
    } else if (rowId === 'save') {
      if (form.kind === 'edit') this.saveForm(data, host);
      else this.beginCreateConfirmation(data, host);
    } else if (rowId === 'cancel') {
      this.handleEscape(data, host);
    }
  }

  private activateBuiltinFormRow(data: AgentsManageData, host: CommandHost): void {
    const form = data.builtinForm!;
    const rowId = BUILTIN_FORM_ROW_IDS[clampIndex(form.fieldIndex, BUILTIN_FORM_ROW_IDS.length)];
    if (rowId === 'model' || rowId === 'effort') {
      this.cycleFormField(data, 1, host);
    } else if (rowId === 'skills') {
      this.update(host, {...data, mode: 'skills', selectedId: '', error: undefined});
    } else if (rowId === 'save') {
      this.saveForm(data, host);
    } else if (rowId === 'remove') {
      const source = data.snapshot.overrides.find((candidate) => candidate.sourceKind === form.scope);
      if (!getScopeOverride(data, form.scope, form.name) || !source?.fingerprint) {
        this.update(host, {...data, error: '当前 scope 没有可移除的 override。'});
        return;
      }
      this.update(host, {...data, confirm: {kind: 'removeOverride', selectedIndex: 0, sourcePath: source.sourcePath}, mode: 'confirm', selectedId: '', error: undefined});
    } else if (rowId === 'cancel') {
      this.handleEscape(data, host);
    }
  }

  private cycleFormField(data: AgentsManageData, direction: number, host: CommandHost): void {
    if (data.customForm) {
      const form = data.customForm;
      const rowId = CUSTOM_FORM_ROW_IDS[clampIndex(form.fieldIndex, CUSTOM_FORM_ROW_IDS.length)];
      let draft = cloneDraft(form.draft);
      if (rowId === 'capability') {
        draft.capability = draft.capability === 'readonly' ? 'general' : 'readonly';
        if (draft.capability === 'readonly') draft.mcp = false;
      } else if (rowId === 'model') {
        draft.modelProfileId = cycleOptionalValue(draft.modelProfileId, data.snapshot.models.map((model) => model.id), direction);
      } else if (rowId === 'effort') {
        draft.effort = cycleValue(draft.effort, [...SUBAGENT_EFFORT_POLICIES], direction);
      } else {
        return;
      }
      this.updateCustomDraft(data, draft, host);
      return;
    }
    if (data.builtinForm) {
      const form = data.builtinForm;
      const rowId = BUILTIN_FORM_ROW_IDS[clampIndex(form.fieldIndex, BUILTIN_FORM_ROW_IDS.length)];
      let draft = {...form.draft};
      if (rowId === 'model') draft = {...draft, modelProfileId: cycleOptionalValue(draft.modelProfileId, data.snapshot.models.map((model) => model.id), direction)};
      else if (rowId === 'effort') draft = {...draft, effort: cycleValue(draft.effort, [...SUBAGENT_EFFORT_POLICIES], direction)};
      else return;
      this.update(host, {...data, builtinForm: {...form, draft}, error: undefined});
    }
  }

  private handleFieldEdit(data: AgentsManageData, event: InputEvent, host: CommandHost): void {
    const edit = data.edit!;
    if (event.type === INPUT_EVENTS.SUBMIT) {
      const value = composer.getText(edit.composer);
      this.updateCustomDraft(data, {...data.customForm!.draft, [edit.field]: value}, host, {edit: undefined});
      return;
    }
    if (!composer.applyComposerEditEvent(edit.composer, event)) return;
    this.update(host, {...data, edit: {...edit, composer: edit.composer}, error: undefined});
  }

  private handleInstructions(data: AgentsManageData, event: InputEvent, host: CommandHost): void {
    const state = data.instructionsComposer || composer.createComposer(data.customForm?.draft.instructions || '');
    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.updateCustomDraft(data, {...data.customForm!.draft, instructions: composer.getText(state)}, host, {instructionsComposer: undefined, mode: 'form'});
      return;
    }
    if (event.type === INPUT_EVENTS.INSERT_NEWLINE) composer.insertNewline(state);
    else if (event.type === INPUT_EVENTS.MOVE_UP) composer.moveUp(state);
    else if (event.type === INPUT_EVENTS.MOVE_DOWN) composer.moveDown(state);
    else if (!composer.applyComposerEditEvent(state, event)) return;
    this.updateCustomDraft(data, {...data.customForm!.draft, instructions: composer.getText(state)}, host, {instructionsComposer: state});
  }

  private handleTools(data: AgentsManageData, event: InputEvent, host: CommandHost): void {
    if (isMove(event)) {
      this.update(host, {...data, selectedId: moveRowId(data, event), error: undefined});
      return;
    }
    const rowId = currentRowId(data);
    if (!rowId) return;
    if (event.type === INPUT_EVENTS.SUBMIT && rowId === 'tools:done') {
      this.update(host, {...data, mode: 'form', error: undefined});
      return;
    }
    const multiSelect = isMultiSelectRow(data, rowId);
    if ((event.type === INPUT_EVENTS.TEXT && event.value === ' ') || (event.type === INPUT_EVENTS.SUBMIT && multiSelect)) {
      if (!multiSelect) return;
      const tool = rowId.slice('tool:'.length);
      const tools = data.customForm!.draft.tools.includes(tool)
        ? data.customForm!.draft.tools.filter((candidate) => candidate !== tool)
        : [...data.customForm!.draft.tools, tool];
      this.updateCustomDraft(data, {...data.customForm!.draft, tools}, host);
    }
  }

  /** Skills 多选层与 tools 层同构；“全部 enabled”开启时按任意 Skill 行会直接切换为逐项 allowlist。 */
  private handleSkills(data: AgentsManageData, event: InputEvent, host: CommandHost): void {
    if (isMove(event)) {
      this.update(host, {...data, selectedId: moveRowId(data, event), error: undefined});
      return;
    }
    const rowId = currentRowId(data);
    if (!rowId) return;
    const spacePressed = (event.type === INPUT_EVENTS.TEXT && event.value === ' ') || (event.type === INPUT_EVENTS.SUBMIT && isMultiSelectRow(data, rowId));
    if (rowId === 'skills:all') {
      if (spacePressed || event.type === INPUT_EVENTS.SUBMIT) {
        this.setDraftSkillNames(data, getDraftSkillNames(data) === undefined ? [] : undefined, host);
      }
      return;
    }
    if (rowId === 'skills:done') {
      if (event.type !== INPUT_EVENTS.SUBMIT) return;
      this.update(host, {...data, mode: 'form', error: undefined});
      return;
    }
    if (!rowId.startsWith('skill:') || !spacePressed) return;
    const name = rowId.slice('skill:'.length);
    const skillNames = getDraftSkillNames(data);
    if (skillNames === undefined) {
      this.setDraftSkillNames(data, [name], host);
      return;
    }
    this.setDraftSkillNames(data, skillNames.includes(name)
      ? skillNames.filter((candidate) => candidate !== name)
      : [...skillNames, name], host);
  }

  /** 统一更新当前表单草稿的三态 Skill 策略；undefined 表示恢复缺省全部 enabled。 */
  private setDraftSkillNames(data: AgentsManageData, skillNames: readonly string[] | undefined, host: CommandHost): void {
    if (data.customForm) {
      const draft = cloneDraft(data.customForm.draft);
      if (skillNames === undefined) delete draft.skillNames;
      else draft.skillNames = [...skillNames];
      this.updateCustomDraft(data, draft, host);
      return;
    }
    if (!data.builtinForm) return;
    const draft = {...data.builtinForm.draft};
    if (skillNames === undefined) delete draft.skillNames;
    else draft.skillNames = [...skillNames];
    this.update(host, {...data, builtinForm: {...data.builtinForm, draft}, error: undefined});
  }

  /** 确认页仅在取消与执行两项间移动；默认取消，显式提交执行项才写盘。 */
  private handleConfirm(data: AgentsManageData, event: InputEvent, host: CommandHost): void {
    if (isMove(event)) {
      const selectedIndex = clampIndex(data.confirm!.selectedIndex + moveDirection(event), 2);
      this.update(host, {...data, confirm: {...data.confirm!, selectedIndex}, error: undefined});
      return;
    }
    if (event.type !== INPUT_EVENTS.SUBMIT) return;
    if (data.confirm!.selectedIndex === 0) {
      this.handleEscape(data, host);
      return;
    }
    if (data.confirm!.kind === 'create') {
      this.saveForm(data, host);
    } else if (data.confirm!.kind === 'delete') {
      const item = getSelectedItem(data);
      if (!item || item.sourceKind === 'builtin' || !item.fingerprint) return;
      const result = host.agents.delete(item.sourceKind, item.name, item.fingerprint);
      if (result.ok) this.finishSuccess(data, host);
      else this.update(host, {...data, confirm: undefined, mode: 'detail', selectedId: '', error: formatMutationError(result)});
    } else {
      const form = data.builtinForm!;
      const source = data.snapshot.overrides.find((candidate) => candidate.sourceKind === form.scope);
      if (!source?.fingerprint) return;
      const result = host.agents.deleteBuiltinOverride(form.scope, form.name, source.fingerprint);
      if (result.ok) this.finishSuccess(data, host, {scope: form.scope, expectedFingerprint: form.fingerprint, fingerprint: result.fingerprint ?? null});
      else this.update(host, {...data, confirm: undefined, mode: 'form', error: formatMutationError(result)});
    }
  }

  private beginCustomForm(data: AgentsManageData, scope: AgentManagementScope, kind: AgentsCustomForm['kind'], draft: AgentsCommandDraft, returnMode: AgentsCustomForm['returnMode'], host: CommandHost, fingerprint?: string): void {
    this.update(host, {...data, customForm: {draft: cloneDraft(draft), original: cloneDraft(draft), fieldIndex: 0, fingerprint, kind, returnMode, scope}, builtinForm: undefined, mode: 'form', selectedId: '', error: undefined, feedback: undefined});
  }

  /**
   * 字段级校验失败时把原因写进 error 行并停在表单；通过时返回 false 让调用方继续。
   *
   * `patch` 用于顺带清掉已经打开的确认页：保存路径从确认页回到表单时不再显示旧确认。
   */
  private rejectInvalidDraft(data: AgentsManageData, form: AgentsCustomForm, host: CommandHost, patch: Partial<AgentsManageData> = {}): boolean {
    const invalid = validateCustomDraft(form);
    if (invalid === undefined) {
      return false;
    }
    this.update(host, {...data, ...patch, error: invalid});
    return true;
  }

  /** 来源异常时留在详情并报告原因，不进入无法保存或修复的只读表单。 */
  private beginBuiltinForm(data: AgentsManageData, scope: AgentManagementScope, name: BuiltinSubagentName, host: CommandHost): void {
    const source = data.snapshot.overrides.find((candidate) => candidate.sourceKind === scope);
    if (source?.status === 'invalid') {
      this.update(host, {...data, error: `无法编辑无效 settings：${source.error?.message || '格式无效'}`});
      return;
    }
    const existing = getScopeOverride(data, scope, name);
    const draft = existing ? {...existing} : {effort: 'inherit' as const};
    this.update(host, {...data, builtinForm: {draft, fieldIndex: 0, fingerprint: source?.fingerprint || null, name, scope}, customForm: undefined, mode: 'form', selectedId: '', error: undefined, feedback: undefined});
  }

  private beginCreateConfirmation(data: AgentsManageData, host: CommandHost): void {
    const form = data.customForm!;
    if (this.rejectInvalidDraft(data, form, host)) return;
    const validation = host.agents.validate(form.scope, form.draft.name, toManifest(form.draft));
    if (!validation.ok) {
      this.update(host, {...data, error: formatMutationError(validation)});
      return;
    }
    this.update(host, {...data, confirm: {kind: 'create', selectedIndex: 0, sourcePath: validation.sourcePath}, mode: 'confirm', selectedId: '', error: undefined});
  }

  private beginDelete(data: AgentsManageData, item: Readonly<AgentManagementItem>, host: CommandHost): void {
    if (item.sourceKind === 'builtin') return;
    if (!item.fingerprint || !item.sourcePath) {
      this.update(host, {...data, error: '该无效文件当前不可安全删除；请刷新后重试。'});
      return;
    }
    this.update(host, {...data, confirm: {kind: 'delete', selectedIndex: 0, sourcePath: item.sourcePath}, mode: 'confirm', selectedId: '', error: undefined});
  }

  /** 全局开关只写一个 sidecar；失败保留草稿与原指纹供重试，不存在跨文件部分成功。 */
  private saveEnablement(data: AgentsManageData, host: CommandHost): void {
    const entry = data.enablement;
    if (!entry || entry.value === undefined || entry.value === entry.original) return;
    const result = host.agents.writeEnablement(data.selected!.name, entry.value, entry.fingerprint);
    if (result.ok) {
      const next = {...data, snapshot: host.agents.list()};
      this.update(host, {...next, enablement: loadEnablement(next, data.selected!.name), error: undefined, feedback: NEXT_TURN_FEEDBACK});
    } else this.update(host, {...data, error: formatMutationError(result)});
  }

  /** 未修改定义不重写文件；显式保存模型策略始终提交，不顺带保存详情的全局开关。 */
  private saveForm(data: AgentsManageData, host: CommandHost): void {
    const custom = data.customForm;
    const builtin = data.builtinForm;
    if (custom) {
      if (custom.kind === 'edit' && isDeepStrictEqual(custom.draft, custom.original)) {
        this.handleEscape(data, host);
        return;
      }
      // 字段级问题先拦在本地：存储层只回 manifest 码与英文，用户看不出该改哪个字段。
      if (this.rejectInvalidDraft(data, custom, host, {confirm: undefined, mode: 'form'})) return;
      if (custom.kind === 'edit' && !custom.fingerprint) {
        this.update(host, {...data, error: '缺少打开文件时的内容指纹，请返回列表刷新。'});
        return;
      }
      const result = custom.kind === 'create'
        ? host.agents.create(custom.scope, custom.draft.name, toManifest(custom.draft))
        : host.agents.update(custom.scope, custom.draft.name, toManifest(custom.draft), custom.fingerprint!);
      if (result.ok) this.finishSuccess(data, host);
      else this.update(host, {...data, confirm: undefined, mode: 'form', error: formatMutationError(result)});
    } else if (builtin) {
      const result = host.agents.writeBuiltinOverride(builtin.scope, builtin.name, builtin.draft, builtin.fingerprint);
      if (result.ok) this.finishSuccess(data, host, {scope: builtin.scope, expectedFingerprint: builtin.fingerprint, fingerprint: result.fingerprint ?? null});
      else this.update(host, {...data, mode: 'form', error: formatMutationError(result)});
    }
  }

  /** 保存子表单后回到一级详情并保留开关草稿；只推进自身写入的 sidecar 指纹，不掩盖其他来源冲突。 */
  private finishSuccess(data: AgentsManageData, host: CommandHost, settingsWrite?: {
    scope: AgentManagementScope; // 本次实际写入的 sidecar 来源。
    expectedFingerprint: string | null; // 自身写入之前的指纹，必须与详情基线一致才可推进。
    fingerprint: string | null; // 自身写入后的指纹；删除文件时为空。
  }): void {
    const detail = Boolean(data.selected && data.confirm?.kind !== 'delete');
    const entry = data.enablement;
    const enablement = detail && entry ? settingsWrite?.scope === 'user' && entry.fingerprint === settingsWrite.expectedFingerprint
      ? {...entry, fingerprint: settingsWrite.fingerprint} : entry : undefined;
    this.update(host, {...data, enablement, builtinForm: undefined, confirm: undefined, customForm: undefined, edit: undefined, error: undefined,
      feedback: NEXT_TURN_FEEDBACK, instructionsComposer: undefined, mode: detail ? 'detail' : 'list', selected: detail ? data.selected : undefined,
      selectedId: '', snapshot: host.agents.list()});
  }

  private updateCustomDraft(data: AgentsManageData, draft: AgentsCommandDraft, host: CommandHost, patch: Partial<AgentsManageData> = {}): void {
    const form = data.customForm!;
    this.update(host, {...data, ...patch, customForm: {...form, draft: cloneDraft(draft)}, error: undefined});
  }

  private update(host: CommandHost, data: AgentsManageData): void {
    const normalized = normalizeData(data);
    host.session.update({data: normalized, surface: createAgentsSurface(normalized)});
  }
}

function normalizeData(data: AgentsManageData): AgentsManageData {
  const customForm = data.customForm ? {...data.customForm, fieldIndex: clampIndex(data.customForm.fieldIndex, CUSTOM_FORM_ROW_IDS.length)} : undefined;
  const builtinForm = data.builtinForm ? {...data.builtinForm, fieldIndex: clampIndex(data.builtinForm.fieldIndex, BUILTIN_FORM_ROW_IDS.length)} : undefined;
  return {...data, builtinForm, customForm, selectedId: resolveSelectionId(focusIds(data), rowIdOf, data.selectedId)};
}

function getSelectedItem(data: AgentsManageData): Readonly<AgentManagementItem> | undefined {
  return data.selected
    ? data.snapshot.items.find((item) => item.name === data.selected!.name && item.sourceKind === data.selected!.sourceKind)
    : undefined;
}

function createEmptyDraft(): AgentsCommandDraft {
  return {capability: 'readonly', description: '', effort: 'inherit', instructions: '', mcp: false, name: '', tools: ['read_files', 'glob', 'grep']};
}

/**
 * 表单草稿的字段级校验：只拦「用户能立刻改掉」的问题。
 *
 * 受控写入端口用文件级校验兜底，序列化失败只会折成通用的 `invalid_manifest`，
 * 因此必填项、保留名与能力上限这类能定位到字段的问题必须在落盘前用中文说明。
 */
function validateCustomDraft(form: AgentsCustomForm): string | undefined {
  const draft = form.draft;
  if (form.kind === 'create') {
    if (!isValidSubagentName(draft.name)) {
      return `name 必填：小写字母或数字开头，只能包含小写字母、数字、连字符或下划线（最多 ${MAX_SUBAGENT_NAME_CODE_POINTS} 字符）`;
    }
    if (isBuiltinSubagentName(draft.name)) {
      return `name「${draft.name}」是内置 Agent 保留名，请换一个名称`;
    }
  }
  const description = draft.description.trim();
  if (description === '') {
    return 'description 必填：一句话说明这个 Agent 能做什么';
  }
  if (Array.from(description).length > MAX_CUSTOM_SUBAGENT_DESCRIPTION_CODE_POINTS) {
    return `description 最多 ${MAX_CUSTOM_SUBAGENT_DESCRIPTION_CODE_POINTS} 字符`;
  }
  if (draft.instructions.trim() === '') {
    return 'instructions 必填：这是 Agent 的角色正文';
  }
  if (Buffer.byteLength(draft.instructions, 'utf8') > MAX_CUSTOM_SUBAGENT_BODY_BYTES) {
    return `instructions 超过 ${MAX_CUSTOM_SUBAGENT_BODY_BYTES} 字节上限`;
  }
  const disallowed = findDisallowedTools(draft);
  if (disallowed.length > 0) {
    return `${draft.capability === 'readonly' ? '只读' : '通用'}能力不允许这些工具：${disallowed.join(', ')}；请先在 Tools 取消勾选`;
  }
  return undefined;
}

function fromManifest(name: string, manifest: Readonly<CustomSubagentManifest>): AgentsCommandDraft {
  return {name, capability: manifest.capability, description: manifest.description, effort: manifest.effort, instructions: manifest.instructions, mcp: manifest.mcp, ...(manifest.modelProfileId ? {modelProfileId: manifest.modelProfileId} : {}), ...(manifest.skillNames !== undefined ? {skillNames: [...manifest.skillNames]} : {}), tools: [...manifest.tools]};
}

function toManifest(draft: AgentsCommandDraft): CustomSubagentManifest {
  return {capability: draft.capability, description: draft.description, effort: draft.effort, instructions: draft.instructions, mcp: draft.mcp, ...(draft.modelProfileId ? {modelProfileId: draft.modelProfileId} : {}), ...(draft.skillNames !== undefined ? {skillNames: [...draft.skillNames]} : {}), tools: [...draft.tools]};
}

function cloneDraft(draft: AgentsCommandDraft): AgentsCommandDraft {
  return {...draft, tools: [...draft.tools], ...(draft.skillNames !== undefined ? {skillNames: [...draft.skillNames]} : {})};
}

/** 读取当前自定义或内置表单草稿的三态 Skill 策略。 */
function getDraftSkillNames(data: AgentsManageData): string[] | undefined {
  const skillNames = data.customForm ? data.customForm.draft.skillNames : data.builtinForm?.draft.skillNames;
  return skillNames === undefined ? undefined : [...skillNames];
}

function getToolCeiling(capability: AgentsCommandDraft['capability']): string[] {
  return [...(capability === 'readonly' ? READONLY_SUBAGENT_TOOL_CEILING : GENERAL_SUBAGENT_TOOL_CEILING)];
}

/** 草稿中超出当前 capability 上限的工具：表单提示、工具多选标记与落盘前校验共用。 */
function findDisallowedTools(draft: AgentsCommandDraft): string[] {
  const ceiling = new Set(getToolCeiling(draft.capability));
  return draft.tools.filter((tool) => !ceiling.has(tool));
}

/** 列表摘要携带的正文预览：超出上限时截断并标注剩余字符数，避免每帧折行整篇正文。 */
function previewInstructions(instructions: string): string {
  if (instructions.length <= INSTRUCTIONS_PREVIEW_MAX_CHARS) {
    return instructions;
  }
  const chars = Array.from(instructions);
  return `${chars.slice(0, INSTRUCTIONS_PREVIEW_MAX_CHARS).join('')}\n… 其余 ${chars.length - INSTRUCTIONS_PREVIEW_MAX_CHARS} 字符未预览`;
}

function cycleOptionalValue(current: string | undefined, values: string[], direction: number): string | undefined {
  const options: Array<string | undefined> = [undefined, ...values];
  return cycleValue(current, options, direction);
}

function cycleValue<T>(current: T, values: T[], direction: number): T {
  const index = Math.max(0, values.indexOf(current));
  return values[(index + direction + values.length) % values.length];
}

function formatMutationError(result: {code: string; kind: 'validation' | 'conflict' | 'io'; message: string}): string {
  const kind = result.kind === 'conflict' ? '冲突' : result.kind === 'validation' ? '校验失败' : 'I/O 失败';
  return `${kind}（${result.code}）：${result.message}`;
}

function isMove(event: InputEvent): boolean {
  return event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN;
}

function moveDirection(event: InputEvent): number {
  return event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;
}

function clampIndex(index: number, length: number): number {
  return length <= 0 ? 0 : Math.min(Math.max(0, index), length - 1);
}

export {createAgentsSurface};
