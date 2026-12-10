import * as ansi from '../terminal/ansi';
import { renderPendingAssistantLines } from './blocks/pending-preview-renderer';
import { renderCommandSurface } from './footer/command-surfaces';
import { renderComposerSurface, renderSubagentViewSurface } from './footer/composer-surface';
import { constrainLayoutTail } from './footer/window';
import { DEFAULT_RENDER_PREFERENCES } from '../config/app-settings-config';
import { DEFAULT_TUI_THEME } from '../config/theme-config';
import {createPointerFrame} from './pointer-frame';
import { attachStatusLineActivity } from './footer/status-line-segments';
import { renderSubagentViewPresentation } from './subagent-renderer';
import { FOOTER_TOP_PADDING_LINES, calculateFooterMaxLines, offsetCandidates, stampFooterRegions } from './footer-layout-utils';

import type { FooterLayout, FooterRenderer, RenderState } from '../types/render';
import type { PointerFrame } from '../types/pointer';

export { FOOTER_TOP_PADDING_LINES, calculateFooterMaxLines, offsetCandidates, stampFooterRegions } from './footer-layout-utils';
// composer 自带边框；这里保留语义空行，分隔 transcript 与输入区而不画额外实线。
const TRANSCRIPT_COMPOSER_SPACER_LINE = '';
const TRANSCRIPT_COMPOSER_SPACER_LINE_COUNT = 1;
// run 索引之外必须保住的 footer 行数：普通 composer 分支为 spacer 1 + composer 最小框 3 + 状态行 1。
const VIEW_INDEX_RESERVED_LINES = 5;
// 只读窗口分支没有 composer 框：仅预留 spacer 1 + 状态行 1。
const VIEW_SURFACE_RESERVED_LINES = 2;

/**
 * 管理 footer 临时区域的局部重绘，并记录上一帧行内容与光标位置；帧高由行数组长度推导。
 */
class DefaultFooterRenderer implements FooterRenderer {
  private readonly output: NodeJS.WriteStream;
  private previousCursorRow = 0;
  // 上一帧的最终行内容(经 constrainLayoutTail 之后)，供帧级增量重绘做行级 diff。
  private previousLines: string[] = [];
  private previousCursorColumn = 0;
  private renderVersion = 0;
  // 终端光标当前可见性；用于最小化 hide/show 序列，避免每次重绘重置光标闪烁相位。
  private cursorVisible = true;

  constructor(output: NodeJS.WriteStream = process.stdout) {
    this.output = output;
  }

  /** 生成清掉上一帧 footer 的定位和擦除序列，不直接写终端。 */
  private createClearPreviousSequence(): string {
    if (this.previousLines.length === 0) {
      return '';
    }

    let sequence = '';
    // 清理前先复位 SGR:上方 transcript 或上一帧可能遗留未复位的背景/属性,
    // 否则 clearLine 会按脏背景擦除(BCE)产生色块。
    sequence += ansi.reset();
    // 当前光标位于上一次 composer 逻辑位置，先回到上一次 footer 顶部。
    sequence += ansi.cursorUp(this.previousCursorRow);
    sequence += ansi.carriageReturn();

    for (let index = 0; index < this.previousLines.length; index += 1) {
      // 逐行清理 footer，不碰 footer 以上已经进入终端历史区的内容。
      sequence += ansi.clearLine();
      if (index < this.previousLines.length - 1) {
        sequence += ansi.cursorDown(1);
      }
    }

    sequence += ansi.cursorUp(this.previousLines.length - 1);
    sequence += ansi.carriageReturn();
    return sequence;
  }

  /** 移除当前临时 footer，为 transcript append 或退出让出干净的终端尾部。 */
  clear(): void {
    const clearSequence = this.createClearPreviousSequence();
    if (clearSequence !== '') {
      this.output.write(`${ansi.hideCursor()}${clearSequence}${ansi.showCursor()}`);
    }
    this.previousCursorRow = 0;
    this.previousLines = [];
    this.previousCursorColumn = 0;
    this.cursorVisible = true;
  }

  /**
   * 在一个终端帧中移除旧 footer、追加稳定内容并恢复新 footer。
   * content 必须以换行结束，使新 footer 从追加内容后的下一行开始；该内容后续不再重绘。
   */
  append(content: string, options: RenderState): PointerFrame {
    const layout = renderFooterLayout(options);

    // 无 transcript 追加且已有上一帧时走帧级增量重绘；首帧与追加路径保持整帧重绘。
    if (content === '' && this.previousLines.length > 0 && layout.lines.length > 0) {
      return this.appendIncrementally(layout);
    }

    let sequence = ansi.hideCursor();
    sequence += this.createClearPreviousSequence();
    sequence += content;
    sequence += layout.lines.join('\n');
    sequence += ansi.cursorUp(layout.lines.length - 1 - layout.cursorRow);
    sequence += ansi.carriageReturn();
    sequence += ansi.cursorForward(layout.cursorColumn);

    if (layout.showCursor) {
      sequence += ansi.showCursor();
    }

    this.output.write(sequence);
    return this.rememberLayout(layout);
  }

  /**
   * 帧级增量重绘：与上一帧逐行比较，未变行不触碰终端，变化行原位覆写(先写新内容再清行尾)，
   * 帧高变化只处理增量行(尾部追加或清理底部多余行)。全部序列合并为一次 write；
   * hide cursor 仅在整帧语义(帧高变化或多行变化)时输出，单行覆写不重置光标闪烁相位。
   */
  private appendIncrementally(layout: FooterLayout): PointerFrame {
    const previousLines = this.previousLines;
    const previousHeight = previousLines.length;
    const nextLines = layout.lines;
    const nextHeight = nextLines.length;
    const commonHeight = Math.min(previousHeight, nextHeight);
    const changedRows: number[] = [];

    for (let index = 0; index < commonHeight; index += 1) {
      if (nextLines[index] !== previousLines[index]) {
        changedRows.push(index);
      }
    }

    const heightChanged = nextHeight !== previousHeight;

    if (!heightChanged && changedRows.length === 0) {
      // 帧内容完全一致：只按需移动光标(方向键移动、纯状态重定位)，不做任何行擦写。
      if (layout.cursorRow === this.previousCursorRow && layout.cursorColumn === this.previousCursorColumn && layout.showCursor === this.cursorVisible) {
        return this.rememberLayout(layout, true);
      }

      let move = '';
      const rowDelta = layout.cursorRow - this.previousCursorRow;
      if (rowDelta > 0) {
        move += ansi.cursorDown(rowDelta);
      } else if (rowDelta < 0) {
        move += ansi.cursorUp(-rowDelta);
      }
      move += ansi.carriageReturn() + ansi.cursorForward(layout.cursorColumn);
      if (layout.showCursor !== this.cursorVisible) {
        move += layout.showCursor ? ansi.showCursor() : ansi.hideCursor();
      }

      this.output.write(move);
      return this.rememberLayout(layout, true);
    }

    // 回到上一帧顶部，再逐行扫描：未变行仅光标下移，变化行原位覆写。
    let sequence = ansi.cursorUp(this.previousCursorRow) + ansi.carriageReturn();
    for (let index = 0; index < commonHeight; index += 1) {
      if (nextLines[index] !== previousLines[index]) {
        // 每行写入前复位 SGR,避免继承相邻行或上方内容遗留的背景/属性;
        // 否则行尾 EL 按脏背景擦除(BCE)会在行尾画出色块。
        sequence += ansi.reset() + ansi.carriageReturn() + nextLines[index] + ansi.clearEndOfLine();
      }
      if (index < commonHeight - 1) {
        sequence += ansi.cursorDown(1);
      }
    }

    if (nextHeight > previousHeight) {
      // 增高：用 LF 而非 cursorDown 逐行下移。帧底贴住屏幕最后一行时 cursorDown
      // 会被终端钳制，新行全部叠印在底行上，且光标收位落到帧外上方，后续增量
      // diff 全部错位；LF 在底行触发终端滚动腾出新行，与整帧路径 '\n' 连接的行为一致。
      for (let index = commonHeight; index < nextHeight; index += 1) {
        sequence += '\n' + ansi.reset() + nextLines[index];
      }
    } else if (nextHeight < previousHeight) {
      // 降低：只清理底部多出来的旧行，再把光标收回新帧底部。
      for (let index = nextHeight; index < previousHeight; index += 1) {
        sequence += ansi.cursorDown(1) + ansi.carriageReturn() + ansi.reset() + ansi.clearLine();
      }
      sequence += ansi.cursorUp(previousHeight - nextHeight);
    }

    // 此时光标位于新帧底部，再定位到目标 composer 光标位。
    sequence += ansi.cursorUp(nextHeight - 1 - layout.cursorRow) + ansi.carriageReturn() + ansi.cursorForward(layout.cursorColumn);

    if (heightChanged || changedRows.length > 1) {
      sequence = ansi.hideCursor() + sequence;
      if (layout.showCursor) {
        sequence += ansi.showCursor();
      }
    } else if (layout.showCursor !== this.cursorVisible) {
      sequence += layout.showCursor ? ansi.showCursor() : ansi.hideCursor();
    }

    this.output.write(sequence);
    return this.rememberLayout(layout, !heightChanged);
  }

  /** 渲染新的 footer 布局，并把光标放回 composer 的逻辑位置。 */
  render(options: RenderState): PointerFrame {
    return this.append('', options);
  }

  /** 在其他路径完整绘制 footer 后，同步记录其形状供下一次局部清理使用。 */
  rememberLayout(layout: FooterLayout, footerTopStable = false): PointerFrame {
    this.previousCursorRow = layout.cursorRow;
    this.previousLines = layout.lines.slice();
    this.previousCursorColumn = layout.cursorColumn;
    this.cursorVisible = layout.showCursor;
    this.renderVersion += 1;
    return createPointerFrame({
      version: this.renderVersion,
      footerCursorRow: layout.cursorRow,
      footerCursorColumn: layout.cursorColumn,
      footerTopStable,
      regions: layout.regions || []
    });
  }
}

/** 创建独立的 footer renderer 实例，保留现有调用入口。 */
export function createFooterRenderer(output: NodeJS.WriteStream = process.stdout): FooterRenderer {
  return new DefaultFooterRenderer(output);
}

/**
 * 根据当前状态生成 footer 的逐行布局和光标坐标。
 *
 */
/**
 * 选择并渲染 footer 的输入区：command surface / 只读 subagent 视图 / 普通 composer。
 *
 * inline 在外层补 pending 预览与固定空行，本函数只选择并渲染输入区。
 * `pending` 即使不展示预览也参与 status line 的计时派生，因此照常传入。
 */
export function renderFooterInputSurface(state: RenderState, maxFooterLines: number): FooterLayout {
  const { composer, conversationReference, pendingMessage, commandSurface, commandView, slashSuggestions, pending, working, theme = DEFAULT_TUI_THEME, renderPreferences = DEFAULT_RENDER_PREFERENCES, width } = state;
  const footerWidth = width || 80;
  const inputMaxLines = calculateCommandSurfaceMaxLinesForFooter(maxFooterLines);
  const view = !commandSurface && state.subagentView
    ? renderSubagentViewPresentation(state.subagentView, state.statusLine, footerWidth, theme)
    : null;
  const statusLine = view?.statusLine ?? state.statusLine;
  // 只读会话窗口不渲染 composer 框；run 索引块直接贴状态行，仅预留 spacer 与状态行。
  const isSubagentViewSurface = !commandSurface && statusLine?.mode === 'subagent_view';
  // run 索引按终端高度封顶；普通 composer 分支额外预留 composer 最小框，避免索引把状态行挤出预算。
  const boundedViewIndexLines = (view?.indexLines ?? []).slice(0, Math.max(0, maxFooterLines - TRANSCRIPT_COMPOSER_SPACER_LINE_COUNT - (isSubagentViewSurface ? VIEW_SURFACE_RESERVED_LINES : VIEW_INDEX_RESERVED_LINES)));
  const effectiveStatusLine = attachStatusLineActivity(statusLine, pending, working);

  return commandSurface
    ? renderCommandSurface(commandSurface, footerWidth, {
        maxLines: inputMaxLines,
        theme,
        view: commandView,
        owner: state.footerInteractionId || null,
        ...(state.hoveredRegionId ? {hoveredRegionId: state.hoveredRegionId} : {})
      })
    : isSubagentViewSurface
      ? renderSubagentViewSurface(effectiveStatusLine, footerWidth, boundedViewIndexLines, theme, renderPreferences)
      : renderComposerSurface(composer, effectiveStatusLine, footerWidth, slashSuggestions ?? null, inputMaxLines, theme, renderPreferences, conversationReference, pendingMessage);
}

/**
 * inline footer 布局：pending 预览 + 固定空行 + 输入区，再裁剪与盖章。
 */
export function renderFooterLayout(
  state: RenderState,
  options: { footerMaxLines?: number; suppressPendingPreview?: boolean } = {}
): FooterLayout {
  const { pending, footerInteractionId, theme = DEFAULT_TUI_THEME, width } = state;
  const footerWidth = width || 80;
  // footer 上限可由后端直接指定：fullscreen 需要为会话窗口保留行数，不能再套 inline 的顶部预留语义。
  const maxFooterLines = options.footerMaxLines ?? calculateFooterMaxLines(state.rows);
  const inputSurface = renderFooterInputSurface(state, maxFooterLines);
  const pendingMaxLines = Math.max(0, maxFooterLines - TRANSCRIPT_COMPOSER_SPACER_LINE_COUNT - inputSurface.lines.length);
  // fullscreen 把未提交尾部并入会话窗口，此时仍需要 pending 参与 status line 的计时派生。
  const pendingLines = pending && !options.suppressPendingPreview ? renderPendingAssistantLines(pending, footerWidth, pendingMaxLines, theme) : [];
  const inputOffset = pendingLines.length + 1;
  const layout = {
    lines: [...pendingLines, TRANSCRIPT_COMPOSER_SPACER_LINE, ...inputSurface.lines],
    cursorRow: pendingLines.length + 1 + inputSurface.cursorRow,
    cursorColumn: inputSurface.cursorColumn,
    showCursor: inputSurface.showCursor,
    ...(inputSurface.hover ? {hover: inputSurface.hover} : {}),
    clickCandidates: offsetCandidates(inputSurface.clickCandidates, inputOffset),
    wheelCandidates: offsetCandidates(inputSurface.wheelCandidates, inputOffset)
  };

  // 先裁剪再盖章：被裁掉的候选行不得留下可命中区域。
  const clipped = constrainLayoutTail(layout, maxFooterLines);
  return {...clipped, regions: stampFooterRegions(clipped, footerInteractionId || null)};
}

/** 从对应后端的终端保留行数推导命令面板高度。 */
export function calculateCommandSurfaceMaxLines(rows: number | undefined, reservedTopRows = FOOTER_TOP_PADDING_LINES): number {
  return calculateCommandSurfaceMaxLinesForFooter(calculateFooterMaxLines(rows, reservedTopRows));
}

/** 面板可用行数 = footer 上限减去 transcript/composer 之间的固定空行。 */
function calculateCommandSurfaceMaxLinesForFooter(maxFooterLines: number): number {
  return Math.max(1, maxFooterLines - TRANSCRIPT_COMPOSER_SPACER_LINE_COUNT);
}
