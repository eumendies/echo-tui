/** 状态栏的公共内容与默认配色，不负责拼行、命中区域或后端专用交互。 */
import * as ansi from '../../terminal/ansi';
import {ECHO_SPINNER_ACTIVE_FRAME_COUNT, getEchoSpinnerFrame, getEchoSpinnerFrameIndex, renderEchoSpinnerFrame} from '../echo-spinner';
import {tokenText, type FooterTheme} from '../colors';
import {clampPlainText} from './text';

import type {StatusLineSegments} from '../../config/app-settings-config';
import type {PendingState, StatusLineState, WorkingState} from '../../types/render';

const STATUS_SESSION_TITLE_BUDGET = 40; // 会话标题的字符预算；超出部分由 clampPlainText 省略。

/** status line 语义段身份；宽度不足时按该身份决定丢弃顺序。 */
export type StatusSegmentKey = 'model' | 'effort' | 'title' | 'approval' | 'dir' | 'rate' | 'error' | 'ctx' | 'mode' | 'hint';

export type StatusSegment = {
  key: StatusSegmentKey; // 段的语义身份，供降级时按优先级丢弃。
  plain: string; // 未加样式的可见文本，用于宽度计算与纯文本降级。
  rendered: string; // 已应用主题样式的可见文本。
};

/**
 * 投影 status line 左侧 segment：模型、推理强度、会话标题、全部工具授权和目录。
 * 模型调节态跳过标题段并强制保留 model/effort，避免开关把焦点反馈一起隐藏。
 */
export function createLeftStatusSegments(statusLine: StatusLineState, theme: FooterTheme, visible: StatusLineSegments): StatusSegment[] {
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
export function createRightStatusSegments(statusLine: StatusLineState, theme: FooterTheme, visible: StatusLineSegments): StatusSegment[] {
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

function formatTokenCount(value: number): string {
  const tokens = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

  if (tokens < 1000) {
    return String(tokens);
  }

  const compact = tokens / 1000;
  return `${Number.isInteger(compact) ? Math.round(compact) : compact.toFixed(1)}k`;
}

/**
 * 把响应中状态附加到 status line 的 mode 段，替代独立 thinking/working 行。
 */
export function attachStatusLineActivity(statusLine: StatusLineState | undefined, pending: PendingState | null, working: WorkingState | null): StatusLineState | undefined {
  if (!statusLine) {
    return undefined;
  }

  // 主 turn 的计时器优先：子 agent 的 elapsedMs 从它自己的 run 开始计，用它会让本轮累积时间看起来被重置。
  // 只有在没有主 turn 计时器时才回退到子 agent 的 elapsed。
  if (working) {
    return {...statusLine, activity: {kind: 'working', elapsedMs: working.elapsedMs}};
  }

  if (pending?.kind === 'subagent' || pending?.kind === 'subagents') {
    const elapsedMs = pending.kind === 'subagent'
      ? pending.elapsedMs
      : Math.max(0, ...pending.runs.map((run) => run.elapsedMs));
    return {...statusLine, activity: {kind: 'working', elapsedMs}};
  }

  if (pending?.kind === 'thinking') {
    return {...statusLine, activity: {kind: 'thinking', elapsedMs: pending.elapsedMs}};
  }

  return statusLine;
}
