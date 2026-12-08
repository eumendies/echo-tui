/**
 * `/config` 的整屏页面呈现（fullscreen 后端）。
 *
 * 页面外壳：标题、四 Tab strip、规则、主体、规则、状态行与键位行；主体按 surface view
 * 分派到常规分组、模型列表+详情、工具、外观预览与各子页面。领域状态全部来自 command
 * 层，渲染层只投影；主题预览使用 surface 携带的完整主题，不在渲染期读盘。
 */
import * as ansi from '../../terminal/ansi';
import {type TuiTheme} from '../../config/theme-config';
import {DEFAULT_APP_SETTINGS, type StatusLineSegment, type StatusLineSegments} from '../../config/app-settings-config';
import {getProviderPreset, listProviderPresets, providerRequiresApiKey} from '../../config/provider-presets';
import {activeBackground, colorBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme} from '../../render/colors';
import {renderAssistantBlock, renderUserBlock} from '../../render/blocks/message-renderer';
import {renderBoxedComposer, resolveComposerTheme} from '../../render/footer/composer-parts';
import {describeGeneralConfigRow} from '../../render/footer/config-surface';
import {configProviderSupportsReasoningEffort, SANDBOX_MODE_LABELS, STATUS_LINE_SEGMENT_LABELS} from '../../commands/config/state';
import {getFullscreenGeneralGroups, getFullscreenGeneralRowIds} from '../../commands/fullscreen/general-config-rows';
import {calculatePageColumns, isPageTooSmall} from '../../render/footer/page-columns';
import {clampPlainText, clampPlainTextKeepEnd, padVisibleText} from '../../render/footer/text';
import {createSelectedWindowRows} from '../../render/footer/window';
import {createComposer} from '../../input/composer';
import {renderComposer, displayWidth, safeRenderWidth} from '../../render/layout';
import {renderToolPairBlock} from '../../render/tool-message-renderer';
import {splitRenderedBlock} from '../../render/transcript-renderer';
import {describeSystemPromptSourceKind, projectSystemPromptReadPage} from '../../render/footer/system-prompt-surface';
import {renderFullscreenStatusLine} from '../footer/status-line';
import {fitColumn, pageHeading, pageJoinColumns, pageKeyHint, pageSectionTitle, rowHints, rowRuleBottom} from './page';

import type {
  AppearanceConfigState,
  CommandThemeInfo,
  ConfigCommandState,
  ConfigCommandSurface,
  ConfigFormRow,
  ConfigTabId,
  ConfigSurfaceTab,
  GeneralConfigState,
  SystemPromptConfigState,
  ToolsConfigState
} from '../../types/command';
import type {ToolCallTranscriptRecord, ToolResultTranscriptRecord} from '../../types/transcript';
import type {FooterLayout} from '../../types/render';
import type {PageSurfaceRenderOptions} from './page';

const BODY_TOP = 4; // 标题、Tab strip、规则与空行之后的主体首行。
const PROVIDER_LABEL_MIN_WIDTH = 10; // Provider 名称让位给模型数的下限：再窄就丢掉右侧统计。
const THEME_BADGE = '  ✓ 当前'; // 当前主题标记；窄栏放不下时整块让位给名称。
const THEME_LABEL_MIN_WIDTH = 10; // 主题名保留的最小列宽，低于它就不再画当前标记。
const EDIT_CURSOR = '█'; // 字段编辑的块光标；与 inline 面板的字段编辑器同形，避免同一功能两套光标。
type PageBody = {
  cursor?: {column: number; row: number}; // 相对主体的光标位置；仅编辑态使用。
  hint: string; // 末行键位提示。
  lines: string[]; // 主体行，长度不超过页面主体高度。
  status: string; // 状态行文本（无颜色标记，由外壳着色）。
  tone?: 'danger' | 'muted' | 'success' | 'warning';
};

/** 页面主体高度：所有配置子视图共用页面外壳预算，子页面页头在主体内部扣除。 */
export function configPageBodyHeight(rows: number): number {
  return Math.max(1, Math.floor(rows) - 7);
}

/** 渲染配置页面。 */
export function renderConfigPage(surface: ConfigCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const rows = Math.max(1, options.rows);
  const theme = resolveFooterTheme(options.theme);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows)) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return {lines, cursorRow: 0, cursorColumn: 0, showCursor: false};
  }

  const columns = Math.max(1, safeRenderWidth(options.width));
  const bodyHeight = configPageBodyHeight(rows);
  const body = renderBody(surface, {
    bodyHeight,
    columns,
    theme,
    tuiTheme: options.theme,
    view: options.view
  });
  const title = tokenText(theme, 'white', ansi.bold(clampPlainText('配置中心', columns)));

  lines[0] = title;
  lines[1] = renderTabStrip(surface.tabs, surface.activeTab, columns, theme);
  lines[2] = tokenText(theme, 'frame', '─'.repeat(columns));
  lines[3] = '';
  for (let index = 0; index < bodyHeight; index += 1) {
    lines[BODY_TOP + index] = body.lines[index] ?? '';
  }
  lines[rowRuleBottom(rows) - 1] = tokenText(theme, 'frame', '─'.repeat(columns));
  lines[rowRuleBottom(rows)] = renderStatusLine(body, columns, theme);
  lines[rowHints(rows)] = body.hint;

  const cursor = body.cursor;
  return {
    lines,
    cursorRow: cursor ? BODY_TOP + cursor.row : Math.max(0, rows - 1),
    cursorColumn: cursor?.column ?? 0,
    showCursor: Boolean(cursor)
  };
}

function renderBody(surface: ConfigCommandSurface, options: {bodyHeight: number; columns: number; theme: FooterTheme; tuiTheme: TuiTheme; view: PageSurfaceRenderOptions['view']}): PageBody {
  switch (surface.view) {
    case 'general':
      return renderGeneralBody(surface.state, options);
    case 'models':
      return renderModelsBody(surface, options);
    case 'tools':
      return renderToolsBody(surface.state, options);
    case 'appearance':
      return renderAppearanceBody(surface.state, options);
    case 'systemPrompt':
      return renderSystemPromptBody(surface.state, options);
    // fullscreen 已把状态栏与沙箱并入常规页，这两个视图只由 inline 后端产生。
    case 'statusLine':
    case 'sandbox':
      return {lines: [tokenText(options.theme, 'muted', '该页面仅在 inline 模式使用')], hint: 'Esc 返回', status: ''};
    case 'discardConfirm':
      return renderDiscardBody(surface.dirtyTabs, surface.selectedIndex, options);
    default:
      return {lines: [tokenText(options.theme, 'danger', clampPlainText(surface.error, options.columns))], hint: 'Esc 返回', status: '', tone: 'danger'};
  }
}

function renderTabStrip(tabs: ConfigSurfaceTab[], activeTab: ConfigTabId, width: number, theme: FooterTheme): string {
  const labels = tabs.map((tab) => {
    const marker = tab.status === 'dirty' ? '● ' : tab.status === 'error' ? '! ' : '';
    const label = ` ${marker}${tab.label} `;
    return tab.id === activeTab
      ? colorBackground(theme.colors.selectionBackground, tokenText(theme, 'accentStrong', ansi.bold(label)))
      : tokenText(theme, tab.status === 'error' ? 'warning' : 'muted', label);
  });
  const strip = labels.join(' ');
  if (displayWidth(strip) <= width) {
    return strip;
  }
  const active = tabs.find((tab) => tab.id === activeTab);
  return active ? labels[tabs.indexOf(active)] : '';
}

function renderStatusLine(body: PageBody, width: number, theme: FooterTheme): string {
  if (body.status === '') {
    return '';
  }

  return tokenText(theme, body.tone === 'danger' ? 'danger' : body.tone === 'success' ? 'success' : body.tone === 'warning' ? 'warning' : 'muted', clampPlainText(body.status, width));
}

// ---------------------------------------------------------------- 常规页

/** 展开行的标签与取值；共同行交回 inline 面板的投影，保持两套 UI 的文案一致。 */
function describeFullscreenGeneralRow(state: GeneralConfigState, rowId: string): {action?: boolean | 'danger'; label: string; value: string} {
  if (rowId.startsWith('statusline:')) {
    const segment = rowId.slice('statusline:'.length) as StatusLineSegment;
    return {label: STATUS_LINE_SEGMENT_LABELS[segment], value: state.draft.statusLineSegments[segment] ? '开' : '关'};
  }

  if (rowId === 'sandbox:mode') {
    return {label: '沙箱档位', value: state.sandbox ? SANDBOX_MODE_LABELS[state.sandbox.mode] : '读取失败'};
  }

  if (rowId === 'sandbox:network') {
    return {label: '允许网络访问', value: state.sandbox ? (state.sandbox.network ? '开' : '关') : '—'};
  }

  if (rowId.startsWith('sandbox:path:')) {
    const index = Number(rowId.slice('sandbox:path:'.length));
    return {action: 'danger', label: `↳ ${state.sandbox?.extraWritablePaths[index] ?? ''}`, value: 'Enter 移除'};
  }

  if (rowId === 'sandbox:addPath') {
    return {action: true, label: '+ 添加可写目录', value: 'Enter 输入绝对路径'};
  }

  return describeGeneralConfigRow(state, rowId);
}

function renderGeneralBody(state: GeneralConfigState, options: {bodyHeight: number; columns: number; theme: FooterTheme; view: PageSurfaceRenderOptions['view']}): PageBody {
  const {bodyHeight, columns, theme} = options;
  const focus = options.view?.focusedPane ?? 'list';
  const groups = getFullscreenGeneralGroups(state);
  const rows = getFullscreenGeneralRowIds(state);
  const selectedIndex = Math.min(Math.max(0, state.selectedIndex), Math.max(0, rows.length - 1));
  const selectedRow = rows[selectedIndex];
  const currentGroup = groups.find((group) => group.rowIds.includes(selectedRow)) ?? groups[0];
  const {margin, contentWidth, split} = calculatePageColumns(columns);
  const indent = ' '.repeat(margin);
  const leftWidth = split ? Math.min(28, Math.max(22, Math.floor(contentWidth * 0.26))) : contentWidth;
  const rightWidth = split ? contentWidth - leftWidth - 3 : contentWidth;
  const fieldWindow = createSelectedWindowRows(currentGroup?.rowIds ?? [], Math.max(0, currentGroup?.rowIds.indexOf(selectedRow) ?? 0), Math.max(1, bodyHeight - 2));
  // 栏头与首个列表项之间留一空行：焦点竖条不会在相邻行连成一条竖线。
  const leftLines = ['', ...renderGroupList(groups, currentGroup?.id, focus === 'list', leftWidth, Math.max(1, bodyHeight - 3), theme)];
  const rightLines = [
    '',
    ...renderFieldWindow(fieldWindow, state, selectedRow, focus === 'content', rightWidth, theme)
  ];
  const lines: string[] = [];
  // 「保存」组只有一行动作，没有可浏览的字段：宽屏也只渲染左栏，右栏整块留空，
  // 左栏宽度与分栏时保持一致，切换分组时列表不发生形变。
  const showDetail = currentGroup?.id !== 'save';

  if (split && showDetail) {
    const head = pageJoinColumns(
      pageHeading(theme, '设置分组', focus === 'list', leftWidth),
      pageHeading(theme, '设置详情', focus === 'content', rightWidth),
      leftWidth,
      rightWidth,
      theme
    );
    lines.push(indent + head);
    for (let index = 0; index < bodyHeight - 1; index += 1) {
      lines.push(indent + pageJoinColumns(leftLines[index] ?? '', rightLines[index] ?? '', leftWidth, rightWidth, theme));
    }
  } else if (split || focus === 'list') {
    lines.push(indent + pageHeading(theme, '设置分组', focus === 'list', split ? leftWidth : contentWidth));
    lines.push(...leftLines.slice(0, bodyHeight - 1).map((line) => line === '' ? '' : indent + line));
  } else {
    lines.push(indent + pageHeading(theme, '设置详情', true, contentWidth));
    lines.push(...rightLines.slice(0, bodyHeight - 1).map((line) => line === '' ? '' : indent + line));
  }

  return {
    lines,
    status: state.error || state.feedback || (state.inlineEdit ? `编辑 ${describeFullscreenGeneralRow(state, state.inlineEdit.rowId).label} · Enter 确认 · Esc 取消` : hintForGeneralRow(selectedRow)),
    tone: state.error ? 'danger' : state.inlineEdit ? 'muted' : 'muted',
    hint: renderGeneralHints(focus, selectedRow, contentWidth, theme)
  };
}

function renderGroupList(groups: ReturnType<typeof getFullscreenGeneralGroups>, selectedId: string | undefined, focused: boolean, width: number, height: number, theme: FooterTheme): string[] {
  const selectedIndex = Math.max(0, groups.findIndex((group) => group.id === selectedId));
  const window = createSelectedWindowRows(groups, selectedIndex, height);
  return window.map((row) => {
    if (row.kind === 'more') {
      return ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, width));
    }

    const current = row.index === selectedIndex;
    // 「保存」是分组列表里唯一的动作项：非选中时也用强调色，与设置分组一眼区分；
    // 选中态仍沿用 accentStrong + 竖条 + 背景，焦点语言在两类分组之间保持一致。
    const tone = current ? 'accentStrong' : row.item.id === 'save' ? 'accent' : 'text';
    const label = tokenText(theme, tone, current ? ansi.bold(row.item.label) : row.item.label);

    // 非选中行保留两列前导空白，与「竖条 + 空格」同宽，焦点移动时文字不位移。
    if (!current) {
      return fitColumn(`  ${label}`, width);
    }

    if (!focused) {
      return fitColumn(`${renderFocusBar(theme)} ${label}`, width);
    }

    return `${renderFocusBar(theme)}${activeBackground(theme, padVisibleText(` ${label}`, width - 1))}`;
  });
}

function renderFieldWindow(
  window: ReturnType<typeof createSelectedWindowRows<string>>,
  state: GeneralConfigState,
  selectedRow: string | undefined,
  focused: boolean,
  width: number,
  theme: FooterTheme
): string[] {
  return window.map((row) => {
    if (row.kind === 'more') {
      return ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, width));
    }

    const item = describeFullscreenGeneralRow(state, row.item);
    const current = row.item === selectedRow;
    const editing = current && state.inlineEdit?.rowId === row.item;
    const value = editing ? `${state.inlineEdit?.text ?? ''}${EDIT_CURSOR}` : item.value;
    return renderTwoColumnRow(item.label, value, current, focused, width, theme, item.action ?? false, editing);
  });
}

/**
 * 两列设置/动作行；action 使用强调色，`danger` 用于删除等破坏性动作。
 *
 * `dot` 是行首状态圆点，颜色独立于标签：宽度在纯文本阶段计入左列预算，
 * 着色放到截断之后，避免带 ANSI 的文本被按字符截断时误算宽度。
 */
function renderTwoColumnRow(
  label: string,
  value: string,
  current: boolean,
  focused: boolean,
  width: number,
  theme: FooterTheme,
  action: boolean | 'danger' = false,
  editing = false,
  dot?: {text: string; token: keyof FooterTheme['colors']} // 行首圆点字形，及其开关语义色的 theme token
): string {
  const actionable = action !== false;
  const danger = action === 'danger';
  const marker = current ? renderFocusBar(theme) : ' ';
  const labelWidth = actionable && value === '' ? Math.max(1, width - 2) : Math.max(8, Math.floor(width * 0.5));
  const dotWidth = dot ? displayWidth(dot.text) + 1 : 0;
  const labelText = clampPlainText(label, Math.max(1, labelWidth - dotWidth));
  const labelPlainWidth = dotWidth + displayWidth(labelText);
  const valueWidth = Math.max(1, width - labelPlainWidth - 3);
  const valueText = clampPlainTextKeepEnd(value, valueWidth);
  const gap = ' '.repeat(Math.max(1, width - labelPlainWidth - displayWidth(valueText) - 2));
  const tone = danger ? 'danger' : (actionable || editing || current) ? 'accentStrong' : 'text';
  const valueTone = danger ? 'danger' : (actionable || editing) ? 'accentStrong' : 'muted';
  const dotText = dot ? `${tokenText(theme, dot.token, dot.text)} ` : '';
  const body = `${dotText}${tokenText(theme, tone, current ? ansi.bold(labelText) : labelText)}${gap}${tokenText(theme, valueTone, valueText)}`;

  if (!current) {
    // 与「竖条 + 空格」保持同样的两列前导空白，选中行文字不左右跳动。
    return `  ${body}`;
  }

  if (!focused) {
    return `${marker} ${body}`;
  }

  return `${marker}${activeBackground(theme, padVisibleText(` ${body}`, Math.max(1, width - 1)))}`;
}

function hintForGeneralRow(rowId: string | undefined): string {
  if (rowId === 'save') return 'Enter 直接写入 ~/.echo/config.json';
  if (rowId === 'historyRenderLineLimit') return '控制恢复会话时渲染的消息行数，不影响模型上下文';
  if (rowId === 'renderMode') return '全屏渲染使用 alternate screen；切换后需要重启 echo-tui 生效';
  if (rowId === 'activeTurnMessagePolicy') return '下一轮生效；即时引导不强停工具';
  return 'Enter 切换/编辑；沙箱目录行 Enter 移除';
}

function renderGeneralHints(focus: 'list' | 'content', selectedRow: string | undefined, width: number, theme: FooterTheme): string {
  const key = (name: string, label: string, token?: keyof FooterTheme['colors']) => pageKeyHint(theme, name, label, token);
  // 「保存」组在列表上直接执行，键位行也必须改成动作语义，不能继续写「→/Enter 字段」。
  const listCandidates = selectedRow === 'save'
    ? [[key('Enter', '保存'), key('↑↓', '分组'), key('Tab', '切页'), key('Esc', '关闭')], [key('Enter', '保存'), key('Esc', '关闭')]]
    : [[key('Tab', '切页'), key('↑↓', '分组'), key('→/Enter', '字段'), key('Esc', '关闭')], [key('↑↓', '分组'), key('→', '字段'), key('Esc', '关闭')]];
  const candidates = focus === 'list'
    ? listCandidates
    : [[key('↑↓', '选择'), key('Enter', '编辑/打开'), key('←', '分组'), key('Tab', '切页')], [key('↑↓', '选择'), key('←/Esc', '分组'), key('Tab', '切页')]];
  return candidates.map((parts) => parts.join('  ')).find((hint) => displayWidth(hint) <= width) ?? key('Esc', '返回');
}

// ---------------------------------------------------------------- 模型页

function renderModelsBody(surface: Extract<ConfigCommandSurface, {view: 'models'}>, options: {bodyHeight: number; columns: number; theme: FooterTheme}): PageBody {
  const {bodyHeight, columns, theme} = options;
  const state = surface.state;
  const {margin, contentWidth, split} = calculatePageColumns(columns);
  const indent = ' '.repeat(margin);
  const leftWidth = split ? Math.min(36, Math.max(26, Math.floor(contentWidth * 0.3))) : contentWidth;
  const rightWidth = split ? contentWidth - leftWidth - 3 : contentWidth;
  const providerRows = [
    ...state.draft.providers.map((provider, index) => ({kind: 'provider' as const, provider, index})),
    {kind: 'add' as const},
    {kind: 'save' as const}
  ];
  const providerWindow = createSelectedWindowRows(providerRows, Math.min(state.providerIndex, providerRows.length - 1), Math.max(1, bodyHeight - 4));
  // 栏头与首个 Provider 行之间留一空行，避免两道焦点竖条相邻。
  const left = ['', ...providerWindow.map((row) => {
    if (row.kind === 'more') {
      return ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, leftWidth));
    }

    if (row.item.kind === 'add') {
      return renderTwoColumnRow('+ 新增 Provider', '', row.index === state.providerIndex, true, leftWidth, theme, true);
    }

    if (row.item.kind === 'save') {
      return renderTwoColumnRow('保存更改', '', row.index === state.providerIndex, true, leftWidth, theme, true);
    }

    return renderProviderRow(row.item.provider, row.index === state.providerIndex, state.providerIndex === row.index, leftWidth, theme);
  })];
  // 「详情」标题与 Provider 名称之间留一空行，避免栏头与信息块粘连。
  const detailHeight = Math.max(1, bodyHeight - 4);
  const right = renderModelDetail(state, surface.rows, rightWidth, detailHeight, theme);
  const provider = state.draft.providers[state.providerIndex];
  const title = provider ? `${provider.label || provider.id || '新 Provider'} / 配置` : '配置';
  const subtitle = provider ? (getProviderPreset(provider.preset)?.label || provider.preset || '未设置 preset') : '请先新增 Provider';
  const lines: string[] = [];

  if (split) {
    lines.push(indent + pageJoinColumns(pageHeading(theme, 'Providers', true, leftWidth), pageHeading(theme, '详情', true, rightWidth), leftWidth, rightWidth, theme));
    for (let index = 0; index < bodyHeight - 1; index += 1) {
      const rightLine = index === 0
        ? ''
        : index === 1
          ? tokenText(theme, 'white', ansi.bold(clampPlainText(title, rightWidth)))
          : index === 2
            ? tokenText(theme, 'muted', clampPlainText(subtitle, rightWidth))
            : (right[index - 3] ?? '');
      lines.push(indent + pageJoinColumns(left[index] ?? '', rightLine, leftWidth, rightWidth, theme));
    }
  } else {
    lines.push(indent + pageHeading(theme, '详情', true, contentWidth));
    lines.push('');
    lines.push(tokenText(theme, 'white', ansi.bold(clampPlainText(title, contentWidth))));
    lines.push(tokenText(theme, 'muted', clampPlainText(subtitle, contentWidth)));
    lines.push(...right.slice(0, detailHeight).map((line) => line === '' ? '' : indent + line));
  }

  return {
    lines,
    status: state.error || state.feedback || `${state.draft.providers.length} 个 Provider · ${state.mode}`,
    tone: state.error ? 'danger' : 'muted',
    hint: renderModelHints(columns, theme)
  };
}

function renderProviderRow(provider: ConfigCommandState['draft']['providers'][number], selected: boolean, focused: boolean, width: number, theme: FooterTheme): string {
  const preset = getProviderPreset(provider.preset);
  const ready = preset ? !providerRequiresApiKey(preset) || provider.apiKey !== '' : provider.apiKey !== '';
  const marker = ready ? '●' : '○';
  const label = provider.label || provider.id || '新 Provider';
  const metaText = `${provider.models.length} 个模型`;
  // 行首两列留给焦点竖条或等宽空格；模型数占「间隔 + 文本」，放不下时整块让给名称，
  // 否则名称与统计的总宽会超过栏宽，把分栏竖线顶向右。
  const contentWidth = Math.max(1, width - 2);
  const metaWidth = displayWidth(metaText) + 2;
  const showMeta = contentWidth - displayWidth(marker) - 1 - metaWidth >= PROVIDER_LABEL_MIN_WIDTH;
  const labelWidth = Math.max(1, contentWidth - displayWidth(marker) - 1 - (showMeta ? metaWidth : 0));
  const labelText = clampPlainText(label, labelWidth);
  const body = `${tokenText(theme, ready ? 'success' : 'muted', marker)} ${tokenText(theme, selected ? 'accentStrong' : 'text', selected ? ansi.bold(labelText) : labelText)}${showMeta ? `  ${ansi.dim(metaText)}` : ''}`;
  return selected && focused
    ? `${renderFocusBar(theme)}${activeBackground(theme, padVisibleText(` ${body}`, Math.max(1, width - 1)))}`
    : fitColumn(`  ${body}`, width);
}

function renderModelDetail(state: ConfigCommandState, rows: ConfigFormRow[], width: number, height: number, theme: FooterTheme): string[] {
  const provider = state.draft.providers[state.providerIndex];

  if (!provider) {
    return [tokenText(theme, 'muted', '请先新增 Provider')];
  }

  if (state.mode === 'list') {
    const preset = getProviderPreset(provider.preset);
    const facts = [
      ['Provider 类型', preset?.label || provider.preset || '未设置'],
      ['名称', provider.label || '未设置'],
      ['API Key', (preset ? providerRequiresApiKey(preset) : true) ? (provider.apiKey ? '已设置' : '未设置') : '不需要'],
      ['Base URL', provider.baseURL || preset?.baseURL || '跟随 preset'],
      ['自定义 Headers', `${Object.keys(provider.headers || {}).length} 个`],
      ['模型', `${provider.models.length} 个`]
    ];

    return facts.map(([label, value]) => renderTwoColumnRow(label, value, false, false, width, theme));
  }

  if (state.mode === 'preset') {
    return windowedRows(listProviderPresets(), state.presetIndex, height, width, (preset, index) => renderTwoColumnRow(preset.label, preset.description, index === state.presetIndex, true, width, theme));
  }

  if (state.mode === 'modelList') {
    const modelList = state.modelList;
    if (!modelList) return ['正在加载模型列表…'];
    if (modelList.status === 'loading') return [tokenText(theme, 'muted', '正在加载模型列表…')];
    if (modelList.status === 'empty') return [tokenText(theme, 'muted', '远端没有返回模型')];
    if (modelList.status !== 'ready') return [tokenText(theme, 'warning', modelList.error || '模型列表不可用')];
    return windowedRows(modelList.models, modelList.selectedIndex, height, width, (model, index) => renderTwoColumnRow(model.id, provider.models.some((item) => item.model === model.id) ? '已添加' : '+ 添加', index === modelList.selectedIndex, true, width, theme));
  }

  if (state.mode === 'headerList') {
    const headers = Object.entries(provider.headers || {});
    const items = [
      ...headers.map(([name]) => ({name, add: false})),
      {name: '+ 新增 Header', add: true}
    ];
    return windowedRows(items, state.headerIndex, height, width, (item, index) => item.add
      ? renderTwoColumnRow(item.name, '', index === state.headerIndex, true, width, theme, true)
      : renderTwoColumnRow(item.name, '••••••••', index === state.headerIndex, true, width, theme));
  }

  if (state.mode === 'headerDetail' && state.headerEditor) {
    const editor = state.headerEditor;
    // 编辑态必须画 buffer：状态机在 Enter 时就进入编辑，只画落库值会让输入看起来毫无反应。
    const editingName = state.editTarget?.kind === 'headerName';
    const editingValue = state.editTarget?.kind === 'headerValue';
    return [
      renderTwoColumnRow('名称', editingName ? `${state.editBuffer}${EDIT_CURSOR}` : (editor.name || '（未填写）'), state.headerDetailIndex === 0, true, width, theme, false, editingName),
      // Header 的值是密钥类内容：编辑时按字符数打点，只让光标指示位置。
      renderTwoColumnRow('值', editingValue ? `${'•'.repeat(state.editBuffer.length)}${EDIT_CURSOR}` : (editor.value ? '••••••••' : '（未填写）'), state.headerDetailIndex === 1, true, width, theme, false, editingValue),
      ...(editor.isNew ? [] : [renderTwoColumnRow('删除 Header', '', state.headerDetailIndex === 2, true, width, theme, 'danger')]),
      renderTwoColumnRow('保存 Header', '', state.headerDetailIndex === (editor.isNew ? 2 : 3), true, width, theme, true)
    ];
  }

  if (state.mode === 'modelDetail') {
    const model = provider.models[state.modelIndex];
    if (!model) return [];
    const supportsEffort = configProviderSupportsReasoningEffort(provider);
    const defaultModelIndex = supportsEffort ? 3 : 2;
    const deleteModelIndex = supportsEffort ? 4 : 3;
    const editingName = state.editTarget?.kind === 'modelName';
    const editingContextWindow = state.editTarget?.kind === 'contextWindow';
    return [
      renderTwoColumnRow('Model API ID', editingName ? `${state.editBuffer}${EDIT_CURSOR}` : (model.model || '（未填写）'), state.modelDetailIndex === 0, true, width, theme, false, editingName),
      renderTwoColumnRow('Context window', editingContextWindow ? `${state.editBuffer}${EDIT_CURSOR}` : (model.contextWindow ? `${model.contextWindow.toLocaleString('en-US')}` : '自动'), state.modelDetailIndex === 1, true, width, theme, false, editingContextWindow),
      ...(supportsEffort ? [renderTwoColumnRow('默认 Effort', formatEffort(model.reasoning?.effort), state.modelDetailIndex === 2, true, width, theme)] : []),
      renderTwoColumnRow('设为默认模型', state.draft.selectedModelId === model.id ? '● 已选择' : '后续请求使用', state.modelDetailIndex === defaultModelIndex, true, width, theme, true),
      renderTwoColumnRow('删除模型', '', state.modelDetailIndex === deleteModelIndex, true, width, theme, 'danger')
    ];
  }

  return renderFormWindow(state, rows, width, height, theme);
}

/**
 * 列表类子视图的可见窗口：焦点不离开可视区，溢出时用「↑/↓ N 更多」占位。
 *
 * 容量必须等于调用方实际绘制的行数（`height`）：多给一行，焦点就会走到被整行切掉的
 * 那一条上（表现为焦点条消失、列表不翻页）。inline 面板的同一批子视图走同一个窗口实现。
 */
function windowedRows<T>(items: T[], selectedIndex: number | undefined, height: number, width: number, renderRow: (item: T, index: number) => string): string[] {
  return createSelectedWindowRows(items, selectedIndex, Math.max(1, height)).map((row) => row.kind === 'more'
    ? ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, width))
    : renderRow(row.item, row.index));
}

type ConfigFormSection = 'connection' | 'models' | 'actions';

/** 表单行所属分区：连接信息、模型集合、底部操作。 */
function configFormSection(row: ConfigFormRow): ConfigFormSection {
  if (row.kind === 'model' || row.kind === 'addModel' || row.kind === 'listModels') {
    return 'models';
  }

  if (row.kind === 'deleteProvider' || row.kind === 'save') {
    return 'actions';
  }

  return 'connection';
}

/**
 * 表单主体投影：窗口内按分区插入标题，模型与操作之间用一条分隔线隔开。
 *
 * 标题不参与 `formIndex`：窗口只按可聚焦条目切片，标题在切片之后按「窗口内首次出现的分区」
 * 插入，因此焦点滚到模型组时标题会跟着出现，也不会被当成一条可选项。
 */
function projectFormRows(
  state: ConfigCommandState,
  rows: ConfigFormRow[],
  width: number,
  budget: number,
  showSections: boolean,
  theme: FooterTheme
): string[] {
  const provider = state.draft.providers[state.providerIndex];
  const window = createSelectedWindowRows(rows, state.formIndex, Math.max(1, budget));
  const lines: string[] = [];
  let previous: ConfigFormSection | undefined;

  for (const row of window) {
    if (row.kind === 'more') {
      lines.push(ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, width)));
      continue;
    }

    if (showSections) {
      const section = configFormSection(row.item);

      if (section !== previous) {
        if (section === 'connection') {
          lines.push(pageSectionTitle(theme, '连接信息', width));
        } else if (section === 'models') {
          lines.push(pageSectionTitle(theme, `模型 (${provider?.models.length || 0})`, width));
        } else {
          lines.push(tokenText(theme, 'accentDeep', '─'.repeat(width)));
        }

        previous = section;
      }
    }

    lines.push(renderFormRow(state, row.item, row.index === state.formIndex, width, theme));
  }

  return lines;
}

/**
 * 表单主体按预算收敛：分区标题也占行，条目预算从整段高度逐级收缩，直到
 * 「标题 + 条目 + 分隔线」装进右栏；连一个条目都装不下时退回无标题的扁平窗口，
 * 优先保证焦点行可见。
 */
function renderFormWindow(state: ConfigCommandState, rows: ConfigFormRow[], width: number, height: number, theme: FooterTheme): string[] {
  const limit = Math.max(1, height);

  for (let budget = limit; budget >= 1; budget -= 1) {
    const lines = projectFormRows(state, rows, width, budget, true, theme);

    if (lines.length <= limit) {
      return lines;
    }
  }

  return projectFormRows(state, rows, width, limit, false, theme);
}

function renderFormRow(state: ConfigCommandState, row: ConfigFormRow, current: boolean, width: number, theme: FooterTheme): string {
  const provider = state.draft.providers[state.providerIndex];
  const preset = provider ? getProviderPreset(provider.preset) : undefined;

  if (row.kind === 'preset') return renderTwoColumnRow('Provider 类型', preset?.label || provider?.preset || '未设置', current, true, width, theme);
  if (row.kind === 'headers') return renderTwoColumnRow('自定义 Headers', `${Object.keys(provider?.headers || {}).length} 个`, current, true, width, theme);
  if (row.kind === 'model') {
    const model = provider?.models[row.modelIndex];
    return renderTwoColumnRow(`${state.draft.selectedModelId === model?.id ? '● ' : ''}${model?.model || '新模型'}`, model?.contextWindow ? `ctx ${model.contextWindow.toLocaleString('en-US')}` : 'ctx 自动', current, true, width, theme);
  }
  if (row.kind === 'addModel') return renderTwoColumnRow('+ 新增模型', '手动填写', current, true, width, theme, true);
  if (row.kind === 'listModels') return renderTwoColumnRow('获取模型列表', preset?.agentType === 'fake' ? '不支持' : '远端', current, true, width, theme, true);
  if (row.kind === 'deleteProvider') return renderTwoColumnRow('删除 Provider', '', current, true, width, theme, 'danger');
  if (row.kind === 'save') return renderTwoColumnRow('保存更改', '写入 ~/.echo/config.json', current, true, width, theme, true);

  const field = row.field;
  const value = field === 'label'
    ? provider?.label || ''
    : field === 'apiKey'
      ? (provider?.apiKey ? '••••••••' : '未设置')
      : field === 'baseURL'
        ? (provider?.baseURL || (preset?.baseURLMode === 'fixed' ? preset.baseURL || '' : '预设默认'))
        : (provider?.codexAuthFile || '~/.codex/auth.json');
  const editing = state.editTarget?.kind === 'field' && state.editTarget.field === field;
  return renderTwoColumnRow(fieldLabel(field), editing ? `${state.editBuffer}${EDIT_CURSOR}` : value, current, true, width, theme, false, editing);
}

function fieldLabel(field: 'label' | 'apiKey' | 'baseURL' | 'codexAuthFile'): string {
  return field === 'label' ? '名称' : field === 'apiKey' ? 'API Key' : field === 'baseURL' ? 'Base URL' : 'Codex auth.json';
}

function formatEffort(effort: unknown): string {
  return typeof effort === 'string' ? effort : 'Provider 默认';
}

function renderModelHints(columns: number, theme: FooterTheme): string {
  const key = (name: string, label: string, token?: keyof FooterTheme['colors']) => pageKeyHint(theme, name, label, token);
  const candidates = [
    [key('↑↓', '选择'), key('→/Enter', '打开'), key('d', '删除'), key('s', '默认'), key('Esc', '返回'), key('Tab', '切页')],
    [key('↑↓', '选择'), key('Enter', '打开'), key('Esc', '返回')]
  ];
  return candidates.map((parts) => parts.join('  ')).find((hint) => displayWidth(hint) <= columns) ?? key('Esc', '返回');
}

// ---------------------------------------------------------------- 工具 / 外观

function renderToolsBody(state: ToolsConfigState, options: {bodyHeight: number; columns: number; theme: FooterTheme}): PageBody {
  const {bodyHeight, columns, theme} = options;
  const {margin, contentWidth} = calculatePageColumns(columns);
  const indent = ' '.repeat(margin);
  const rows = [...state.items.map((item, index) => ({kind: 'item' as const, item, index})), {kind: 'save' as const}];
  const window = createSelectedWindowRows(rows, state.selectedIndex, Math.max(1, bodyHeight - 1));
  const lines = rows.length === 0 ? [] : window.map((row) => {
    if (row.kind === 'more') return indent + ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, contentWidth));
    if (row.item.kind === 'save') return indent + renderTwoColumnRow('保存主 Agent 工具', '写入 ~/.echo/config.json', row.index === state.selectedIndex, true, contentWidth, theme, true);
    const item = row.item.item;
    const enabled = item.names.includes('run_bash_command') || !item.names.some((name) => state.draft.disabledTools.includes(name));
    const description = item.available ? item.description : `${item.description}（暂不可用）`;
    // 圆点走独立染色通道（与 /skills、/mcp 同一套标记色），标签仍保持配置页的正文色。
    const dot = {text: enabled ? '●' : '○', token: enabled ? 'success' as const : 'off' as const};
    return indent + renderTwoColumnRow(item.label, description, row.index === state.selectedIndex, true, contentWidth, theme, false, false, dot);
  });
  const enabledCount = state.items.filter((item) => item.names.includes('run_bash_command') || !item.names.some((name) => state.draft.disabledTools.includes(name))).length;

  return {
    lines: [indent + tokenText(theme, 'white', ansi.bold('主 Agent 工具')), ...lines],
    status: state.error || state.feedback || `${enabledCount} / ${state.items.length} 启用`,
    tone: state.error ? 'danger' : 'muted',
    hint: pageKeyHint(theme, '↑↓', '选择') + '  ' + pageKeyHint(theme, 'Space/Enter', '切换') + '  ' + pageKeyHint(theme, 'Esc', '关闭')
  };
}

function renderAppearanceBody(state: AppearanceConfigState, options: {bodyHeight: number; columns: number; theme: FooterTheme; tuiTheme: TuiTheme}): PageBody {
  const {bodyHeight, columns, theme, tuiTheme} = options;
  const {margin, contentWidth, split} = calculatePageColumns(columns);
  const indent = ' '.repeat(margin);
  const leftWidth = split ? Math.min(34, Math.max(24, Math.floor(contentWidth * 0.32))) : contentWidth;
  const rightWidth = split ? contentWidth - leftWidth - 3 : contentWidth;
  const themeWindow = createSelectedWindowRows(state.themes, state.selectedIndex, Math.max(1, bodyHeight - 3));
  // 栏头与首个主题行之间留一空行，避免焦点竖条连成一条。
  const left = ['', ...themeWindow.map((row) => {
    if (row.kind === 'more') return ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, leftWidth));
    const current = row.index === state.selectedIndex;
    const marker = row.item.selected ? '●' : '○';
    // 当前主题标记让位给名称：窄栏里名称被省略号吃掉就认不出主题了。
    const showBadge = row.item.selected && leftWidth - 2 - displayWidth(marker) - 1 - displayWidth(THEME_BADGE) >= THEME_LABEL_MIN_WIDTH;
    const labelWidth = Math.max(1, leftWidth - 2 - displayWidth(marker) - 1 - (showBadge ? displayWidth(THEME_BADGE) : 0));
    const labelText = clampPlainText(row.item.label, labelWidth);
    const body = `${tokenText(theme, row.item.selected ? 'success' : 'muted', marker)} ${tokenText(theme, current ? 'accentStrong' : 'text', current ? ansi.bold(labelText) : labelText)}${showBadge ? ansi.dim(THEME_BADGE) : ''}`;
    return current ? `${renderFocusBar(theme)}${activeBackground(theme, padVisibleText(` ${body}`, leftWidth - 1))}` : fitColumn(`  ${body}`, leftWidth);
  })];
  const selected = state.themes[state.selectedIndex];
  const preview = renderThemePreview(selected, rightWidth, bodyHeight - 3, tuiTheme, state.statusLineSegments ?? DEFAULT_APP_SETTINGS.statusLineSegments);
  const lines: string[] = [];

  if (split) {
    lines.push(indent + pageJoinColumns(pageHeading(theme, '内置主题', true, leftWidth), pageHeading(theme, '实时预览', true, rightWidth), leftWidth, rightWidth, theme));
    for (let index = 0; index < bodyHeight - 1; index += 1) {
      const rightLine = index === 0
        ? ''
        : index === 1
          ? renderThemeSummary(selected, rightWidth, theme)
          : (preview[index - 2] ?? '');
      lines.push(indent + pageJoinColumns(left[index] ?? '', rightLine, leftWidth, rightWidth, theme));
    }
  } else {
    lines.push(indent + pageHeading(theme, '内置主题', true, contentWidth));
    lines.push(...left.slice(0, bodyHeight - 1).map((line) => line === '' ? '' : indent + line));
  }

  return {
    lines,
    status: state.error || state.feedback || (selected ? `${selected.label} · Enter 应用` : '没有可用主题'),
    tone: state.error ? 'danger' : 'muted',
    hint: pageKeyHint(theme, '↑↓', '选择') + '  ' + pageKeyHint(theme, 'Enter', '应用') + '  ' + pageKeyHint(theme, 'Esc', '关闭')
  };
}

function renderThemePreview(selected: CommandThemeInfo | undefined, width: number, height: number, fallbackTheme: TuiTheme, statusLineSegments: StatusLineSegments): string[] {
  const previewTheme = selected?.preview ?? fallbackTheme;
  const footerTheme = resolveFooterTheme(previewTheme);
  const user = trimPreviewBlock(renderUserBlock('把阅读位置保存成视口锚点。', width, previewTheme));
  const assistant = trimPreviewBlock(renderAssistantBlock([
    '## 视口锚点',
    '',
    '用 `recordId` / `rowOffset` 在 resize 后保持阅读位置。',
    '',
    '```ts',
    'viewport.anchor = {recordId, rowOffset};',
    '```'
  ].join('\n'), width, previewTheme));
  const call: ToolCallTranscriptRecord = {
    argumentsText: '{"path":"src/render-fullscreen/frame-layout.ts"}',
    role: 'tool_call',
    text: '',
    toolCallId: 'config-preview',
    toolName: 'read_files'
  };
  const result: ToolResultTranscriptRecord = {
    details: {kind: 'read_files', truncated: false},
    ok: true,
    role: 'tool_result',
    text: '已读取 28 行',
    toolCallId: 'config-preview',
    toolName: 'read_files'
  };
  const tool = trimPreviewBlock(renderToolPairBlock(call, result, width, previewTheme));
  const composer = renderBoxedComposer(createComposer('总结这次改动'), width, 3, resolveComposerTheme(undefined, footerTheme));
  const status = renderFullscreenStatusLine(
    {model: {kind: 'default', label: 'gpt-5.4'}, mode: 'idle', projectName: 'echo_tui'},
    width,
    footerTheme,
    statusLineSegments,
    {fits: true, mouseInteractionEnabled: false, pickerOpen: false}
  ).line;
  const footer = [...composer.lines, ...(status === '' ? [] : [status])];

  return composePreviewLines({assistant, footer, tool, user}, Math.max(1, height)).map((line) => fitColumn(line, width));
}

/** 主题名与描述共用一行，把预览高度留给示例会话。 */
function renderThemeSummary(selected: CommandThemeInfo | undefined, width: number, theme: FooterTheme): string {
  if (!selected) return '';
  const label = clampPlainText(selected.label, width);
  const descriptionWidth = width - displayWidth(label) - 2;
  const description = descriptionWidth > 0 ? clampPlainText(selected.description ?? '', descriptionWidth) : '';
  return tokenText(theme, 'white', ansi.bold(label)) + (description ? '  ' + tokenText(theme, 'muted', description) : '');
}

function trimPreviewBlock(block: string): string[] {
  const lines = splitRenderedBlock(block);
  while (lines[0] === '') lines.shift();
  while (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** 预览高度不足时依次舍弃用户块、工具对，最后保留 markdown 与输入区；输入区与状态栏不被拆开。 */
function composePreviewLines(sections: {assistant: string[]; footer: string[]; tool: string[]; user: string[]}, height: number): string[] {
  const join = (sections: string[][]): string[] => sections.reduce<string[]>((all, section) => {
    if (section.length === 0) return all;
    if (all.length > 0) all.push('');
    all.push(...section);
    return all;
  }, []);
  const {assistant, footer, tool, user} = sections;
  for (const candidate of [[user, assistant, tool, footer], [assistant, tool, footer], [assistant, footer], [footer]]) {
    const lines = join(candidate);
    if (lines.length <= height) return lines;
  }

  return footer.slice(-height);
}

// ---------------------------------------------------------------- 子页面

function renderSystemPromptBody(state: SystemPromptConfigState, options: {bodyHeight: number; columns: number; theme: FooterTheme; view: PageSurfaceRenderOptions['view']}): PageBody {
  const {bodyHeight, columns, theme} = options;
  const {margin, contentWidth} = calculatePageColumns(columns);
  const indent = ' '.repeat(margin);
  const lines: string[] = [];

  if (state.mode === 'read') {
    const projection = projectSystemPromptReadPage({
      safeColumns: columns,
      bodyHeight,
      content: state.baseContent,
      offset: Math.max(0, Number(options.view?.scroll) || 0)
    });
    const end = Math.min(projection.rows.length, projection.start + projection.viewport);
    lines.push(indent + tokenText(theme, 'white', ansi.bold(`只读 · ${describeSystemPromptSourceKind(state.sourceKind)}`)));
    lines.push('');
    for (let index = projection.start; index < end; index += 1) {
      const row = projection.rows[index];
      const number = row.lineNumber === null ? ' '.repeat(projection.gutter) : String(row.lineNumber).padStart(projection.gutter, ' ');
      lines.push(indent + `${ansi.dim(number)} │ ${tokenText(theme, 'text', row.text)}`);
    }
    return {lines, status: state.error || state.feedback || '阅读态不写盘', tone: state.error ? 'danger' : 'muted', hint: pageKeyHint(theme, '↑↓', '滚动') + '  ' + pageKeyHint(theme, 'PgUp/PgDn', '翻页') + '  ' + pageKeyHint(theme, 'Esc', '返回')};
  }

  if (state.mode === 'edit') {
    const draft = state.draft;
    const composer = draft ? renderComposer(draft, contentWidth, '', {}) : {lines: [''], cursorRow: 0, cursorColumn: 0};
    // 与 inline 编辑态一致：只显示包含光标的窗口，避免长草稿时光标越帧、当前行不可见。
    const viewport = Math.max(1, bodyHeight - 1);
    const cursorRow = Math.min(Math.max(0, composer.cursorRow), Math.max(0, composer.lines.length - 1));
    const start = Math.min(Math.max(0, cursorRow - viewport + 1), Math.max(0, composer.lines.length - viewport));
    const end = Math.min(composer.lines.length, start + viewport);
    lines.push(indent + tokenText(theme, 'white', ansi.bold(`编辑 ${state.target === 'project' ? '项目' : '全局'} SYSTEM.md`)));
    composer.lines.slice(start, end).forEach((text) => lines.push(indent + tokenText(theme, 'text', text)));
    return {lines, cursor: {column: margin + composer.cursorColumn, row: 1 + cursorRow - start}, status: state.error || 'Enter 确认 · Esc 取消', tone: state.error ? 'danger' : 'muted', hint: pageKeyHint(theme, 'Ctrl+J', '换行') + '  ' + pageKeyHint(theme, 'Enter', '确认') + '  ' + pageKeyHint(theme, 'Esc', '取消')};
  }

  if (state.mode === 'confirmSave' || state.mode === 'confirmReset') {
    const save = state.mode === 'confirmSave';
    lines.push(indent + tokenText(theme, 'white', ansi.bold(save ? '确认保存' : '确认删除')));
    lines.push(indent + tokenText(theme, 'text', clampPlainText(`${state.target === 'project' ? '项目' : '全局'} SYSTEM.md`, contentWidth)));
    lines.push('');
    lines.push(indent + renderTwoColumnRow('返回', '', state.confirmIndex === 1, true, contentWidth, theme));
    lines.push(indent + renderTwoColumnRow(save ? '确认保存' : '确认删除', '', state.confirmIndex === 0, true, contentWidth, theme, save ? true : 'danger'));
    return {lines, status: state.error || '', tone: 'danger', hint: pageKeyHint(theme, '↑↓', '选择') + '  ' + pageKeyHint(theme, 'Enter', '确认') + '  ' + pageKeyHint(theme, 'Esc', '返回')};
  }

  lines.push(indent + tokenText(theme, 'accentStrong', ansi.bold(`当前生效 · ${describeSystemPromptSourceKind(state.sourceKind)}`)));
  lines.push('');
  const window = createSelectedWindowRows(state.menuRows, state.selectedIndex, Math.max(1, bodyHeight - 3));
  for (const row of window) {
    if (row.kind === 'more') {
      lines.push(indent + ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, contentWidth)));
      continue;
    }
    const label = systemPromptMenuLabel(row.item.id);
    lines.push(indent + renderTwoColumnRow(label, row.item.available ? '' : '不存在', row.index === state.selectedIndex, true, contentWidth, theme));
  }
  return {lines, status: state.error || state.feedback || '只读摘要来自磁盘快照', tone: state.error ? 'danger' : 'muted', hint: pageKeyHint(theme, '↑↓', '选择') + '  ' + pageKeyHint(theme, 'Enter', '确认') + '  ' + pageKeyHint(theme, 'Esc', '返回')};
}

function systemPromptMenuLabel(id: SystemPromptConfigState['menuRows'][number]['id']): string {
  if (id === 'view') return '查看当前生效的提示词';
  if (id === 'editProject') return '编辑项目 SYSTEM.md';
  if (id === 'editGlobal') return '编辑全局 SYSTEM.md';
  if (id === 'deleteProject') return '删除项目 SYSTEM.md';
  if (id === 'deleteGlobal') return '删除全局 SYSTEM.md';
  return '返回常规设置';
}

function renderDiscardBody(dirtyTabs: string[], selectedIndex: number, options: {bodyHeight: number; columns: number; theme: FooterTheme}): PageBody {
  const {bodyHeight, columns, theme} = options;
  const width = Math.min(48, columns);
  const lines = [
    tokenText(theme, 'white', ansi.bold('放弃未保存的更改？')),
    tokenText(theme, 'muted', clampPlainText(`未保存：${dirtyTabs.join('、')}`, width)),
    '',
    renderTwoColumnRow('继续编辑', '', selectedIndex === 0, true, width, theme),
    renderTwoColumnRow('放弃并关闭', '', selectedIndex === 1, true, width, theme, 'danger')
  ];
  // 确认页置顶，避免内容随终端高度上下漂移；高度不足时优先保留标题与两个选项。
  return {lines: lines.slice(0, bodyHeight), status: '', hint: pageKeyHint(theme, '↑↓', '选择') + '  ' + pageKeyHint(theme, 'Enter', '确认') + '  ' + pageKeyHint(theme, 'Esc', '返回')};
}
