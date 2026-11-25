import * as ansi from '../../terminal/ansi';
import {sanitizeTerminalText} from '../../terminal/control-chars';
import { ECHO_SPINNER_ACTIVE_FRAME_COUNT, getEchoSpinnerFrame, getEchoSpinnerFrameIndex, renderEchoSpinnerFrame } from '../echo-spinner';
import { displayWidth, renderComposer, safeRenderWidth } from '../layout';
import { activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme, type TuiTheme } from '../colors';
import { DEFAULT_RENDER_PREFERENCES } from '../../config/app-settings-config';
import { clampPlainText, formatSelectOptionText, padVisibleText } from './text';
import { clampIndex, normalizeLineLimit } from './window';
import type { ComposerState } from '../../types/composer';
import type { FooterClickCandidate, FooterLayout, RenderPreferences, RenderState, SlashSuggestionState, StatusLineState } from '../../types/render';
import type { StatusLineSegments } from '../../config/app-settings-config';

const COMPOSER_PLACEHOLDER = '/ 命令 · @ 路径 · TAB mode · Ctrl+T 模型 · Shift+Tab 授权 · Ctrl+J 换行';
const PLAN_COMPOSER_PLACEHOLDER = '计划问题 · @ 路径 · TAB 切换 mode · Ctrl+T 模型 · Ctrl+J 换行';
const SHELL_CONTEXT_COMPOSER_PLACEHOLDER = 'bash 命令 · TAB 切换 mode · 结果进上下文 · Enter 执行';
const SHELL_LOCAL_COMPOSER_PLACEHOLDER = 'bash 命令 · TAB 切换 mode · 仅本地显示 · Enter 执行';
const MODEL_TUNING_PLACEHOLDER = 'Tab 切换字段 · ←/→ 调整 · Enter 应用 · Esc 取消';
const BTW_COMPOSER_PLACEHOLDER = '临时只读旁路问题 · Ctrl+J 换行 · Esc 返回主会话';
const COMPOSER_MAX_VISIBLE_LINES = 8;
const STATUS_SEPARATOR = '│';
const STATUS_SESSION_TITLE_BUDGET = 40; // 状态栏标题的字符预算；超出部分由 clampPlainText 省略。
const COMPOSER_BOX_SIDE_BORDER = '│';
const COMPOSER_BOX_SIDE_PADDING = ' ';
const COMPOSER_BOX_CONTENT_OFFSET = displayWidth(`${COMPOSER_BOX_SIDE_BORDER}${COMPOSER_BOX_SIDE_PADDING}`);

type ComposerTheme = {
  border: (text: string) => string;
  placeholder: string;
  prefix: string;
};

/** status line 语义段身份；宽度不足时按该身份决定丢弃顺序。 */
type StatusSegmentKey = 'model' | 'effort' | 'title' | 'approval' | 'dir' | 'rate' | 'error' | 'ctx' | 'mode' | 'hint';

type StatusSegment = {
  key: StatusSegmentKey; // 段的语义身份，供降级时按优先级丢弃。
  plain: string; // 未加样式的可见文本，用于宽度计算与纯文本降级。
  rendered: string; // 已应用主题样式的可见文本。
};

/** 已拼接的左右栏文本；不再参与按段丢弃，因此不携带语义身份。 */
type JoinedStatusText = {
  plain: string; // 未加样式的可见文本。
  rendered: string; // 已应用主题样式的可见文本。
};

// 宽度不足时依次放弃的展示段：模型、推理强度、运行状态与中断提示永不丢弃。
const STATUS_SEGMENT_DROP_ORDER: readonly StatusSegmentKey[] = ['rate', 'title', 'approval', 'dir', 'ctx'];

type SlashSuggestionRow =
  | {kind: 'item'; index: number; item: SlashSuggestionState['options'][number]}
  | {count: number; direction: 'up' | 'down'; kind: 'more'};

/**
 * 渲染普通输入态 surface：composer、可选 slash suggestion 和固定 status line。
 */
export function renderComposerSurface(
  composer: ComposerState,
  statusLine: StatusLineState | undefined,
  width: number,
  slashSuggestions: SlashSuggestionState | null,
  maxLines = Number.POSITIVE_INFINITY,
  tuiTheme?: TuiTheme,
  renderPreferences: RenderPreferences = DEFAULT_RENDER_PREFERENCES,
  conversationReference: RenderState['conversationReference'] = null,
  pendingMessage: RenderState['pendingMessage'] = null
): FooterLayout {
  const theme = resolveFooterTheme(tuiTheme);
  const normalizedMaxLines = normalizeLineLimit(maxLines);
  const statusLineText = renderStatusLineText(statusLine, width, theme, renderPreferences.statusLineSegments);
  const attachmentBudget = Math.max(0, normalizedMaxLines - 2);
  const pendingMessageLines = renderPendingMessageLines(pendingMessage, width, theme, Math.min(2, attachmentBudget));
  const referenceBudget = Math.max(0, attachmentBudget - pendingMessageLines.length);
  const referenceLines = renderConversationReferenceLines(conversationReference, width, theme).slice(0, referenceBudget);
  const contentBudget = Math.max(1, normalizedMaxLines - 1 - referenceLines.length - pendingMessageLines.length);
  const suggestionItemBudget = slashSuggestions ? Math.min(slashSuggestions.options.length, renderPreferences.slashSuggestionMaxVisible, Math.max(0, contentBudget - 3)) : 0;
  const suggestionSurface = slashSuggestions && suggestionItemBudget > 0
    ? renderSlashSuggestionLines(slashSuggestions, width, suggestionItemBudget, Math.max(0, contentBudget - 3), theme)
    : {lines: [], clickCandidates: []};
  const suggestionLines = suggestionSurface.lines;
  const composerBudget = Math.min(COMPOSER_MAX_VISIBLE_LINES, Math.max(1, contentBudget - suggestionLines.length));
  const composerTheme = resolveComposerTheme(statusLine, theme);
  const composerLayout = renderBoxedComposer(
    composer,
    width,
    composerBudget,
    statusLine?.model.kind === 'tuning' ? {...composerTheme, placeholder: MODEL_TUNING_PLACEHOLDER} : composerTheme
  );

  return {
    lines: [...referenceLines, ...pendingMessageLines, ...composerLayout.lines, ...suggestionLines, statusLineText],
    cursorRow: referenceLines.length + pendingMessageLines.length + composerLayout.cursorRow,
    cursorColumn: composerLayout.cursorColumn,
    showCursor: statusLine?.model.kind !== 'tuning',
    ...(suggestionSurface.clickCandidates.length > 0 ? {
      clickCandidates: suggestionSurface.clickCandidates.map((region) => ({
        ...region,
        rowStart: region.rowStart + referenceLines.length + pendingMessageLines.length + composerLayout.lines.length,
        rowEnd: region.rowEnd + referenceLines.length + pendingMessageLines.length + composerLayout.lines.length,
        target: {...region.target}
      }))
    } : {})
  };
}

/**
 * 渲染只读会话窗口的 footer 输入区：run 索引块直接贴状态行，不提供 composer 输入框，也不显示光标。
 */
export function renderSubagentViewSurface(
  statusLine: StatusLineState | undefined,
  width: number,
  viewIndexLines: string[],
  tuiTheme?: TuiTheme,
  renderPreferences: RenderPreferences = DEFAULT_RENDER_PREFERENCES
): FooterLayout {
  const theme = resolveFooterTheme(tuiTheme);
  const statusLineText = renderStatusLineText(statusLine, width, theme, renderPreferences.statusLineSegments);
  return {
    lines: [...viewIndexLines, statusLineText],
    cursorRow: viewIndexLines.length,
    cursorColumn: 0,
    showCursor: false
  };
}

/**
 * 渲染固定高度的排队或引导卡片；引导仅保留准备提示，净化文本并预留 Esc 列宽，紧张空间退化为单行。
 */
function renderPendingMessageLines(message: RenderState['pendingMessage'], width: number, theme: FooterTheme, maxLines: number): string[] {
  if (!message || maxLines <= 0) {
    return [];
  }

  const safeWidth = safeRenderWidth(width);
  const preview = sanitizeTerminalText(message.preview).replace(/\s+/gu, ' ').trim();
  const errorText = sanitizeTerminalText(message.error || '素材读取失败').replace(/\s+/gu, ' ').trim();
  const label = message.status ? '引导' : '待发送';
  const statusText = message.status === 'preparing' ? '准备引导消息'
    : message.status === 'failed' ? `引导准备失败：${errorText}`
    : message.status === 'ready' ? ''
    : '当前回答结束后发送';
  const removalHint = ' · Esc 移除';
  const previewText = maxLines === 1 ? `↳ ${message.status && statusText ? statusText : label} · ${preview}` : `  ${preview}`;
  // clampPlainText 自行预留终端末列；只扣提示的实际宽度，单行与双行共用同一规则。
  const previewLine = displayWidth(removalHint) < safeWidth
    ? `${clampPlainText(previewText, width - displayWidth(removalHint))}${removalHint}`
    : clampPlainText('Esc 移除', width);
  if (maxLines === 1) {
    return [tokenText(theme, 'accentStrong', ansi.bold(previewLine))];
  }

  return [
    tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(`↳ ${label}消息${statusText ? ` · ${statusText}` : ''}`, width))),
    tokenText(theme, 'muted', previewLine)
  ];
}

/**
 * 在 composer 上方渲染轻量引用卡片，只展示标题和投影模式，不泄露内部 session metadata。
 */
function renderConversationReferenceLines(reference: RenderState['conversationReference'], width: number, theme: FooterTheme): string[] {
  if (!reference) {
    return [];
  }

  const safeWidth = safeRenderWidth(width);
  const mode = reference.projectionMode === 'summary' ? '总结' : '全文';
  const hint = reference.preparing ? 'Esc 取消总结' : 'Esc 移除';
  const title = clampPlainText(`${reference.title} · ${hint}`, Math.max(1, safeWidth - 2));

  return [
    tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(`↳ 引用对话 · ${mode}`, safeWidth))),
    tokenText(theme, 'muted', clampPlainText(`  ${title}`, safeWidth))
  ];
}

/**
 * 把 composer 编辑模型投影为 cyan 边框输入框；placeholder 只存在于渲染层。
 */
function renderBoxedComposer(composer: ComposerState, width: number, maxLines = Number.POSITIVE_INFINITY, theme = resolveComposerTheme(undefined, resolveFooterTheme(undefined))): FooterLayout {
  const boxWidth = Math.max(4, safeRenderWidth(width));
  const contentWidth = Math.max(1, boxWidth - 4);
  const composerLayout = renderComposer(composer, contentWidth + 1, `${theme.prefix} `, {highlightFileMentions: true, startColumn: COMPOSER_BOX_CONTENT_OFFSET});
  const visibleLines = composer.chars.length === 0
    ? [renderEmptyComposerLine(theme, contentWidth)]
    : composerLayout.lines;
  const lines = [
    renderComposerBoxTop(boxWidth, theme.border),
    ...visibleLines.map((line) => renderComposerBoxLine(line, contentWidth, theme.border)),
    renderComposerBoxBottom(boxWidth, theme.border)
  ];
  const fullLayout = {
    lines,
    cursorRow: composerLayout.cursorRow + 1,
    cursorColumn: composerLayout.cursorColumn + 2,
    showCursor: true
  };

  if (lines.length <= maxLines) {
    return fullLayout;
  }

  return cropBoxedComposerToCursor(fullLayout, composerLayout.cursorRow, contentWidth, maxLines, theme.border);
}

/**
 * 空 composer 只在宽度足够时展示 placeholder；空间不足时保留 prompt，避免右框线被挤换行。
 */
function renderEmptyComposerLine(theme: ComposerTheme, contentWidth: number): string {
  const prompt = `${theme.prefix} `;
  const placeholderLine = `${prompt}${ansi.dim(theme.placeholder)}`;

  return displayWidth(placeholderLine) <= contentWidth ? placeholderLine : prompt;
}

/**
 * composer 超高时只显示包含光标的窗口；不增加省略提示，保持输入区像 viewport 一样滚动。
 */
function cropBoxedComposerToCursor(layout: FooterLayout, cursorContentRow: number, contentWidth: number, maxLines: number, styleBorder: (text: string) => string = defaultBorder): FooterLayout {
  const normalizedMaxLines = normalizeLineLimit(maxLines);

  if (normalizedMaxLines === 1) {
    return {
      ...layout,
      lines: [layout.lines[layout.cursorRow] || renderComposerBoxLine('', contentWidth, styleBorder)],
      cursorRow: 0
    };
  }

  if (normalizedMaxLines === 2) {
    return {
      ...layout,
      lines: [layout.lines[layout.cursorRow] || renderComposerBoxLine('', contentWidth, styleBorder), renderComposerBoxBottom(contentWidth + 4, styleBorder)],
      cursorRow: 0
    };
  }

  const contentLines = layout.lines.slice(1, -1);
  const visibleContentCount = Math.max(1, normalizedMaxLines - 2);
  const maxStart = Math.max(0, contentLines.length - visibleContentCount);
  const start = Math.min(Math.max(0, cursorContentRow - visibleContentCount + 1), maxStart);
  const visibleContentLines = contentLines.slice(start, start + visibleContentCount);

  return {
    ...layout,
    lines: [layout.lines[0], ...visibleContentLines, layout.lines[layout.lines.length - 1]],
    cursorRow: 1 + cursorContentRow - start
  };
}

function resolveComposerTheme(statusLine: StatusLineState | undefined, theme: FooterTheme): ComposerTheme {
  if (statusLine?.mode === 'btw') {
    return {border: (text) => tokenText(theme, 'btw', text), placeholder: BTW_COMPOSER_PLACEHOLDER, prefix: 'btw ›'};
  }


  if (statusLine?.mode === 'plan') {
    return {border: (text) => tokenText(theme, 'plan', text), placeholder: PLAN_COMPOSER_PLACEHOLDER, prefix: '?'};
  }

  if (statusLine?.mode === 'shell' || statusLine?.mode === 'shell-local') {
    const placeholder = statusLine.mode === 'shell-local'
      ? SHELL_LOCAL_COMPOSER_PLACEHOLDER
      : SHELL_CONTEXT_COMPOSER_PLACEHOLDER;
    return {border: (text) => tokenText(theme, 'success', text), placeholder, prefix: '$'};
  }

  return {border: (text) => tokenText(theme, 'accent', text), placeholder: COMPOSER_PLACEHOLDER, prefix: '>'};
}

/**
 * 将结构化状态栏压平成单行文本，并在加样式前按安全宽度裁剪。
 * visible 决定哪些可选 segment 参与拼接；裁剪顺序与左右对齐规则不受其影响。
 */
function renderStatusLineText(statusLine: StatusLineState | undefined, width: number, theme: FooterTheme, visible: StatusLineSegments): string {
  if (!statusLine) {
    return '';
  }

  const safeWidth = safeRenderWidth(width);
  const leftSegments = createLeftStatusSegments(statusLine, theme, visible);
  const rightSegments = createRightStatusSegments(statusLine, theme, visible);
  let leftOnlyFallback: string | null = null;

  // 宽度不足时按优先级逐段放弃展示信息，而不是把整行压成单色：
  // 模型、推理强度、运行状态与中断提示承载运行判断，始终保留。
  for (let dropCount = 0; dropCount <= STATUS_SEGMENT_DROP_ORDER.length; dropCount += 1) {
    const dropped = new Set<StatusSegmentKey>(STATUS_SEGMENT_DROP_ORDER.slice(0, dropCount));
    const left = joinStatusSegments(dropStatusSegments(leftSegments, dropped), theme);
    const right = joinStatusSegments(dropStatusSegments(rightSegments, dropped), theme);
    const leftWidth = displayWidth(left.rendered);
    const rightWidth = displayWidth(right.rendered);

    if (leftWidth === 0 && rightWidth > 0) {
      // 左侧全关时右栏独占一行，保持左对齐，避免输出以空格开头的状态行。
      return rightWidth <= safeWidth ? right.rendered : tokenText(theme, 'muted', clampPlainText(right.plain, width));
    }

    if (rightWidth > 0 && leftWidth + rightWidth + 1 <= safeWidth) {
      return `${left.rendered}${' '.repeat(safeWidth - leftWidth - rightWidth)}${right.rendered}`;
    }

    // 右栏一时放不下时先记住左栏，继续尝试丢弃低优先级段以恢复右栏运行状态。
    if (leftOnlyFallback === null && leftWidth > 0 && leftWidth <= safeWidth) {
      leftOnlyFallback = left.rendered;
    }
  }

  if (leftOnlyFallback !== null) {
    return leftOnlyFallback;
  }

  // 极端窄屏：只保留一个必要段并裁剪。已被 ui.statusLine 关闭的段不得因降级重新出现。
  const essential = statusLine.model.kind === 'tuning' || visible.model
    ? statusLine.model.label
    : visible.effort && statusLine.model.effort
      ? `effort ${statusLine.model.effort}`
      : '';

  if (essential !== '') {
    return tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(essential, safeWidth)));
  }

  // 左侧必要段全被关闭：退回右侧裁剪，避免输出空行白占 footer 高度。
  const right = joinStatusSegments(rightSegments, theme);
  return tokenText(theme, 'muted', clampPlainText(right.plain, width));
}

/**
 * 投影 status line 左侧 segment：模型、推理强度、会话标题、全部工具授权和目录。
 * 模型调节态跳过标题段并强制保留 model/effort，避免开关把焦点反馈一起隐藏。
 */
function createLeftStatusSegments(statusLine: StatusLineState, theme: FooterTheme, visible: StatusLineSegments): StatusSegment[] {
  const segments = statusLine.model.kind === 'tuning'
    ? createModelTuningStatusSegments(statusLine.model, theme)
    : createDefaultModelStatusSegments(statusLine.model, theme, visible);

  // 标题紧随 model/effort，位于工具与目录之前；模型调节期间让位给专用交互行。
  if (visible.title && statusLine.sessionTitle && statusLine.model.kind !== 'tuning') {
    const title = clampPlainText(statusLine.sessionTitle, STATUS_SESSION_TITLE_BUDGET);
    segments.push({
      key: 'title',
      plain: title,
      rendered: tokenText(theme, 'muted', title)
    });
  }

  if (visible.approval && statusLine.allowAllTools) {
    segments.push({
      key: 'approval',
      plain: 'TOOLS all',
      rendered: tokenText(theme, 'warning', ansi.bold('TOOLS all'))
    });
  }

  if (visible.dir) {
    segments.push({
      key: 'dir',
      plain: `dir ${statusLine.projectName}`,
      rendered: `${ansi.dim('dir')} ${tokenText(theme, 'accent', statusLine.projectName)}`
    });
  }

  // 速率宽度随数值变化，放在左侧末尾才不会推动前面已固定的 segment。
  if (visible.rate && statusLine.outputRatePerSecond !== undefined) {
    const text = `${statusLine.outputRatePerSecond} t/s`;
    segments.push({
      key: 'rate',
      plain: text,
      rendered: tokenText(theme, 'muted', text)
    });
  }

  return segments;
}

/**
 * 投影普通或 skill override 的模型信息，保持既有 model/effort 分段语义。
 * visible 决定是否输出 model/effort 段；调节态不走此分支，由调用方强制保留。
 */
function createDefaultModelStatusSegments(model: Extract<StatusLineState['model'], {kind: 'default'}>, theme: FooterTheme, visible: StatusLineSegments): StatusSegment[] {
  const modelLabel = model.skillOverride
    ? `${model.label} (SKILL override)`
    : model.label;
  const segments: StatusSegment[] = [];

  if (visible.model) {
    segments.push({
      key: 'model',
      plain: modelLabel,
      rendered: tokenText(theme, 'accentStrong', ansi.bold(modelLabel))
    });
  }

  if (visible.effort && model.effort) {
    segments.push({
      key: 'effort',
      plain: `effort ${model.effort}`,
      rendered: `${ansi.dim('effort')} ${tokenText(theme, 'accent', model.effort)}`
    });
  }

  return segments;
}

/**
 * 将暂存 model/effort 投影为 status segments；活动字段用成对尖括号表达键盘焦点。
 * 模型调节态无条件输出这两段：开关在此让位，否则调节过程没有可见反馈。
 */
function createModelTuningStatusSegments(model: Extract<StatusLineState['model'], {kind: 'tuning'}>, theme: FooterTheme): StatusSegment[] {
  const modelFocused = model.activeField === 'model';
  const effortFocused = model.activeField === 'effort';
  const modelText = modelFocused ? `‹${model.label}›` : model.label;
  const effortValue = effortFocused ? `‹${model.effort}›` : model.effort;

  return [
    {
      key: 'model',
      plain: modelText,
      rendered: tokenText(theme, modelFocused ? 'accentStrong' : 'accent', modelFocused ? ansi.bold(modelText) : modelText)
    },
    {
      key: 'effort',
      plain: `effort ${effortValue}`,
      rendered: `${ansi.dim('effort')} ${tokenText(theme, effortFocused ? 'accentStrong' : 'accent', effortFocused ? ansi.bold(effortValue) : effortValue)}`
    }
  ];
}

/**
 * 投影 status line 右侧 segment：调节错误、context usage、mode 与 key hint。
 * 只有 context usage 可配；mode 和 key hint 是运行状态与中断入口，始终保留。
 */
function createRightStatusSegments(statusLine: StatusLineState, theme: FooterTheme, visible: StatusLineSegments): StatusSegment[] {
  const segments: StatusSegment[] = [];

  if (statusLine.model.kind === 'tuning' && statusLine.model.error) {
    segments.push({
      key: 'error',
      plain: `保存失败 ${statusLine.model.error}`,
      rendered: tokenText(theme, 'danger', `保存失败 ${statusLine.model.error}`)
    });
  }

  if (visible.contextUsage && statusLine.contextUsage) {
    const text = `${formatTokenCount(statusLine.contextUsage.usedTokens)}/${formatTokenCount(statusLine.contextUsage.contextWindow)}`;
    segments.push({
      key: 'ctx',
      plain: `ctx ${text}`,
      rendered: `${ansi.dim('ctx')} ${tokenText(theme, 'muted', text)}`
    });
  }

  if (statusLine.mode === 'btw') {
    segments.push(createModeSegment({...statusLine, activity: undefined}, theme));
    if (statusLine.activity) segments.push(createActivitySegment(statusLine.activity, theme));
  } else if ((statusLine.mode === 'shell' || statusLine.mode === 'shell-local') && statusLine.activity) {
    segments.push(createShellModeSegment(statusLine, theme), createActivitySegment(statusLine.activity, theme));
  } else {
    segments.push(createModeSegment(statusLine, theme));
  }

  if (statusLine.keyHint) {
    segments.push({
      key: 'hint',
      plain: statusLine.keyHint,
      rendered: ansi.dim(statusLine.keyHint)
    });
  }

  return segments;
}

/**
 * 生成状态栏 mode 段；响应中优先展示 echo spinner，空闲时保留 ready/PLAN。
 */
function createModeSegment(statusLine: StatusLineState, theme: FooterTheme): StatusSegment {
  if (statusLine.mode === 'mcp' && statusLine.activity) {
    return createMcpInitializationSegment(statusLine.activity, theme);
  }

  if (statusLine.mode === 'subagent_view') {
    // detail 已携带位置/agent/任务/phase/elapsed 全量信息；必须先于 activity 分支，
    // 否则窗口 draft 尾部附加的 working activity 会把 detail 永久抢占成 spinner。
    const text = statusLine.detail || 'subagent view';
    return {key: 'mode', plain: text, rendered: tokenText(theme, 'btw', ansi.bold(text))};
  }

  if (statusLine.activity) {
    return createActivitySegment(statusLine.activity, theme);
  }

  if (statusLine.mode === 'plan') {
    return {
      key: 'mode',
      plain: 'PLAN',
      rendered: tokenText(theme, 'plan', ansi.bold('PLAN'))
    };
  }

  if (statusLine.mode === 'shell' || statusLine.mode === 'shell-local') {
    return createShellModeSegment(statusLine, theme);
  }

  const text = statusLine.mode === 'idle'
    ? 'ready'
    : statusLine.detail
      ? `${statusLine.mode} ${statusLine.detail}`
      : statusLine.mode;
  const token = statusLine.mode === 'idle' ? 'success' : 'warning';

  return {
    key: 'mode',
    plain: `● ${text}`,
    rendered: `${tokenText(theme, token, '●')} ${tokenText(theme, token, text)}`
  };
}

function createMcpInitializationSegment(activity: NonNullable<StatusLineState['activity']>, theme: FooterTheme): StatusSegment {
  const elapsedMs = normalizeElapsedMs(activity.elapsedMs);
  const spinner = getEchoSpinnerFrame(elapsedMs);
  const renderedSpinner = renderEchoSpinnerFrame(elapsedMs, theme);
  const text = `initializing MCP ${formatElapsedTime(elapsedMs)}`;

  return {
    key: 'mode',
    plain: `${spinner} ${text}`,
    rendered: `${renderedSpinner} ${renderActivityText(text, elapsedMs, theme)}`
  };
}

function createActivitySegment(activity: NonNullable<StatusLineState['activity']>, theme: FooterTheme): StatusSegment {
  const elapsedMs = normalizeElapsedMs(activity.elapsedMs);
  const spinner = getEchoSpinnerFrame(elapsedMs);
  const renderedSpinner = renderEchoSpinnerFrame(elapsedMs, theme);
  // working 只保留计时：spinner 已经表达"正在工作"，再加文案只会挤占宽度。
  const text = activity.kind === 'working'
    ? formatElapsedTime(elapsedMs)
    : 'thinking';

  return {
    key: 'mode',
    plain: `${spinner} ${text}`,
    rendered: `${renderedSpinner} ${renderActivityText(text, elapsedMs, theme)}`
  };
}

function createShellModeSegment(statusLine: StatusLineState, theme: FooterTheme): StatusSegment {
  const policy = statusLine.mode === 'shell-local' ? 'local' : 'ctx';
  const text = `SHELL ${policy}`;

  return {
    key: 'mode',
    plain: text,
    rendered: tokenText(theme, 'success', ansi.bold(text))
  };
}

/**
 * 响应中状态文案用灰色底色承托白色扫光，方向从中心向两侧扩散以呼应 echo spinner。
 */
function renderActivityText(text: string, elapsedMs: number, theme: FooterTheme): string {
  const chars = Array.from(text);
  const center = (chars.length - 1) / 2;
  const maxRadius = Math.ceil(center);
  const radius = resolveActivityShimmerRadius(elapsedMs, maxRadius);

  return chars.map((char, index) => renderActivityTextChar(char, index, center, radius, theme)).join('');
}

/**
 * 文案扫光复用 spinner 的完整帧周期；spinner 空帧时文案也静默，避免两套节奏错位。
 */
function resolveActivityShimmerRadius(elapsedMs: number, maxRadius: number): number | null {
  const frameIndex = getEchoSpinnerFrameIndex(elapsedMs);

  if (frameIndex >= ECHO_SPINNER_ACTIVE_FRAME_COUNT) {
    return null;
  }

  return Math.round((frameIndex * maxRadius) / (ECHO_SPINNER_ACTIVE_FRAME_COUNT - 1));
}

/**
 * 按字符闭合 ANSI，避免状态栏裁剪或拼接时扫光样式污染后续 segment。
 */
function renderActivityTextChar(char: string, index: number, center: number, radius: number | null, theme: FooterTheme): string {
  const ring = Math.max(0, Math.ceil(Math.abs(index - center) - 0.5));

  if (radius !== null && ring === radius) {
    return ansi.bold(tokenText(theme, 'white', char));
  }

  if (radius !== null && Math.abs(ring - radius) === 1) {
    return tokenText(theme, 'white', char);
  }

  return tokenText(theme, 'muted', char);
}

/**
 * 归一化响应中耗时，避免 provider 异常值把状态栏帧选择带偏。
 */
function normalizeElapsedMs(elapsedMs: number): number {
  return Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
}

/**
 * 把本轮耗时格式化为紧凑的 mm:ss，用于 status line 的 working 状态段。
 */
function formatElapsedTime(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(normalizeElapsedMs(elapsedMs) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function joinStatusSegments(segments: StatusSegment[], theme: FooterTheme): JoinedStatusText {
  const separator = ` ${STATUS_SEPARATOR} `;
  const renderedSeparator = ` ${tokenText(theme, 'frame', STATUS_SEPARATOR)} `;

  return {
    plain: segments.map((segment) => segment.plain).join(separator),
    rendered: segments.map((segment) => segment.rendered).join(renderedSeparator)
  };
}

/** 按语义身份过滤段；join 结果本身不再参与丢弃，因此 key 只作为占位。 */
function dropStatusSegments(segments: StatusSegment[], dropped: ReadonlySet<StatusSegmentKey>): StatusSegment[] {
  return dropped.size === 0 ? segments : segments.filter((segment) => !dropped.has(segment.key));
}

function formatTokenCount(value: number): string {
  const tokens = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

  if (tokens < 1000) {
    return String(tokens);
  }

  const compact = tokens / 1000;
  return `${Number.isInteger(compact) ? Math.round(compact) : compact.toFixed(1)}k`;
}

function renderComposerBoxTop(width: number, styleBorder = defaultBorder): string {
  return styleBorder(`╭${'─'.repeat(Math.max(0, width - 2))}╮`);
}

function renderComposerBoxBottom(width: number, styleBorder = defaultBorder): string {
  return styleBorder(`╰${'─'.repeat(Math.max(0, width - 2))}╯`);
}

function renderComposerBoxLine(content: string, width: number, styleBorder = defaultBorder): string {
  return `${styleBorder(COMPOSER_BOX_SIDE_BORDER)}${COMPOSER_BOX_SIDE_PADDING}${padVisibleText(content, width)}${COMPOSER_BOX_SIDE_PADDING}${styleBorder(COMPOSER_BOX_SIDE_BORDER)}`;
}

function defaultBorder(text: string): string {
  return tokenText(resolveFooterTheme(undefined), 'accent', text);
}

/**
 * 渲染 composer 编辑态下的 slash 命令提示，不接管 composer 光标。
 */
function renderSlashSuggestionLines(slashSuggestions: SlashSuggestionState, width: number, maxItems: number, maxRows: number, theme: FooterTheme): {lines: string[]; clickCandidates: FooterClickCandidate[]} {
  const rows = createSlashSuggestionRows(slashSuggestions.options, slashSuggestions.selectedIndex, maxItems, maxRows);
  const clickCandidates: FooterClickCandidate[] = [];
  const lines = rows.map((row, rowIndex) => {
    if (row.kind === 'item') {
      clickCandidates.push({
        target: {kind: 'slash_suggestion', index: row.index},
        rowStart: rowIndex,
        rowEnd: rowIndex,
        columnStart: 1,
        columnEnd: Math.max(1, safeRenderWidth(width))
      });
    }

    if (row.kind === 'more') {
      return ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, width));
    }

    const option = row.item;
    const optionText = formatSelectOptionText(option.label, option.description);
    if (row.index !== slashSuggestions.selectedIndex) {
      return `  ${clampPlainText(optionText, Math.max(1, width - 2))}`;
    }

    const rowWidth = Math.max(1, width - 1);
    const text = tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(optionText, Math.max(1, rowWidth - 1))));
    return `${renderFocusBar(theme)}${activeBackground(theme, padVisibleText(` ${text}`, rowWidth))}`;
  });

  return {lines, clickCandidates};
}

/**
 * Slash suggestion 的配置值表示最多显示的候选项数量；more 提示是额外状态行，只在高度不足时回收候选项。
 */
function createSlashSuggestionRows(options: SlashSuggestionState['options'], selectedIndex: number, maxItems: number, maxRows: number): SlashSuggestionRow[] {
  const itemLimit = normalizeLineLimit(maxItems, 0);
  const rowLimit = normalizeLineLimit(maxRows, 0);

  if (itemLimit <= 0 || rowLimit <= 0) {
    return [];
  }

  const selected = clampIndex(selectedIndex, options.length);
  let itemSlots = Math.min(options.length, itemLimit);

  if (itemSlots <= 0) {
    return [];
  }

  let start = calculateSlashSuggestionStart(options.length, selected, itemSlots);
  let end = Math.min(options.length, start + itemSlots);
  let showTopHint = start > 0;
  let showBottomHint = end < options.length;

  while (itemSlots > 1 && itemSlots + (showTopHint ? 1 : 0) + (showBottomHint ? 1 : 0) > rowLimit) {
    itemSlots -= 1;
    start = calculateSlashSuggestionStart(options.length, selected, itemSlots);
    end = Math.min(options.length, start + itemSlots);
    showTopHint = start > 0;
    showBottomHint = end < options.length;
  }

  while (itemSlots + (showTopHint ? 1 : 0) + (showBottomHint ? 1 : 0) > rowLimit) {
    if (showBottomHint) {
      showBottomHint = false;
    } else if (showTopHint) {
      showTopHint = false;
    } else {
      break;
    }
  }

  const rows: SlashSuggestionRow[] = [];

  if (showTopHint) {
    rows.push({kind: 'more', direction: 'up', count: start});
  }

  rows.push(...options.slice(start, end).map((item, offset) => ({kind: 'item' as const, item, index: start + offset})));

  if (showBottomHint) {
    rows.push({kind: 'more', direction: 'down', count: options.length - end});
  }

  return rows;
}

function calculateSlashSuggestionStart(itemCount: number, selectedIndex: number, itemSlots: number): number {
  const half = Math.floor(itemSlots / 2);
  return Math.min(Math.max(0, selectedIndex - half), Math.max(0, itemCount - itemSlots));
}
