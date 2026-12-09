import { INPUT_EVENTS } from './event-types';
import type { ControlInputEvent, ControlInputEventType, InputEvent, MouseInputEvent, MouseWheelInputEvent, SelectTabInputEvent } from '../types/input';

type SequenceMatch = {
  sequence: string; // 命中的原始字节序列。
  event: ControlInputEvent | SelectTabInputEvent; // 表内只有无参控制事件与带目标序号的标签直跳。
};

type KeyParser = {
  parse: (chunk: string | Buffer) => InputEvent[]; // 按输入流边界解析，保留未完整到达的终端序列。
  hasPendingEscape: () => boolean; // 末尾孤立 ESC 尚可能是下一包控制序列的起始。
  flushPendingEscape: () => InputEvent | null; // 判别等待结束后交付单个取消事件，没有待定 ESC 则返回空值。
};

const BRACKETED_PASTE_START = '\x1b[200~';
const BRACKETED_PASTE_END = '\x1b[201~';
const SGR_MOUSE_PREFIX = '\x1b[<';
const MAX_TERMINAL_REPORT_LENGTH = 64;
const MAX_TERMINAL_COORDINATE = 10_000;

// 支持的最小按键集合。不同终端会为 Home/End/方向键发出不同序列。
const KEY_SEQUENCES = new Map<string, ControlInputEventType>([
  ['\x7f', INPUT_EVENTS.BACKSPACE], // Backspace
  ['\b', INPUT_EVENTS.BACKSPACE], // Backspace (Ctrl+H)
  ['\x1b[3~', INPUT_EVENTS.DELETE_FORWARD], // Delete
  ['\x15', INPUT_EVENTS.DELETE_TO_LINE_START], // Ctrl+U
  ['\x0b', INPUT_EVENTS.DELETE_TO_LINE_END], // Ctrl+K
  ['\x17', INPUT_EVENTS.CLOSE_TAB], // Ctrl+W 关闭当前标签；删词改走 ESC 前缀的 Alt+Backspace
  ['\x0f', INPUT_EVENTS.OPEN_SUBAGENT_VIEW], // Ctrl+O
  ['\x14', INPUT_EVENTS.NEW_TAB], // Ctrl+T
  ['\x10', INPUT_EVENTS.PREVIOUS_TAB], // Ctrl+P
  ['\x0e', INPUT_EVENTS.NEXT_TAB], // Ctrl+N
  ['\x1b[A', INPUT_EVENTS.MOVE_UP], // Up Arrow
  ['\x1bOA', INPUT_EVENTS.MOVE_UP], // Up Arrow (application mode)
  ['\x1b[B', INPUT_EVENTS.MOVE_DOWN], // Down Arrow
  ['\x1bOB', INPUT_EVENTS.MOVE_DOWN], // Down Arrow (application mode)
  ['\x1b[5~', INPUT_EVENTS.PAGE_UP], // Page Up
  ['\x1b[6~', INPUT_EVENTS.PAGE_DOWN], // Page Down
  ['\x1b[D', INPUT_EVENTS.MOVE_LEFT], // Left Arrow
  ['\x1bOD', INPUT_EVENTS.MOVE_LEFT], // Left Arrow (application mode)
  ['\x1b[C', INPUT_EVENTS.MOVE_RIGHT], // Right Arrow
  ['\x1bOC', INPUT_EVENTS.MOVE_RIGHT], // Right Arrow (application mode)
  // 带修饰键的方向键与 Delete 只在 xterm 风格 CSI 下可区分；Alt 变体是 macOS 上不受 Mission Control 抢占的可用路径。
  ['\x1b[1;5D', INPUT_EVENTS.MOVE_PREVIOUS_WORD], // Ctrl+Left
  ['\x1b[1;3D', INPUT_EVENTS.MOVE_PREVIOUS_WORD], // Alt+Left
  ['\x1b[1;5C', INPUT_EVENTS.MOVE_NEXT_WORD], // Ctrl+Right
  ['\x1b[1;3C', INPUT_EVENTS.MOVE_NEXT_WORD], // Alt+Right
  ['\x1b[3;5~', INPUT_EVENTS.DELETE_NEXT_WORD], // Ctrl+Delete
  ['\x1b[3;3~', INPUT_EVENTS.DELETE_NEXT_WORD], // Alt+Delete
  // ESC 前缀形式：iTerm2 与 Terminal.app 默认把 Option+方向键映射为 readline 的 ESC b/f，
  // 不注册这些会让 Option 键先触发 Esc 中断、再把字母插进 composer。
  ['\x1bb', INPUT_EVENTS.MOVE_PREVIOUS_WORD], // Option+Left / Alt+B
  ['\x1bf', INPUT_EVENTS.MOVE_NEXT_WORD], // Option+Right / Alt+F
  ['\x1bd', INPUT_EVENTS.DELETE_NEXT_WORD], // Option+D
  ['\x1b\x7f', INPUT_EVENTS.DELETE_PREVIOUS_WORD], // Option+Backspace
  ['\x1b\x08', INPUT_EVENTS.DELETE_PREVIOUS_WORD], // Option+Backspace（部分终端报成 ESC+Ctrl+H）
  ['\x01', INPUT_EVENTS.MOVE_HOME], // Ctrl+A
  ['\x1b[H', INPUT_EVENTS.MOVE_HOME], // Home
  ['\x1b[1~', INPUT_EVENTS.MOVE_HOME], // Home (alternate sequence)
  ['\x1bOH', INPUT_EVENTS.MOVE_HOME], // Home (application mode)
  ['\x05', INPUT_EVENTS.MOVE_END], // Ctrl+E
  ['\x1b[F', INPUT_EVENTS.MOVE_END], // End
  ['\x1b[4~', INPUT_EVENTS.MOVE_END], // End (alternate sequence)
  ['\x1bOF', INPUT_EVENTS.MOVE_END], // End (application mode)
  ['\t', INPUT_EVENTS.TAB], // Tab
  ['\x1b[Z', INPUT_EVENTS.SHIFT_TAB], // Shift+Tab
  ['\r', INPUT_EVENTS.SUBMIT], // Enter
  ['\x1b', INPUT_EVENTS.ESCAPE], // Escape
  ['\x03', INPUT_EVENTS.EXIT], // Ctrl+C
  ['\x04', INPUT_EVENTS.EXIT], // Ctrl+D
  ['\n', INPUT_EVENTS.INSERT_NEWLINE] // Ctrl+J / Line Feed
]);

// 标签直跳：`Alt+1..9` 的 ESC 前缀序列，值即目标标签的 1-based 序号。
// 只注册整串，裸数字仍由 parseCharacter 当作普通文本；未启用 Option-as-Meta 的终端行为不变。
const TAB_SELECT_SEQUENCES = new Map<string, number>([
  ['\x1b1', 1],
  ['\x1b2', 2],
  ['\x1b3', 3],
  ['\x1b4', 4],
  ['\x1b5', 5],
  ['\x1b6', 6],
  ['\x1b7', 7],
  ['\x1b8', 8],
  ['\x1b9', 9]
]);

// 按照长度进行排序，先匹配长序列；两张表合并成一张有序表，带参事件在这里成形，app 层不接触字节。
const ORDERED_KEY_SEQUENCES: readonly SequenceMatch[] = [
  ...Array.from(KEY_SEQUENCES, ([sequence, type]) => ({ sequence, event: { type } })),
  ...Array.from(TAB_SELECT_SEQUENCES, ([sequence, index]) => ({ sequence, event: { type: INPUT_EVENTS.SELECT_TAB, index } }))
].sort((left, right) => right.sequence.length - left.sequence.length);

/**
 * 创建跨 stdin chunk 保持状态的按键解析器；运行时使用它避免 bracketed paste 被拆包后误触发提交。
 */
export function createKeyParser(): KeyParser {
  return new StatefulKeyParser();
}

/**
 * 运行时输入解析器；chunk 只是传输边界，paste 起止序列才是语义边界。
 */
class StatefulKeyParser {
  private normalPending = '';

  private discardingTerminalReport = false;

  private pasteBuffer = '';

  private pastePending = '';

  private pasting = false;

  /** 仅孤立 ESC 需要由调用方定时判别；已有完整前缀继续等待下一包。 */
  hasPendingEscape(): boolean {
    return this.normalPending === '\x1b';
  }

  /** 等待窗口结束时释放真正的 Esc，不能把它与之后独立输入的字符拼接。 */
  flushPendingEscape(): InputEvent | null {
    if (!this.hasPendingEscape()) return null;
    this.normalPending = '';
    return {type: INPUT_EVENTS.ESCAPE};
  }

  /**
   * 解析一个 stdin chunk，并在 bracketed paste 结束前缓存粘贴内容。
   */
  parse(chunk: string | Buffer): InputEvent[] {
    const events: InputEvent[] = [];
    let remaining: string | null = String(chunk);

    while (remaining !== null) {
      remaining = this.pasting
        ? this.consumePasting(remaining, events)
        : this.consumeNormal(remaining, events);
    }

    return events;
  }

  /**
   * 在普通输入模式下扫描 paste start；start 前后的普通按键仍交给无状态 parser 解析。
   */
  private consumeNormal(text: string, events: InputEvent[]): string | null {
    if (this.discardingTerminalReport) {
      const end = findCsiTerminator(text, 0);

      if (end === null) {
        return null;
      }

      this.discardingTerminalReport = false;
      return text.slice(end);
    }

    const incoming = this.normalPending + text;
    this.normalPending = '';
    const pasteStart = incoming.indexOf(BRACKETED_PASTE_START);

    if (pasteStart !== -1) {
      events.push(...parseKeyChunk(incoming.slice(0, pasteStart)));
      this.pasting = true;
      return incoming.slice(pasteStart + BRACKETED_PASTE_START.length);
    }

    const split = splitTrailingControlPrefix(incoming);
    events.push(...parseKeyChunk(split.ready));
    this.normalPending = split.pending;
    this.discardingTerminalReport = split.discard;
    return null;
  }

  /**
   * 在粘贴模式下只寻找 paste end；期间所有换行都作为 payload 缓存，不产生 submit。
   */
  private consumePasting(text: string, events: InputEvent[]): string | null {
    const incoming = this.pastePending + text;
    this.pastePending = '';
    const pasteEnd = incoming.indexOf(BRACKETED_PASTE_END);

    if (pasteEnd !== -1) {
      this.pasteBuffer += incoming.slice(0, pasteEnd);
      events.push({
        type: INPUT_EVENTS.TEXT,
        value: normalizePastedText(this.pasteBuffer),
        source: 'paste'
      });
      this.pasteBuffer = '';
      this.pasting = false;
      return incoming.slice(pasteEnd + BRACKETED_PASTE_END.length);
    }

    const split = splitTrailingPrefix(incoming, BRACKETED_PASTE_END, 1);
    this.pasteBuffer += split.ready;
    this.pastePending = split.pending;
    return null;
  }
}

/**
 * 将 raw stdin chunk 解析为语义输入事件列表。
 *
 */
export function parseKeyChunk(chunk: string | Buffer): InputEvent[] {
  // raw stdin 一个 chunk 里可能混有 escape sequence 和普通字符，所以必须流式扫描。
  const text = String(chunk);
  const events: InputEvent[] = [];
  let index = 0;

  while (index < text.length) {
    const paste = parseBracketedPasteAt(text, index);

    if (paste) {
      events.push({
        type: INPUT_EVENTS.TEXT,
        value: normalizePastedText(paste.payload),
        source: 'paste'
      });
      index = paste.endIndex;
      continue;
    }

    // 已注册序列必须先于终端报告解析：CPR 用前缀探测，会把 "\x1b[1;5D" 一类带修饰键的
    // CSI 按键当成 cursor position report 吞掉。按键表是精确整串匹配，不会误伤未注册序列。
    const matched = findSequenceAt(text, index);

    if (matched) {
      // 表内事件是共享模板：命中时复制一份，避免调用方就地改写污染整张表。
      events.push({ ...matched.event });
      index += matched.sequence.length;
      continue;
    }

    const terminalReport = parseTerminalReportAt(text, index);

    if (terminalReport) {
      events.push(...terminalReport.events);
      index = terminalReport.endIndex;
      continue;
    }

    // Array.from 取一个 Unicode code point，避免中文字符被 UTF-16 下标切碎。
    const char = Array.from(text.slice(index))[0];

    if (!char) {
      break;
    }

    events.push(parseCharacter(char));
    index += char.length;
  }

  return events;
}

/**
 * 解析完整 SGR 鼠标报告和 CPR 回复；超长的完整 SGR/CPR 仍完整吞掉，避免残片进入 composer。
 */
function parseTerminalReportAt(text: string, index: number): {endIndex: number; events: InputEvent[]} | null {
  if (!text.startsWith('\x1b[', index)) {
    return null;
  }

  const remaining = text.slice(index, index + MAX_TERMINAL_REPORT_LENGTH);
  const isMouse = remaining.startsWith(SGR_MOUSE_PREFIX);
  const isCursorPosition = /^\x1b\[\d*;\d*/.test(remaining);
  // SGR 鼠标帧格式为 ESC [ < 按键编码 ; 列 ; 行 M/m：M 表示按下/移动，m 表示释放。
  const mouseMatch = isMouse ? /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(remaining) : null;

  if (mouseMatch) {
    const event = createMouseEvent(mouseMatch);
    return {
      endIndex: index + mouseMatch[0].length,
      events: event ? [event] : []
    };
  }

  // CPR 是本进程发送 ESC[6n 后终端返回的 ESC [ 行 ; 列 R，用于定位 footer 屏幕原点。
  const cursorMatch = /^\x1b\[(\d+);(\d+)R/.exec(remaining);

  if (cursorMatch) {
    const row = Number(cursorMatch[1]);
    const column = Number(cursorMatch[2]);
    return {
      endIndex: index + cursorMatch[0].length,
      events: isTerminalCoordinate(row) && isTerminalCoordinate(column)
        ? [{type: INPUT_EVENTS.CURSOR_POSITION, row, column}]
        : []
    };
  }

  if (!isMouse && !isCursorPosition) {
    return null;
  }

  const csiEnd = findCompleteCsiEnd(text, index);

  if (csiEnd !== null) {
    return {endIndex: csiEnd, events: []};
  }

  return null;
}

/** 区分普通按键、无按键移动与垂直滚轮，避免扩展按键误入普通鼠标路径。 */
function createMouseEvent(match: RegExpExecArray): MouseInputEvent | MouseWheelInputEvent | null {
  const code = Number(match[1]);
  const column = Number(match[2]);
  const row = Number(match[3]);
  const final = match[4];

  if (!Number.isInteger(code) || code < 0 || code > 255 || !isTerminalCoordinate(column) || !isTerminalCoordinate(row)) {
    return null;
  }

  // 扩展按键的低位可能与左键或滚轮相同，不能按普通按键解码。
  if (code & 128) {
    return null;
  }

  if (code & 64) {
    return final === 'M' && (code === 64 || code === 65)
      ? {type: INPUT_EVENTS.MOUSE_WHEEL, direction: code === 64 ? 'up' : 'down', column, row}
      : null;
  }

  const buttonCode = code & 3;
  // 仅编码 35 可在附带 Shift、Alt、Ctrl 时表示无按键移动，释放报告仍按原语义处理。
  const button = final === 'M' && (code & ~28) === 35
    ? 'none'
    : buttonCode === 0 ? 'left' : buttonCode === 1 ? 'middle' : buttonCode === 2 ? 'right' : 'other';
  return {
    type: INPUT_EVENTS.MOUSE,
    phase: final === 'm' ? 'up' : code & 32 ? 'move' : 'down',
    button,
    column,
    row,
    shift: Boolean(code & 4),
    alt: Boolean(code & 8),
    ctrl: Boolean(code & 16)
  };
}

function isTerminalCoordinate(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value <= MAX_TERMINAL_COORDINATE;
}

/** 返回完整 CSI 的尾后一位；仅在已经识别为终端报告前缀时调用。 */
function findCompleteCsiEnd(text: string, index: number): number | null {
  return findCsiTerminator(text, index + 2);
}

/** 在完整或被截断的 CSI 参数流中定位终结字节，返回其尾后一位。 */
function findCsiTerminator(text: string, start: number): number | null {
  for (let cursor = start; cursor < text.length; cursor += 1) {
    const code = text.charCodeAt(cursor);
    if (code >= 0x40 && code <= 0x7e) {
      return cursor + 1;
    }
  }

  return null;
}

/**
 * 在当前位置识别完整 bracketed paste payload；parser 保持无状态，不跨 chunk 缓冲半截粘贴。
 */
function parseBracketedPasteAt(text: string, index: number): {endIndex: number; payload: string} | null {
  if (!text.startsWith(BRACKETED_PASTE_START, index)) {
    return null;
  }

  const payloadStart = index + BRACKETED_PASTE_START.length;
  const payloadEnd = text.indexOf(BRACKETED_PASTE_END, payloadStart);

  if (payloadEnd === -1) {
    return null;
  }

  return {
    endIndex: payloadEnd + BRACKETED_PASTE_END.length,
    payload: text.slice(payloadStart, payloadEnd)
  };
}

/**
 * 将粘贴中的 CRLF/CR 统一为 composer 内部使用的 LF，避免误触发提交。
 */
function normalizePastedText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * 拆分末尾可能属于目标序列前缀的片段，让下一次 chunk 到达后再决定语义。
 */
function splitTrailingPrefix(text: string, target: string, minLength: number): {ready: string; pending: string} {
  const maxLength = Math.min(target.length - 1, text.length);

  for (let length = maxLength; length >= minLength; length -= 1) {
    const suffix = text.slice(-length);

    if (target.startsWith(suffix)) {
      return {
        ready: text.slice(0, -length),
        pending: suffix
      };
    }
  }

  return {ready: text, pending: ''};
}

/**
 * 保留尾部尚未结束的 paste、SGR 鼠标或 CPR 序列，避免拆包残片被无状态 parser 误认为普通文本。
 */
function splitTrailingControlPrefix(text: string): {discard: boolean; ready: string; pending: string} {
  const paste = splitTrailingPrefix(text, BRACKETED_PASTE_START, 1);

  if (paste.pending !== '') {
    return {...paste, discard: false};
  }

  const start = text.lastIndexOf('\x1b');

  if (start === -1) {
    return {discard: false, ready: text, pending: ''};
  }

  const candidate = text.slice(start);
  const isIncompleteMouse = candidate.startsWith(SGR_MOUSE_PREFIX) && /^\x1b\[<[\d;]*$/.test(candidate);
  const isIncompleteCursorPosition = /^\x1b\[\d*;\d*$/.test(candidate);

  if (isIncompleteMouse || isIncompleteCursorPosition) {
    if (candidate.length > MAX_TERMINAL_REPORT_LENGTH) {
      return {discard: true, ready: text.slice(0, start), pending: ''};
    }
    return {discard: false, ready: text.slice(0, start), pending: candidate};
  }

  return {discard: false, ready: text, pending: ''};
}

/**
 * 在指定位置查找是否命中已知控制键序列。
 *
 */
function findSequenceAt(text: string, index: number): SequenceMatch | null {
  // 先匹配长序列，避免 "\x1b[3~" 被短前缀提前吞掉。
  // 只匹配多字节序列：裸 ESC 在表里长度为 1，优先匹配会抢走 "\x1b[12;40R" 一类终端报告的首字节，
  // 让 CPR 与 SGR 鼠标退化成逐字符文本。单字节控制键由 parseCharacter 查同一张表兜底，语义不变。
  for (const match of ORDERED_KEY_SEQUENCES) {
    if (match.sequence.length > 1 && text.startsWith(match.sequence, index)) {
      return match;
    }
  }

  return null;
}

/**
 * 将单个字符解析为 printable text 或 unknown 事件。
 *
 */
function parseCharacter(char: string): InputEvent {
  const sequenceType = KEY_SEQUENCES.get(char);

  if (sequenceType) {
    return { type: sequenceType };
  }

  if (isPrintable(char)) {
    return {
      type: INPUT_EVENTS.TEXT,
      value: char
    };
  }

  return { type: INPUT_EVENTS.UNKNOWN, raw: char };
}

/**
 * 判断字符是否可打印。
 *
 */
function isPrintable(char: string): boolean {
  // raw mode 下控制字符也会进来；这里只把可打印字符交给 composer。
  const codePoint = char.codePointAt(0);
  return typeof codePoint === 'number' && codePoint >= 0x20 && codePoint !== 0x7f;
}
