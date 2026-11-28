/**
 * `/copy` 的预览投影：inline 面板与 fullscreen 页面共用同一份「源文本 → 视觉行」折行。
 *
 * 预览只按屏幕宽度折行，不解析 Markdown、不应用语法高亮：用户核对的内容必须与写进剪贴板
 * 的原文一致，折行只是屏幕事实。行数与滚动上界也来自同一份投影，否则视图端口钳制的上界
 * 会与页面实际可见行错位。本模块只做文本投影与列宽推导，不涉及终端输出。
 */
import { displayWidth, stripAnsi } from '../../layout';
import { renderStyledLine } from '../../markdown/styled-line';
import { calculatePageColumns } from '../page-columns';
import { clampPlainText, padVisibleText } from '../text';
import { resolveSelectionIndex } from '../../../types/command';

import type { CopyCommandSurface } from '../../../types/command';

/**
 * 预览正文之外占用的页面行数：标题、上规则、汇总、栏头、栏头下空行（0–4），预览列的标题、
 * 元信息与空行（5–7），以及底部规则与键位行（rows-2 / rows-1）。
 * 行号来源见 `render-fullscreen/surfaces/page.ts`，其测试钉住两者一致。
 */
export const COPY_PAGE_PREVIEW_CHROME_ROWS = 10;

/** 把有样式的行收敛到精确列宽：超宽按可见字符截断，不足补空格。 */
export function fitCell(content: string, width: number): string {
  const safeWidth = Math.max(0, width);
  const clipped = displayWidth(content) > safeWidth ? clampPlainText(stripAnsi(content), safeWidth) : content;
  return padVisibleText(clipped, safeWidth);
}

/**
 * 把消息文本按列宽投影为物理行；面板右栏与页面预览共用同一份折行。
 *
 * `renderStyledLine` 内部会再让出一列安全宽度，因此这里传 `width + 1`，让每行恰好占满
 * 给定列宽。空行保留为一个空格，避免整行被终端擦成零宽后与真正的空行混淆。
 */
export function projectCopyPreviewRows(text: string, width: number): string[] {
  return text.split('\n').flatMap((line) => renderStyledLine({
    prefix: '',
    contentPrefix: '',
    continuationPrefix: '',
    spans: [{text: line || ' '}],
    width: width + 1
  }).map((row) => fitCell(row, width)));
}

/** 页面预览列宽：宽终端取右栏，窄终端取整段内容宽度。 */
export function copyPagePreviewWidth(columns: number): number {
  const {split, rightWidth, contentWidth} = calculatePageColumns(columns);
  return Math.max(1, split ? rightWidth : contentWidth);
}

/**
 * 页面是否让 notice 独占下分隔线上方一行。
 * 视图端口的预算推导与页面渲染器必须使用同一判据，否则滚动上界会比实际可见行多一行。
 */
export function copyPageHasNotice(surface: CopyCommandSurface): boolean {
  return Boolean(surface.notice);
}

/** 页面预览主体高度：整屏行数减去固定外壳；有 notice 时再让一行。 */
export function copyPageBodyHeight(rows: number, hasNotice = false): number {
  return Math.max(1, Math.floor(rows) - COPY_PAGE_PREVIEW_CHROME_ROWS - (hasNotice ? 1 : 0));
}

/** 预览可滚动到的最大偏移：投影行数减去一屏行数，不做额外估算。 */
export function copyPreviewMaxScroll(text: string, width: number, height: number): number {
  return Math.max(0, projectCopyPreviewRows(text, width).length - Math.max(1, Math.floor(height)));
}

/** 页面口径的预览滚动上界：列宽取页面排版，行数取页面主体高度。 */
export function calculateCopyPagePreviewMaxScroll(surface: CopyCommandSurface, columns: number, bodyHeight: number): number {
  const selectedIndex = resolveSelectionIndex(surface.messages, (message) => message.id, surface.selectedId);
  return copyPreviewMaxScroll(surface.messages[selectedIndex]?.text || '', copyPagePreviewWidth(columns), bodyHeight);
}
