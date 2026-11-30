const ESC = '\x1b[';
const OSC = '\x1b]';
const ST = '\x1b\\';

// 解析 styled line 时同时识别 CSI（SGR/光标）与 OSC；OSC 8 的 URI 中不允许出现 ESC/BEL。
const ANSI_TOKEN_PATTERN = /(\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))/;
const CSI_SEQUENCE_PATTERN = /\x1b\[[0-9;?]*[A-Za-z]/g;
const OSC_SEQUENCE_PATTERN = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

// 这里集中放 ANSI 控制序列，避免业务代码里散落裸 escape code。
/**
 * 生成光标上移控制序列。
 *
 */
export function cursorUp(count = 1): string {
  return count > 0 ? `${ESC}${count}A` : '';
}

/**
 * 生成光标下移控制序列。
 *
 */
export function cursorDown(count = 1): string {
  return count > 0 ? `${ESC}${count}B` : '';
}

/**
 * 生成光标右移控制序列。
 *
 */
export function cursorForward(count = 1): string {
  return count > 0 ? `${ESC}${count}C` : '';
}

/**
 * 返回回车符，把光标移到当前行开头。
 *
 */
export function carriageReturn(): string {
  return '\r';
}

/**
 * 把光标移动到屏幕左上角。
 *
 */
export function cursorHome(): string {
  return `${ESC}H`;
}

/**
 * 把光标移动到指定位置；行列均为 1-based，超出屏幕时由终端钳制。
 *
 */
export function cursorTo(row: number, column: number): string {
  const normalizedRow = Number.isFinite(row) ? Math.max(1, Math.floor(row)) : 1;
  const normalizedColumn = Number.isFinite(column) ? Math.max(1, Math.floor(column)) : 1;
  return `${ESC}${normalizedRow};${normalizedColumn}H`;
}

/**
 * 关闭终端自动换行（DECAWM）。
 * 全屏整帧绘制依赖「一行=一个物理行」；关闭后即使某行实际宽度超出屏幕，
 * 超出的部分也只被裁掉，而不会折行把后续行整体下推。
 */
export function disableAutoWrap(): string {
  return `${ESC}?7l`;
}

/**
 * 恢复终端自动换行；必须在交还终端前调用，避免影响用户 shell。
 */
export function enableAutoWrap(): string {
  return `${ESC}?7h`;
}

/**
 * 清理当前整行内容，不影响其他行或 scrollback。
 *
 */
export function clearLine(): string {
  // 2K 只清理当前行，不会清空整个屏幕或 scrollback。
  return `${ESC}2K`;
}

/**
 * 清除光标到行尾(EL 0),供 footer 增量重绘在原位覆写后清理行尾残余。
 *
 */
export function clearEndOfLine(): string {
  return `${ESC}K`;
}

/**
 * 清理当前可见屏幕内容。
 *
 */
export function clearVisibleScreen(): string {
  return `${ESC}2J`;
}

/**
 * 清理终端 scrollback 历史；兼容性依赖具体终端实现。
 *
 */
export function clearScrollback(): string {
  return `${ESC}3J`;
}

/**
 * 重置滚动区域到整屏，避免 destructive repaint 受先前滚动边界影响。
 *
 */
export function resetScrollRegion(): string {
  return `${ESC}r`;
}

/**
 * 启用 bracketed paste，让粘贴内容带边界序列，避免多行粘贴中的换行被误判为 Enter。
 *
 */
export function enableBracketedPaste(): string {
  return `${ESC}?2004h`;
}

/**
 * 进入 alternate screen（1049：切换屏幕并保存/恢复光标），供 fullscreen 渲染模式使用。
 *
 */
export function enterAlternateScreen(): string {
  return `${ESC}?1049h`;
}

/**
 * 退出 alternate screen，把宿主终端恢复到进入前的屏幕内容。
 *
 */
export function leaveAlternateScreen(): string {
  return `${ESC}?1049l`;
}

/**
 * 关闭 bracketed paste，避免应用退出后影响用户 shell。
 *
 */
export function disableBracketedPaste(): string {
  return `${ESC}?2004l`;
}

/**
 * 启用 xterm SGR 鼠标报告；1003 仅在交互列表显示时使用，避免普通输入收到高频移动事件。
 */
export function enableMouseTracking(): string {
  return `${ESC}?1003h${ESC}?1006h`;
}

/**
 * 启用基础鼠标报告（1000：按键与滚轮，无移动追踪）与 SGR 坐标格式。
 * 全屏模式用它接收滚轮，同时避免普通输入态被 hover 事件淹没。
 */
export function enableWheelTracking(): string {
  return `${ESC}?1000h${ESC}?1006h`;
}

/**
 * 恢复终端默认鼠标报告状态；与启用顺序无关，可在异常清理路径中重复调用。
 */
export function disableMouseTracking(): string {
  return `${ESC}?1006l${ESC}?1003l${ESC}?1000l`;
}

/**
 * 请求终端报告当前光标位置；回复由输入解析器作为 CPR 事件消费，不会显示在屏幕上。
 */
export function requestCursorPosition(): string {
  return `${ESC}6n`;
}

/**
 * 隐藏终端光标。
 *
 */
export function hideCursor(): string {
  return `${ESC}?25l`;
}

/**
 * 显示终端光标。
 *
 */
export function showCursor(): string {
  return `${ESC}?25h`;
}

/**
 * 给文本加粗显示。
 *
 */
export function bold(text: string): string {
  return `${ESC}1m${text}${ESC}22m`;
}

/**
 * 给文本应用 dim 样式。
 *
 */
export function dim(text: string): string {
  return `${ESC}2m${text}${ESC}22m`;
}

/**
 * 给文本应用反色样式。
 *
 */
export function inverse(text: string): string {
  return `${ESC}7m${text}${ESC}27m`;
}

/**
 * 给文本应用删除线；不支持该样式的终端会保留原始文本内容。
 */
export function strikethrough(text: string): string {
  return `${ESC}9m${text}${ESC}29m`;
}

/**
 * 用指定前景色代码包裹文本。
 *
 */
export function foreground(code: number | string, text: string): string {
  return `${ESC}${code}m${text}${ESC}39m`;
}

/**
 * 使用 24-bit RGB 前景色包裹文本，用于需要细腻色阶的局部控件。
 */
export function rgb(r: number, g: number, b: number, text: string): string {
  return `${ESC}38;2;${r};${g};${b}m${text}${ESC}39m`;
}

/**
 * 用 256 色背景包裹文本，用于比标准 ANSI 背景更柔和的局部高亮。
 */
export function background256(code: number, text: string): string {
  return `${ESC}48;5;${code}m${text}${ESC}49m`;
}

/**
 * 用 24-bit RGB 背景色包裹文本，用于需要贴近设计稿色值的局部高亮。
 */
export function backgroundRgb(r: number, g: number, b: number, text: string): string {
  return `${ESC}48;2;${r};${g};${b}m${text}${ESC}49m`;
}

/**
 * 用 256 色背景和显式前景色包裹文本，避免终端主题把高亮内容调成暗字。
 */
export function background256WithForeground(backgroundCode: number, foregroundCode: number, text: string): string {
  return `${ESC}${foregroundCode}m${background256(backgroundCode, text)}${ESC}39m`;
}

export function cyan(text: string): string {
  return foreground(36, text);
}

export function white(text: string): string {
  return foreground(37, text);
}

/**
 * 给文本加红色背景，用于删除内容高亮。
 *
 */
export function bgRed(text: string): string {
  return background256WithForeground(52, 97, text);
}

/**
 * 给文本加绿色背景，用于新增内容高亮。
 *
 */
export function bgGreen(text: string): string {
  return background256WithForeground(22, 97, text);
}

/**
 * 重置终端样式到默认状态。
 *
 */
export function reset(): string {
  return `${ESC}0m`;
}

/**
 * 生成终端原生 OSC 8 hyperlink。目标必须已由 Markdown 层校验，避免把
 * 外部输入直接拼进控制序列。
 */
export function hyperlink(uri: string, text: string): string {
  return `${OSC}8;;${uri}${ST}${text}${closeHyperlink()}`;
}

/**
 * 关闭当前 OSC 8 hyperlink；截断或提前结束链接文本时必须显式调用。
 */
export function closeHyperlink(): string {
  return `${OSC}8;;${ST}`;
}

/**
 * 按 CSI/OSC 控制序列切分 styled line，保留控制 token 供调用方原样透传。
 */
export function splitAnsiTokens(text: string): string[] {
  return text.split(ANSI_TOKEN_PATTERN);
}

/**
 * 判断切分结果是否为 CSI/OSC 控制序列 token，而不是可见文本。
 */
export function isAnsiToken(token: string): boolean {
  return token.startsWith(ESC) || token.startsWith(OSC);
}

/**
 * 判断 OSC 8 open token 是否携带非空目标；close token 与普通 OSC 返回 false。
 */
export function isHyperlinkOpenToken(token: string): boolean {
  const match = /^\x1b]8;[^;]*;([^\x07\x1b]*)(?:\x07|\x1b\\)$/.exec(token);
  return Boolean(match && match[1] !== '');
}

/**
 * 判断 token 是否为 OSC 8 close；用于在 styled line 中跟踪 hyperlink 状态。
 */
export function isHyperlinkCloseToken(token: string): boolean {
  return /^\x1b]8;[^;]*;(?:\x07|\x1b\\)$/.test(token);
}

/**
 * 移除 CSI 与 OSC 控制序列，只保留终端可见文本。
 */
export function stripAnsiSequences(text: string): string {
  return text.replace(CSI_SEQUENCE_PATTERN, '').replace(OSC_SEQUENCE_PATTERN, '');
}
