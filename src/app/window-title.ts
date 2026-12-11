/**
 * 宿主终端窗口标题：把当前活动会话的标题投影为 OSC 2 序列。
 *
 * 标题只表达「这个终端窗口现在在做哪个会话」，因此不拼接标签数量、状态或项目名；
 * 非活动标签的信息由应用内标签栏承载。
 */
import {splitGraphemes} from '../input/graphemes';
import {DEFAULT_SESSION_TITLE} from '../persistence/transcript-store';
import {charWidth, displayWidth} from '../render/layout';

/** 标题显示宽度上限：终端标签栏通常只有十几列，40 列是保守上界，避免终端再做二次截断。 */
const MAX_WINDOW_TITLE_COLUMNS = 40;
/** 会话还没有真标题时的回退值：用应用名，而不是「未命名对话」这类占位文案。 */
const FALLBACK_WINDOW_TITLE = 'echo-tui';
/** 标题合并窗口：快速切换标签时只写最终值，避免终端标题栏闪动。 */
const WINDOW_TITLE_DEBOUNCE_MS = 250;

/**
 * 把会话标题收敛成写进终端的标题。
 *
 * 占位标题（尚无真标题）回退为应用名：直接显示「未命名对话」在多标签下没有区分度。
 */
function resolveWindowTitle(sessionTitle: string): string {
  const trimmed = sessionTitle.trim();

  if (trimmed === '' || trimmed === DEFAULT_SESSION_TITLE) {
    return FALLBACK_WINDOW_TITLE;
  }

  return trimmed;
}

/**
 * 单行化并截断标题。
 *
 * 标题可能来自模型输出，控制字符会提前终止 OSC 序列甚至注入额外序列，因此在这里统一清洗：
 * 换行与制表折叠为空格、其余 C0/C1 直接删除、连续空白压缩、按显示宽度截断且不切半个字形簇。
 */
function normalizeWindowTitle(title: string): string {
  const singleLine = title
    .replace(/[\t\n\r\v\f]/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (singleLine === '' || displayWidth(singleLine) <= MAX_WINDOW_TITLE_COLUMNS) {
    return singleLine;
  }

  const parts: string[] = [];
  let used = 0;

  for (const grapheme of splitGraphemes(singleLine)) {
    const width = charWidth(grapheme);

    if (used + width > MAX_WINDOW_TITLE_COLUMNS) {
      break;
    }

    parts.push(grapheme);
    used += width;
  }

  return parts.join('').trimEnd();
}

/** 编码 `OSC 2` 设置标题；空标题返回空串，调用方据此跳过写入。 */
function encodeWindowTitle(title: string): string {
  return title === '' ? '' : `\x1b]2;${title}\x1b\\`;
}

/** 清除标题的序列；退出时用它把标题还给 shell 提示符。 */
function encodeWindowTitleClear(): string {
  return '\x1b]2;\x1b\\';
}

type WindowTitleSyncOptions = {
  delayMs?: number; // 合并窗口；测试传 0 可同步落地。
  writeSequence: (sequence: string) => boolean; // 终端零宽序列出口；非 TTY 时返回 false。
};

type WindowTitleSync = {
  clear: () => void; // 立即清除终端标题，取消防抖。
  dispose: () => void; // 丢弃待写值，不再写终端。
  flush: () => void; // 立即应用待写值。
  update: (sessionTitle: string) => void; // 收到最新会话标题。
};

/**
 * 标题写入器：合并连续变化，只在标题真正改变时写一次。
 *
 * 调用方在渲染路径上反复投递当前标题即可，不需要关心去重与节流。
 */
function createWindowTitleSync(options: WindowTitleSyncOptions): WindowTitleSync {
  const delayMs = options.delayMs ?? WINDOW_TITLE_DEBOUNCE_MS;
  const {writeSequence} = options;
  let timer: NodeJS.Timeout | null = null;
  let pending: string | null = null;
  let written: string | null = null;

  function cancelTimer(): void {
    if (timer === null) {
      return;
    }

    clearTimeout(timer);
    timer = null;
  }

  function applyPending(): void {
    cancelTimer();

    if (pending === null) {
      return;
    }

    const title = pending;
    pending = null;

    if (title === written) {
      return;
    }

    written = title;
    const sequence = encodeWindowTitle(title);

    // 净化后为空时不写：终端保持原标题，比写一个空标题更符合预期。
    if (sequence !== '') {
      writeSequence(sequence);
    }
  }

  return {
    clear(): void {
      cancelTimer();
      pending = null;
      written = '';
      writeSequence(encodeWindowTitleClear());
    },
    dispose(): void {
      cancelTimer();
      pending = null;
    },
    flush: applyPending,
    update(sessionTitle: string): void {
      const title = normalizeWindowTitle(resolveWindowTitle(sessionTitle));

      // 周期轮询会反复投递同一标题：值未变化时不能重排定时器，否则合并窗口永远不会到期。
      if (title === pending || (pending === null && title === written)) {
        return;
      }

      pending = title;
      cancelTimer();
      // unref：合并窗口不应阻止进程退出。
      timer = setTimeout(applyPending, delayMs);
      timer.unref?.();
    }
  };
}

export {
  FALLBACK_WINDOW_TITLE,
  MAX_WINDOW_TITLE_COLUMNS,
  WINDOW_TITLE_DEBOUNCE_MS,
  createWindowTitleSync,
  encodeWindowTitle,
  encodeWindowTitleClear,
  normalizeWindowTitle,
  resolveWindowTitle
};

export type {WindowTitleSync, WindowTitleSyncOptions};
