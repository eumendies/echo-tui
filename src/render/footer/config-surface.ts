import * as ansi from '../../terminal/ansi';
import {displayWidth} from '../layout';
import {resolveFooterTheme, tokenText, type FooterTheme, type TuiTheme} from '../colors';
import {clampPlainText, padVisibleText} from './text';
import {actionRow, activeBodyWidth, bottom, boxWidth, calculateItemBudget, clampInnerText, contentWidth, dimHint, errorLine, feedbackLine, kvRow, line, moreRow, renderSelectableBody, renderTabsLine, sectionLine, splitRow, top} from './config-panel-rows';
import {constrainLayoutTail, createSelectedWindowRows, normalizeLineLimit} from './window';
import {getProviderPreset, listProviderPresets, providerRequiresApiKey} from '../../config/provider-presets';
import {getGeneralConfigRowIds, getStatusLineConfigRowIds, configProviderSupportsReasoningEffort, getConfigModelReasoningEffort, getSandboxConfigRowIds} from '../../commands/config/state';
import {describeSystemPromptSourceKind, renderSystemPromptSurface} from './system-prompt-surface';
import type {SandboxMode} from '../../sandbox/types';
import type {AppearanceConfigState, ConfigCommandState, ConfigCommandSurface, ConfigFormRow, ConfigSurfaceTab, ConfigTabId, GeneralConfigState, StatusLineConfigState} from '../../types/command';
import type {SandboxConfigState, ToolsConfigState} from '../../types/command';
import type {StatusLineSegment, StatusLineSegments} from '../../config/app-settings-config';
import type {FooterLayout} from '../../types/render';

type RenderConfigPanelOptions = {
  maxLines?: number;
  rows: ConfigFormRow[];
  theme?: TuiTheme;
};

type RenderConfigSurfaceOptions = {
  contentScroll?: number; // 系统提示词阅读态的内容偏移；其他视图忽略。
  maxLines?: number; // footer 可用行预算，不含终端安全留白。
  theme?: TuiTheme; // 当前主题；不在渲染期间读盘。
};

type ConfigListItem =
  | {kind: 'provider'; index: number}
  | {kind: 'add'}
  | {kind: 'save'};

/**
 * 渲染 /config footer surface；状态由 command handler 维护，renderer 只投影快照。
 */
function renderConfigSurface(commandSurface: ConfigCommandSurface, width: number, options: RenderConfigSurfaceOptions = {}): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  let lines: string[];

  if (commandSurface.view === 'systemPrompt') {
    return constrainLayoutTail(
      renderSystemPromptSurface(commandSurface.state, commandSurface.tabs, commandSurface.activeTab, width, {maxLines: options.maxLines, theme: options.theme, scroll: options.contentScroll}),
      options.maxLines
    );
  }

  if (commandSurface.view === 'general') {
    lines = renderGeneralView(commandSurface.state, commandSurface.tabs, commandSurface.activeTab, width, options.maxLines, theme);
  } else if (commandSurface.view === 'statusLine') {
    lines = renderStatusLineView(commandSurface.state, commandSurface.segments, commandSurface.tabs, commandSurface.activeTab, width, options.maxLines, theme);
  } else if (commandSurface.view === 'appearance') {
    lines = renderAppearanceView(commandSurface.state, commandSurface.tabs, commandSurface.activeTab, width, options.maxLines, theme);
  } else if (commandSurface.view === 'tools') {
    lines = renderToolsView(commandSurface.state, commandSurface.tabs, commandSurface.activeTab, width, options.maxLines, theme);
  } else if (commandSurface.view === 'sandbox') {
    lines = renderSandboxView(commandSurface.state, commandSurface.tabs, commandSurface.activeTab, width, options.maxLines, theme);
  } else if (commandSurface.view === 'models') {
    const extraLines = 1 + (commandSurface.state.feedback ? 1 : 0);
    const modelLines = renderConfigPanel(commandSurface.state, width, {
      maxLines: Number.isFinite(options.maxLines) ? Math.max(1, Number(options.maxLines) - extraLines) : options.maxLines,
      rows: commandSurface.rows,
      theme: options.theme
    });
    const panelWidth = boxWidth(width);
    modelLines.splice(1, 0, renderTabsLine(panelWidth, commandSurface.tabs, commandSurface.activeTab, theme));
    if (commandSurface.state.feedback) {
      modelLines.splice(Math.max(1, modelLines.length - 2), 0, feedbackLine(panelWidth, commandSurface.state.feedback, theme));
    }
    lines = modelLines;
  } else if (commandSurface.view === 'error') {
    lines = renderConfigErrorView(commandSurface.error, commandSurface.tabs, commandSurface.activeTab, width, theme);
  } else if (commandSurface.view === 'discardConfirm') {
    lines = renderCenterDiscardConfirm(commandSurface.dirtyTabs, commandSurface.selectedIndex, commandSurface.tabs, commandSurface.activeTab, width, theme);
  } else {
    lines = [];
  }

  return constrainLayoutTail({
    lines,
    cursorRow: Math.max(0, lines.length - 1),
    cursorColumn: 0,
    showCursor: false
  }, options.maxLines);
}

/**
 * 渲染常规设置 Tab；只投影归一化草稿，选中显示预算或消息策略时按可用高度展示单行说明。
 * 使用普通屏幕 footer 的可用宽高，不读盘或改变草稿，状态转移由 command handler 负责。
 */
function renderGeneralView(state: GeneralConfigState, tabs: ConfigSurfaceTab[], activeTab: ConfigTabId, columns: number, maxLines: number | undefined, theme: FooterTheme): string[] {
  const width = boxWidth(columns);
  const rowIds = getGeneralConfigRowIds(state);
  const rows = rowIds.map((rowId) => describeGeneralConfigRow(state, rowId));
  const selectedRow = rowIds[state.selectedIndex];
  const hint = selectedRow === 'historyRenderLineLimit'
    ? '控制恢复会话时渲染的消息行数，不影响模型上下文；回看受终端滚动历史上限限制'
    : selectedRow === 'renderMode'
      ? '全屏渲染使用 alternate screen；切换后需要重启 echo-tui 生效'
    : selectedRow === 'activeTurnMessagePolicy'
      ? '下一轮生效；即时引导不强停工具，等待其完成'
      : undefined;
  const limit = normalizeLineLimit(maxLines);
  // 极小高度优先保留真实焦点；说明、反馈和边框不能挤掉唯一可操作行。
  const showFrame = limit >= 5;
  const showFeedback = Boolean(state.error || state.feedback) && limit >= 6;
  const frameLines = (showFrame ? 4 : 0) + (showFeedback ? 1 : 0);
  const showHint = hint !== undefined && showFrame && limit > frameLines + 1;
  const visibleRows = createSelectedWindowRows(rows, state.selectedIndex, Math.max(1, limit - frameLines - (showHint ? 1 : 0)));
  const lines = showFrame
    ? [top(width, ' CONFIG ', 'accentStrong', theme, ansi.dim('常规')), renderTabsLine(width, tabs, activeTab, theme)]
    : [];

  for (const row of visibleRows) {
    if (row.kind === 'more') {
      lines.push(moreRow(width, row.direction, row.count, theme));
    } else if (row.item.action) {
      lines.push(actionRow(width, row.item.label, row.item.value, row.index === state.selectedIndex, false, theme));
    } else {
      lines.push(splitRow(width, row.item.label, row.item.value, row.index === state.selectedIndex, theme));
    }
  }

  if (showFeedback) {
    lines.push(state.error ? errorLine(width, state.error, theme) : feedbackLine(width, state.feedback!, theme));
  }
  if (showHint) {
    lines.push(line(width, dimHint(width, hint), theme));
  }
  if (showFrame) {
    lines.push(line(width, dimHint(width, 'Tab 切换 · ↑/↓ 移动 · ←/→ 调整 · Enter 执行 · Esc 关闭'), theme));
    lines.push(bottom(width, theme));
  }
  return lines;
}

/** 常规设置的展示文本；inline 面板与 fullscreen 页面共用同一份标签与取值。 */
export function describeGeneralConfigRow(state: GeneralConfigState, rowId: string): {action?: boolean; label: string; value: string} {
  if (rowId === 'compactionThreshold') return {label: '自动压缩阈值', value: `${Math.round(state.draft.compactionThresholdRatio * 100)}%`};
  if (rowId === 'skillCatalogRatio') return {label: '技能列表上下文占比上限', value: `${Math.round(state.draft.skillCatalogContextRatio * 100)}%`};
  if (rowId === 'slashSuggestionLimit') return {label: 'Slash 建议最多显示', value: `${state.draft.slashSuggestionMaxVisible} 条`};
  if (rowId === 'reasoningSummary') return {label: '显示推理摘要', value: state.draft.showReasoningSummary ? '开' : '关'};
  if (rowId === 'statusLine') return {label: '状态栏显示项', value: formatStatusLineSegmentsSummary(state.draft.statusLineSegments)};
  if (rowId === 'historyRenderLineLimit') return {label: '历史重绘预算', value: state.draft.historyRenderLineLimit === 0 ? '不限' : `约 ${state.draft.historyRenderLineLimit.toLocaleString('en-US')} 行`};
  if (rowId === 'mouseInteraction') return {label: 'UI 鼠标交互', value: state.draft.mouseInteractionEnabled ? '开' : '关'};
  if (rowId === 'renderMode') return {label: '渲染模式', value: state.draft.renderMode === 'fullscreen' ? '全屏渲染' : '就地渲染'};
  if (rowId === 'defaultInteractionMode') return {label: '默认启动模式', value: state.draft.defaultInteractionMode};
  if (rowId === 'autoCompressImages') return {label: '超限图片自动压缩', value: state.draft.autoCompressImages ? '开' : '关'};
  if (rowId === 'checkUpdatesOnStartup') return {label: '启动时检查更新', value: state.draft.checkUpdatesOnStartup ? '开' : '关'};
  if (rowId === 'toolApprovalMode') return {label: '工具审批模式', value: state.draft.toolApprovalMode};
  if (rowId === 'toolApprovalModel') {
    const profile = state.approvalModelProfiles.find((candidate) => candidate.id === state.draft.toolApprovalModelProfileId);
    return {label: '自动审批模型', value: profile ? `${profile.model} (${profile.provider})` : '未配置（无法保存 auto）'};
  }
  if (rowId === 'titleModel') {
    const profile = state.approvalModelProfiles.find((candidate) => candidate.id === state.draft.titleGenerationModelProfileId);
    const value = !state.draft.titleGenerationEnabled
      ? '不生成'
      : profile
        ? `${profile.model} (${profile.provider})`
        : '跟随当前模型';
    return {label: '标题生成模型', value};
  }
  if (rowId === 'instructionFile') return {label: '项目指令文件', value: state.draft.agentInstructionFileName};
  if (rowId === 'systemPrompt') return {label: '系统提示词', value: describeSystemPromptSourceKind(state.systemPromptSummary.kind)};
  if (rowId === 'sandbox') return {label: '沙箱设置', value: state.sandboxSummary || '打开设置'};
  if (rowId === 'activeTurnMessagePolicy') return {label: '响应期间发送消息', value: state.draft.activeTurnMessagePolicy === 'steer' ? '即时引导' : '排队'};
  return {action: true, label: '保存常规设置', value: '写入 ~/.echo/config.json'};
}

type ToolsRenderRow =
  | {
      kind: 'section'; // 不可操作的分节标题，仍计入窗口高度。
      label: string; // 内置或 MCP 服务的显示分组。
    }
  | {
      kind: 'item'; // 工具开关或保存动作。
      index: number; // 工具选择索引，items.length 为保存行。
    };

/**
 * 在普通屏幕 footer 内投影主 Agent 工具；仅保留分组、双列短说明、操作提示及反馈，优先保留焦点。
 * 中文用途说明与其他配置页共用右对齐双列；Todo 只占一行，未识别偏好不归入内置工具。
 */
function renderToolsView(state: ToolsConfigState, tabs: ConfigSurfaceTab[], activeTab: ConfigTabId, columns: number, maxLines: number | undefined, theme: FooterTheme): string[] {
  const width = boxWidth(columns);
  const rows: ToolsRenderRow[] = [];
  let previousSection = '';
  state.items.forEach((item, index) => {
    const section = item.unknown ? '未识别工具' : item.serverName ? `MCP · ${item.serverName}` : '内置工具';
    if (section !== previousSection) {
      rows.push({kind: 'section', label: section});
      previousSection = section;
    }
    rows.push({kind: 'item', index});
  });
  rows.push({kind: 'item', index: state.items.length});
  const selectedRow = rows.findIndex((row) => row.kind === 'item' && row.index === state.selectedIndex);
  const limit = Number.isFinite(maxLines) ? Math.max(1, Math.floor(Number(maxLines))) : Infinity;
  // 极小高度先收起边框，不能让尾部裁剪吞掉当前焦点。
  const showFrame = limit >= 5;
  const showFeedback = Boolean(state.error || state.feedback) && limit >= 6;
  const fixed = (showFrame ? 4 : 0) + (showFeedback ? 1 : 0);
  const visibleRows = createSelectedWindowRows(rows, selectedRow, Math.max(1, limit - fixed));
  const lines = showFrame
    ? [top(width, ' 主 Agent 工具 ', 'accentStrong', theme), renderTabsLine(width, tabs, activeTab, theme)]
    : [];
  for (const row of visibleRows) {
    if (row.kind === 'more') {
      lines.push(moreRow(width, row.direction, row.count, theme));
    } else if (row.item.kind === 'section') {
      lines.push(sectionLine(width, row.item.label, theme));
    } else {
      const index = row.item.index;
      const item = state.items[index];
      if (!item) {
        lines.push(actionRow(width, '保存主 Agent 工具', '写入 ~/.echo/config.json', index === state.selectedIndex, false, theme));
      } else {
        const enabled = item.names.includes('run_bash_command') || !item.names.some((name) => state.draft.disabledTools.includes(name));
        const status = item.available ? item.description : `${item.description}（暂不可用）`;
        lines.push(splitRow(width, `${enabled ? '●' : '○'} ${item.label}`, status, index === state.selectedIndex, theme));
      }
    }
  }
  if (showFeedback) lines.push(state.error ? errorLine(width, state.error, theme) : feedbackLine(width, state.feedback!, theme));
  if (showFrame) {
    lines.push(line(width, dimHint(width, 'Tab 切换 · ↑/↓ 移动 · Space/Enter 切换 · Enter 保存 · Esc 关闭'), theme), bottom(width, theme));
  }
  return lines;
}

// 子面板行标签与 ui.statusLine 的字段一一对应；Record 保证新增字段不会漏掉文案。
const STATUS_LINE_SEGMENT_LABELS: Record<StatusLineSegment, string> = {
  approval: '全部工具已授权',
  contextUsage: '上下文用量',
  dir: '目录',
  effort: '推理强度',
  model: '模型',
  rate: '输出速率',
  title: '会话标题'
};

/**
 * 把开关集合压成单行摘要，供常规 Tab 的入口行展示；只表达数量，不重复列名。
 */
function formatStatusLineSegmentsSummary(segments: StatusLineSegments): string {
  const labels = Object.keys(STATUS_LINE_SEGMENT_LABELS) as StatusLineSegment[];
  const enabled = labels.filter((segment) => segments[segment]).length;

  if (enabled === labels.length) {
    return `${labels.length} 项全开`;
  }

  return enabled === 0 ? '全部隐藏' : `${enabled} 项开启`;
}

/**
 * 渲染状态栏显示项子面板：固定六个开关行加一行保存动作，复用配置类面板的边框与双列原语。
 * 高度不足时优先保留焦点行，其次保留外框与 Tab strip，反馈行最先让位。
 */
function renderStatusLineView(state: StatusLineConfigState, segments: StatusLineSegments, tabs: ConfigSurfaceTab[], activeTab: ConfigTabId, columns: number, maxLines: number | undefined, theme: FooterTheme): string[] {
  const width = boxWidth(columns);
  const rows = getStatusLineConfigRowIds().map((rowId) => rowId === 'save'
    ? {action: true, label: '保存常规设置', value: '写入 ~/.echo/config.json'}
    : {action: false, label: STATUS_LINE_SEGMENT_LABELS[rowId], value: segments[rowId] ? '开' : '关'});
  const limit = normalizeLineLimit(maxLines);
  const showFrame = limit >= 5;
  const showFeedback = Boolean(state.error || state.feedback) && limit >= 6;
  const fixedLines = (showFrame ? 4 : 0) + (showFeedback ? 1 : 0);
  const visibleRows = createSelectedWindowRows(rows, state.selectedIndex, Math.max(1, limit - fixedLines));
  const lines = showFrame
    ? [top(width, ' CONFIG ', 'accentStrong', theme, ansi.dim('状态栏')), renderTabsLine(width, tabs, activeTab, theme)]
    : [];

  for (const row of visibleRows) {
    if (row.kind === 'more') {
      lines.push(moreRow(width, row.direction, row.count, theme));
    } else if (row.item.action) {
      lines.push(actionRow(width, row.item.label, row.item.value, row.index === state.selectedIndex, false, theme));
    } else {
      lines.push(splitRow(width, row.item.label, row.item.value, row.index === state.selectedIndex, theme));
    }
  }

  if (showFeedback) {
    lines.push(state.error ? errorLine(width, state.error, theme) : feedbackLine(width, state.feedback!, theme));
  }
  if (showFrame) {
    lines.push(line(width, dimHint(width, 'Tab 切换 · ↑/↓ 移动 · Enter/←/→ 切换 · Esc 返回'), theme));
    lines.push(bottom(width, theme));
  }
  return lines;
}

function renderAppearanceView(state: AppearanceConfigState, tabs: ConfigSurfaceTab[], activeTab: ConfigTabId, columns: number, maxLines: number | undefined, theme: FooterTheme): string[] {
  const width = boxWidth(columns);
  const fixedLines = 5 + (state.error || state.feedback ? 1 : 0) + (state.themes.length === 0 ? 1 : 0);
  const visibleRows = Number.isFinite(maxLines)
    ? createSelectedWindowRows(state.themes, state.selectedIndex, calculateItemBudget(maxLines, fixedLines))
    : state.themes.map((item, index) => ({kind: 'item' as const, item, index}));
  const lines = [top(width, ' CONFIG ', 'accentStrong', theme, ansi.dim('外观')), renderTabsLine(width, tabs, activeTab, theme)];

  if (state.themes.length === 0) {
    lines.push(line(width, ansi.dim('当前没有可用的内置 theme。'), theme));
  }

  for (const row of visibleRows) {
    if (row.kind === 'more') {
      lines.push(moreRow(width, row.direction, row.count, theme));
    } else {
      const marker = row.item.selected ? tokenText(theme, 'success', '●') : tokenText(theme, 'muted', '○');
      lines.push(presetRow(width, `${marker} ${row.item.label}`, row.item.description, row.index === state.selectedIndex, theme));
    }
  }

  if (state.error) {
    lines.push(errorLine(width, state.error, theme));
  } else if (state.feedback) {
    lines.push(feedbackLine(width, state.feedback, theme));
  }
  lines.push(line(width, dimHint(width, 'Tab 切换 · ↑/↓ 移动 · Enter 应用主题 · Esc 关闭'), theme));
  lines.push(bottom(width, theme));
  return lines;
}

const SANDBOX_MODE_LABELS: Record<SandboxMode, string> = {
  off: '关闭',
  'read-only': '只读',
  'workspace-write': '工作区可写'
};

/**
 * 渲染沙箱设置 Tab；行集合与 handler 共享投影，数值只显示草稿，保存动作与常规 Tab 同构。
 */
function renderSandboxView(state: SandboxConfigState, tabs: ConfigSurfaceTab[], activeTab: ConfigTabId, columns: number, maxLines: number | undefined, theme: FooterTheme): string[] {
  const width = boxWidth(columns);

  if (state.pathInput !== undefined) {
    // 输入超宽时显示层从开头截断,保留结尾光标与最新输入;pathInput 数据仍完整保存。
    const visibleInput = tailWindow(`${state.pathInput}█`, sandboxInputValueBudget(width));
    const inputLines = [
      top(width, ' CONFIG ', 'accentStrong', theme, ansi.dim('沙箱')),
      renderTabsLine(width, tabs, activeTab, theme),
      splitRow(width, '新目录路径', visibleInput, true, theme)
    ];

    if (state.error) {
      inputLines.push(errorLine(width, state.error, theme));
    }

    inputLines.push(line(width, dimHint(width, 'Enter 确认添加 · Esc 取消'), theme), bottom(width, theme));
    return inputLines;
  }

  const rows = getSandboxConfigRowIds(state).map((rowId): {label: string; value: string; action: boolean; danger: boolean} => {
    if (rowId === 'mode') return {label: '沙箱档位', value: SANDBOX_MODE_LABELS[state.draft.mode], action: false, danger: false};
    if (rowId === 'network') return {label: '允许网络访问', value: state.draft.network ? '开' : '关', action: false, danger: false};
    if (rowId === 'header') return {label: '额外可写目录', value: '', action: false, danger: false};
    if (rowId === 'addPath') return {label: '+ 添加可写目录', value: 'Enter 输入绝对路径', action: true, danger: false};
    if (rowId === 'save') return {label: '保存沙箱设置', value: '写入 ~/.echo/config.json', action: true, danger: false};
    const pathIndex = Number(rowId.slice('path:'.length));
    return {label: `  ↳ ${state.draft.extraWritablePaths[pathIndex] ?? ''}`, value: 'Enter 移除', action: true, danger: true};
  });
  const fixedLines = 5 + (state.error || state.feedback ? 1 : 0);
  const visibleRows = Number.isFinite(maxLines)
    ? createSelectedWindowRows(rows, state.selectedIndex, calculateItemBudget(maxLines, fixedLines))
    : rows.map((item, index) => ({kind: 'item' as const, item, index}));
  const lines = [top(width, ' CONFIG ', 'accentStrong', theme, ansi.dim('沙箱')), renderTabsLine(width, tabs, activeTab, theme)];

  for (const row of visibleRows) {
    if (row.kind === 'more') {
      lines.push(moreRow(width, row.direction, row.count, theme));
    } else if (row.item.action) {
      lines.push(actionRow(width, row.item.label, row.item.value, row.index === state.selectedIndex, row.item.danger, theme));
    } else {
      lines.push(splitRow(width, row.item.label, row.item.value, row.index === state.selectedIndex, theme));
    }
  }

  if (state.error) {
    lines.push(errorLine(width, state.error, theme));
  } else if (state.feedback) {
    lines.push(feedbackLine(width, state.feedback, theme));
  }
  lines.push(line(width, dimHint(width, 'Tab 切换 · ↑/↓ 移动 · ←/→ 调整 · Enter 执行 · Esc 返回'), theme));
  lines.push(bottom(width, theme));
  return lines;
}

function renderConfigErrorView(error: string, tabs: ConfigSurfaceTab[], activeTab: ConfigTabId, columns: number, theme: FooterTheme): string[] {
  const width = boxWidth(columns);
  return [
    top(width, ' CONFIG ', 'accentStrong', theme, ansi.dim('错误')),
    renderTabsLine(width, tabs, activeTab, theme),
    line(width, '', theme),
    errorLine(width, error, theme),
    line(width, '', theme),
    line(width, dimHint(width, 'Tab 切换 · Esc 关闭'), theme),
    bottom(width, theme)
  ];
}

function renderCenterDiscardConfirm(dirtyTabs: string[], selectedIndex: number, tabs: ConfigSurfaceTab[], activeTab: ConfigTabId, columns: number, theme: FooterTheme): string[] {
  const width = boxWidth(columns);
  return [
    top(width, ' CONFIG ', 'warning', theme, ansi.dim('未保存的更改')),
    renderTabsLine(width, tabs, activeTab, theme),
    line(width, ansi.dim(`未保存：${dirtyTabs.join('、')}`), theme),
    actionRow(width, '继续编辑', '返回配置中心', selectedIndex === 0, false, theme),
    actionRow(width, '放弃更改', '关闭 /config', selectedIndex === 1, true, theme),
    line(width, dimHint(width, '↑/↓ 移动 · Enter 确认 · Esc 返回'), theme),
    bottom(width, theme)
  ];
}

/** 窄终端优先保留当前 Tab，再向两侧扩展；非选中 Tab 可省略但不能挤掉当前页标签。 */
function renderConfigPanel(state: ConfigCommandState, columns: number, options: RenderConfigPanelOptions): string[] {
  const theme = resolveFooterTheme(options.theme);
  const width = boxWidth(columns);

  if (state.mode === 'preset') {
    return renderPresetView(state, width, options.maxLines, theme);
  }
  if (state.mode === 'modelList') {
    return renderModelListView(state, width, options.maxLines, theme);
  }
  if (state.mode === 'form') {
    return renderFormView(state, width, options.rows, options.maxLines, theme);
  }
  if (state.mode === 'headerList') {
    return renderHeaderListView(state, width, options.maxLines, theme);
  }
  if (state.mode === 'headerDetail') {
    return renderHeaderDetailView(state, width, theme);
  }
  if (state.mode === 'modelDetail') {
    return renderModelDetailView(state, width, theme);
  }
  return renderListView(state, width, options.maxLines, theme);
}

function renderListView(state: ConfigCommandState, width: number, maxLines: number | undefined, theme: FooterTheme): string[] {
  const status = state.error
    ? tokenText(theme, 'danger', '错误')
    : state.draft.providers.length > 0
      ? ansi.dim('草稿')
      : ansi.dim('空');
  const lines = [top(width, ' PROVIDERS ', 'accentStrong', theme, status), line(width, '', theme)];
  const items = createListItems(state);
  const fixedLineCount = 5 + (state.error ? 2 : 0) + (state.draft.providers.length === 0 ? 1 : 0);
  const visibleRows = Number.isFinite(maxLines) && items.length + fixedLineCount > Number(maxLines)
    ? createSelectedWindowRows(items, state.providerIndex, calculateItemBudget(maxLines, fixedLineCount))
    : items.map((item, index) => ({kind: 'item' as const, item, index}));

  if (state.draft.providers.length === 0) {
    lines.push(line(width, `  ${ansi.dim('还没有 provider，请选择“新增 provider”')}`, theme));
  }

  for (const row of visibleRows) {
    if (row.kind === 'more') {
      lines.push(moreRow(width, row.direction, row.count, theme));
    } else {
      lines.push(renderListItemRow(width, state, row.item, theme));
    }
  }

  appendError(lines, state, width, theme);
  lines.push(line(width, '', theme));
  lines.push(line(width, dimHint(width, '↑/↓ 移动 · Enter 打开/新增/保存 · d 删除 · Esc 取消'), theme));
  lines.push(bottom(width, theme));
  return lines;
}

function createListItems(state: ConfigCommandState): ConfigListItem[] {
  return [
    ...state.draft.providers.map((_provider, index) => ({kind: 'provider' as const, index})),
    {kind: 'add'},
    {kind: 'save'}
  ];
}

function renderListItemRow(width: number, state: ConfigCommandState, item: ConfigListItem, theme: FooterTheme): string {
  if (item.kind === 'provider') {
    const provider = state.draft.providers[item.index];
    const preset = getProviderPreset(provider.preset);
    const hasCredential = preset ? !providerRequiresApiKey(preset) || provider.apiKey !== '' : provider.apiKey !== '';
    return providerRow(width, provider.label || provider.id, hasCredential, provider.models.length, item.index === state.providerIndex, theme);
  }

  if (item.kind === 'add') {
    return actionRow(width, '+ 新增 provider', '创建 provider 配置', state.providerIndex === state.draft.providers.length, false, theme);
  }

  return actionRow(width, '保存更改', '写入 ~/.echo/config.json', state.providerIndex === state.draft.providers.length + 1, false, theme);
}

function providerRow(width: number, nameText: string, hasKey: boolean, modelCount: number, active: boolean, theme: FooterTheme): string {
  const inner = contentWidth(width);
  const key = hasKey ? tokenText(theme, 'success', '●') : tokenText(theme, 'muted', '○');
  const name = tokenText(theme, active ? 'accentStrong' : 'accent', active ? ansi.bold(nameText) : nameText);
  const right = ansi.dim(`${modelCount} 个 model`);
  const bodyWidth = activeBodyWidth(inner, active);
  const left = `${active ? ' ' : '  '}${key} ${name}`;
  const body = padVisibleText(left, bodyWidth - displayWidth(right)) + right;
  return line(width, renderSelectableBody(inner, body, active, theme), theme);
}

function renderFormView(state: ConfigCommandState, width: number, rows: ConfigFormRow[], maxLines: number | undefined, theme: FooterTheme): string[] {
  const provider = state.draft.providers[state.providerIndex];
  const title = ` ${provider?.label || '新 provider'} `;
  const fullLines = [
    top(width, title, 'accentStrong', theme, ansi.dim('provider')),
    line(width, '', theme),
    sectionLine(width, '连接信息', theme)
  ];

  rows.forEach((row, rowIndex) => {
    if (row.kind === 'preset' || row.kind === 'field' || row.kind === 'headers') {
      fullLines.push(renderFormSelectableRow(state, width, row, rowIndex, theme));
    }
  });

  fullLines.push(line(width, '', theme));
  fullLines.push(sectionLine(width, `模型 (${provider?.models.length || 0})`, theme));
  rows.forEach((row, rowIndex) => {
    if (row.kind === 'model' || row.kind === 'addModel' || row.kind === 'listModels') {
      fullLines.push(renderFormSelectableRow(state, width, row, rowIndex, theme));
    }
  });

  fullLines.push(dividerLine(width, theme));
  rows.forEach((row, rowIndex) => {
    if (row.kind === 'deleteProvider' || row.kind === 'save') {
      fullLines.push(renderFormSelectableRow(state, width, row, rowIndex, theme));
    }
  });

  appendError(fullLines, state, width, theme);
  fullLines.push(line(width, '', theme));
  fullLines.push(line(width, dimHint(width, '↑/↓ 移动 · Enter 打开/编辑 · s 设为默认 · d 删除 · Esc 返回'), theme));
  fullLines.push(bottom(width, theme));

  if (!Number.isFinite(maxLines) || fullLines.length <= Number(maxLines)) {
    return fullLines;
  }

  const lines = [top(width, title, 'accentStrong', theme, ansi.dim('provider')), line(width, '', theme)];
  const visibleRows = createSelectedWindowRows(rows, state.formIndex, calculateItemBudget(maxLines, 5 + (state.error ? 2 : 0)));

  for (const row of visibleRows) {
    if (row.kind === 'more') {
      lines.push(moreRow(width, row.direction, row.count, theme));
    } else {
      lines.push(renderFormSelectableRow(state, width, row.item, row.index, theme));
    }
  }

  appendError(lines, state, width, theme);
  lines.push(line(width, '', theme));
  lines.push(line(width, dimHint(width, '↑/↓ 移动 · Enter 打开/编辑 · s 默认 · d 删除 · Esc 返回'), theme));
  lines.push(bottom(width, theme));
  return lines;
}

function renderFormSelectableRow(state: ConfigCommandState, width: number, row: ConfigFormRow, rowIndex: number, theme: FooterTheme): string {
  const provider = state.draft.providers[state.providerIndex];
  const active = rowIndex === state.formIndex;

  if (row.kind === 'preset') {
    const preset = provider ? getProviderPreset(provider.preset) : undefined;
    return kvRow(width, 'Provider 类型', preset?.label || provider?.preset || '未设置', active, theme);
  }

  if (row.kind === 'field') {
    return fieldRow(width, state, row, active, theme);
  }

  if (row.kind === 'headers') {
    const userCount = Object.keys(provider?.headers || {}).length;
    const presetCount = Object.keys(getProviderPreset(provider?.preset || '')?.headers || {}).length;
    const value = presetCount > 0 ? `${userCount} 个自定义 · ${presetCount} 个内置` : `${userCount} 个自定义`;
    return kvRow(width, '自定义 headers', value, active, theme);
  }

  if (row.kind === 'model') {
    const model = provider?.models[row.modelIndex];
    const selected = model?.id === state.draft.selectedModelId;
    const marker = selected ? tokenText(theme, 'success', '●') : tokenText(theme, 'muted', '○');
    const context = model?.contextWindow ? `ctx ${formatInteger(model.contextWindow)}` : 'ctx 自动';
    return splitRow(width, `${marker} ${model?.model || '未设置'}`, context, active, theme);
  }

  if (row.kind === 'addModel') {
    return actionRow(width, '+ 新增 model', '创建 model 配置', active, false, theme);
  }
  if (row.kind === 'listModels') {
    return actionRow(width, '获取 model 列表', '从 provider 获取', active, false, theme);
  }
  if (row.kind === 'deleteProvider') {
    return actionRow(width, '删除 provider', '从草稿移除', active, true, theme);
  }
  return actionRow(width, '保存更改', '写入 ~/.echo/config.json', active, false, theme);
}

function fieldRow(width: number, state: ConfigCommandState, row: Extract<ConfigFormRow, {kind: 'field'}>, active: boolean, theme: FooterTheme): string {
  const provider = state.draft.providers[state.providerIndex];
  const preset = provider ? getProviderPreset(provider.preset) : undefined;
  const label = row.field === 'label'
    ? '名称'
    : row.field === 'apiKey'
      ? 'API key'
      : row.field === 'baseURL'
        ? 'Base URL'
        : 'Codex auth.json';
  const editing = state.editTarget?.kind === 'field' && state.editTarget.field === row.field;
  let value: string;

  if (editing) {
    value = `${row.field === 'apiKey' ? '•'.repeat(state.editBuffer.length) : state.editBuffer}█`;
  } else if (row.field === 'label') {
    value = provider?.label || '';
  } else if (row.field === 'apiKey') {
    value = provider?.apiKey ? '•'.repeat(Math.min(provider.apiKey.length, 16)) : '未设置';
  } else if (row.field === 'codexAuthFile') {
    value = provider?.codexAuthFile || '~/.codex/auth.json';
  } else if (preset?.baseURLMode === 'fixed') {
    value = preset.baseURL || '内置';
  } else {
    value = provider?.baseURL || '未设置';
  }

  return kvRow(width, label, value, active, theme);
}

function renderHeaderListView(state: ConfigCommandState, width: number, maxLines: number | undefined, theme: FooterTheme): string[] {
  const provider = state.draft.providers[state.providerIndex];
  const headers = Object.entries(provider?.headers || {});
  const items = [...headers.map(([name]) => ({kind: 'header' as const, name})), {kind: 'add' as const}];
  const lines = [top(width, ' 自定义 HEADERS ', 'accentStrong', theme, ansi.dim(provider?.label || 'provider')), line(width, '', theme)];
  const presetCount = Object.keys(getProviderPreset(provider?.preset || '')?.headers || {}).length;

  if (presetCount > 0) {
    lines.push(line(width, ` ${ansi.dim(`${presetCount} 个 header 由 provider 类型管理，值不会显示`)}`, theme));
  }
  if (headers.length === 0) {
    lines.push(line(width, ` ${ansi.dim('还没有自定义 header')}`, theme));
  }

  const fixed = 5 + (presetCount > 0 ? 1 : 0) + (headers.length === 0 ? 1 : 0);
  const visibleRows = Number.isFinite(maxLines)
    ? createSelectedWindowRows(items, state.headerIndex, calculateItemBudget(maxLines, fixed))
    : items.map((item, index) => ({kind: 'item' as const, item, index}));

  for (const row of visibleRows) {
    if (row.kind === 'more') {
      lines.push(moreRow(width, row.direction, row.count, theme));
    } else if (row.item.kind === 'header') {
      lines.push(splitRow(width, row.item.name, '••••••••', row.index === state.headerIndex, theme));
    } else {
      lines.push(actionRow(width, '+ 新增 header', '添加自定义请求 header', row.index === state.headerIndex, false, theme));
    }
  }

  appendError(lines, state, width, theme);
  lines.push(line(width, '', theme));
  lines.push(line(width, dimHint(width, '↑/↓ 移动 · Enter 打开/新增 · Esc 返回'), theme));
  lines.push(bottom(width, theme));
  return lines;
}

function renderHeaderDetailView(state: ConfigCommandState, width: number, theme: FooterTheme): string[] {
  const editor = state.headerEditor;
  const saveIndex = editor?.isNew ? 2 : 3;
  const lines = [
    top(width, editor?.isNew ? ' 新增 HEADER ' : ' 编辑 HEADER ', 'accentStrong', theme),
    line(width, '', theme)
  ];
  const name = state.editTarget?.kind === 'headerName' ? `${state.editBuffer}█` : editor?.name || '未设置';
  const value = state.editTarget?.kind === 'headerValue'
    ? `${'•'.repeat(state.editBuffer.length)}█`
    : editor?.value || editor?.existingValue
      ? '••••••••'
      : '未设置';

  lines.push(kvRow(width, '名称', name, state.headerDetailIndex === 0, theme));
  lines.push(kvRow(width, '值', value, state.headerDetailIndex === 1, theme));
  if (!editor?.isNew) {
    lines.push(actionRow(width, '删除 header', '从 provider 草稿移除', state.headerDetailIndex === 2, true, theme));
  }
  lines.push(actionRow(width, '保存 header', '更新当前草稿', state.headerDetailIndex === saveIndex, false, theme));
  appendError(lines, state, width, theme);
  lines.push(line(width, '', theme));
  lines.push(line(width, dimHint(width, '↑/↓ 移动 · Enter 编辑/确认 · Esc 返回'), theme));
  lines.push(bottom(width, theme));
  return lines;
}

/**
 * 渲染单个模型的可编辑配置；真实 provider 显示默认 effort，fake agent 保持精简字段。
 */
function renderModelDetailView(state: ConfigCommandState, width: number, theme: FooterTheme): string[] {
  const provider = state.draft.providers[state.providerIndex];
  const model = provider?.models[state.modelIndex];
  const supportsEffort = configProviderSupportsReasoningEffort(provider);
  const defaultModelIndex = supportsEffort ? 3 : 2;
  const deleteModelIndex = supportsEffort ? 4 : 3;
  const title = ` ${model?.model || '新 model'} `;
  const lines = [top(width, title, 'accentStrong', theme, ansi.dim('model')), line(width, '', theme)];
  const modelName = state.editTarget?.kind === 'modelName' ? `${state.editBuffer}█` : model?.model || '未设置';
  const contextWindow = state.editTarget?.kind === 'contextWindow'
    ? `${state.editBuffer}█`
    : model?.contextWindow
      ? formatInteger(model.contextWindow)
      : '自动';

  lines.push(kvRow(width, 'Model API id', modelName, state.modelDetailIndex === 0, theme));
  lines.push(kvRow(width, 'Context window', contextWindow, state.modelDetailIndex === 1, theme));
  if (supportsEffort) {
    lines.push(kvRow(width, '默认 Effort', getConfigModelReasoningEffort(model) || 'Provider 默认', state.modelDetailIndex === 2, theme));
  }
  lines.push(actionRow(
    width,
    model?.id === state.draft.selectedModelId ? '当前默认 model' : '设为默认 model',
    model?.id === state.draft.selectedModelId ? '已选择' : '后续请求使用',
    state.modelDetailIndex === defaultModelIndex,
    false,
    theme
  ));
  lines.push(actionRow(width, '删除 model', '从 provider 草稿移除', state.modelDetailIndex === deleteModelIndex, true, theme));
  appendError(lines, state, width, theme);
  lines.push(line(width, '', theme));
  lines.push(line(width, dimHint(width, '↑/↓ 移动 · ←/→ 调整 · Enter 编辑/执行 · Esc 返回'), theme));
  lines.push(bottom(width, theme));
  return lines;
}

function renderModelListView(state: ConfigCommandState, width: number, maxLines: number | undefined, theme: FooterTheme): string[] {
  const modelList = state.modelList;
  const statusText = modelList?.status === 'loading'
    ? '加载中'
    : modelList?.status === 'ready'
      ? '可选择'
      : modelList?.status === 'empty'
        ? '空'
        : modelList?.status === 'unsupported'
          ? '不支持'
          : modelList?.status === 'error'
            ? '错误'
            : 'models';
  const lines = [top(width, ' 可用 MODELS ', 'accentStrong', theme, ansi.dim(statusText)), line(width, '', theme)];

  if (!modelList || modelList.status === 'loading') {
    lines.push(line(width, ` ${ansi.dim('正在从 provider 获取 models...')}`, theme));
  } else if (modelList.status === 'ready') {
    const visibleRows = Number.isFinite(maxLines)
      ? createSelectedWindowRows(modelList.models, modelList.selectedIndex, calculateItemBudget(maxLines, 5 + (modelList.truncated ? 1 : 0)))
      : modelList.models.map((model, index) => ({kind: 'item' as const, item: model, index}));

    for (const row of visibleRows) {
      if (row.kind === 'more') {
        lines.push(moreRow(width, row.direction, row.count, theme));
      } else {
        lines.push(modelRow(width, clampInnerText(row.item.id, contentWidth(width) - 2), row.index === modelList.selectedIndex, theme));
      }
    }

    if (modelList.truncated) {
      lines.push(line(width, ` ${ansi.dim(clampInnerText('仅显示前 100 个 models', contentWidth(width) - 1))}`, theme));
    }
  } else if (modelList.status === 'empty') {
    lines.push(line(width, ` ${ansi.dim('provider 未返回 models')}`, theme));
  } else {
    lines.push(line(width, ` ${tokenText(theme, 'danger', '▌')} ${ansi.dim(clampPlainText(modelList.error || '无法列出模型', width - 6))}`, theme));
  }

  lines.push(line(width, '', theme));
  lines.push(line(width, dimHint(width, modelList?.status === 'ready' ? '↑/↓ 移动 · Enter 添加 model · Esc 返回' : 'Enter/Esc 返回'), theme));
  lines.push(bottom(width, theme));
  return lines;
}

function renderPresetView(state: ConfigCommandState, width: number, maxLines: number | undefined, theme: FooterTheme): string[] {
  const presets = listProviderPresets();
  const lines = [top(width, ' PROVIDER 类型 ', 'accentStrong', theme, ansi.dim('选择')), line(width, '', theme)];
  const visibleRows = Number.isFinite(maxLines)
    ? createSelectedWindowRows(presets, state.presetIndex, calculateItemBudget(maxLines, 5))
    : presets.map((preset, index) => ({kind: 'item' as const, item: preset, index}));

  for (const row of visibleRows) {
    if (row.kind === 'more') {
      lines.push(moreRow(width, row.direction, row.count, theme));
      continue;
    }

    lines.push(presetRow(width, row.item.label, row.item.description, row.index === state.presetIndex, theme));
  }

  lines.push(line(width, '', theme));
  lines.push(line(width, dimHint(width, '↑/↓ 移动 · Enter 选择 · Esc 返回'), theme));
  lines.push(bottom(width, theme));
  return lines;
}

function appendError(lines: string[], state: ConfigCommandState, width: number, theme: FooterTheme): void {
  if (!state.error) {
    return;
  }

  lines.push(line(width, '', theme));
  lines.push(line(width, ` ${tokenText(theme, 'danger', '▌')} ${ansi.dim(clampPlainText(state.error, width - 6))}`, theme));
}




/**
 * 渲染左右两列设置行；优先保留完整标签和列间隔，长值使用剩余宽度安全截断。
 */

/**
 * 计算沙箱路径输入行右列的显示宽度预算;与 splitRow 的布局公式保持一致,避免二次截断。
 */
function sandboxInputValueBudget(width: number): number {
  const bodyWidth = activeBodyWidth(contentWidth(width), true);
  const leftNaturalWidth = Math.min(1 + displayWidth('新目录路径'), bodyWidth);
  const columnGap = Math.min(2, Math.max(0, bodyWidth - leftNaturalWidth));
  return Math.max(1, bodyWidth - leftNaturalWidth - columnGap);
}

/**
 * 尾部视窗截断:超宽时丢弃开头内容并加省略号前缀,保留结尾(光标所在处)的最新输入。
 */
function tailWindow(text: string, maxWidth: number): string {
  if (maxWidth < 1) {
    return '';
  }
  if (displayWidth(text) <= maxWidth) {
    return text;
  }
  const ellipsis = '…';
  const budget = Math.max(0, maxWidth - displayWidth(ellipsis));
  // 从尾部按码点回溯累计显示宽度,避免把代理对等宽字符切坏。
  const chars = Array.from(text);
  let takenWidth = 0;
  let taken = '';
  for (let index = chars.length - 1; index >= 0; index -= 1) {
    const charWidth = displayWidth(chars[index]);
    if (takenWidth + charWidth > budget) {
      break;
    }
    takenWidth += charWidth;
    taken = chars[index] + taken;
  }
  return ellipsis + taken;
}

function modelRow(width: number, text: string, active: boolean, theme: FooterTheme): string {
  const inner = contentWidth(width);
  const body = `${active ? ' ' : '  '}${tokenText(theme, active ? 'accentStrong' : 'accent', text)}`;
  return line(width, renderSelectableBody(inner, body, active, theme), theme);
}

function presetRow(width: number, labelText: string, descriptionText: string, active: boolean, theme: FooterTheme): string {
  const inner = contentWidth(width);
  const bodyWidth = activeBodyWidth(inner, active);
  const prefix = active ? ' ' : '  ';
  const available = Math.max(1, bodyWidth - displayWidth(prefix));
  const labelWidth = Math.min(displayWidth(labelText), available);
  const descriptionWidth = Math.max(0, available - labelWidth);
  const label = clampInnerText(labelText, labelWidth);
  const description = descriptionWidth > 0 ? clampInnerText(` ${descriptionText}`, descriptionWidth) : '';
  const body = `${prefix}${tokenText(theme, active ? 'accentStrong' : 'accent', active ? ansi.bold(label) : label)}${ansi.dim(description)}`;
  return line(width, renderSelectableBody(inner, body, active, theme), theme);
}







// 在 form 内分隔“provider 终态动作（删除 / 保存）”与上方 model 区，避免视觉粘连
function dividerLine(width: number, theme: FooterTheme): string {
  const rail = tokenText(theme, 'accentDeep', '─'.repeat(Math.max(0, contentWidth(width))));
  return line(width, rail, theme);
}





function formatInteger(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

/**
 * 常规行只展示生效来源；读取失败时明确标注，而不是假装是内置默认。
 */
export {
  renderConfigSurface
};
