/**
 * 会话浏览器的预览投影：面板与页面共用同一份「记录 → 视觉行」纯计算。
 *
 * 两种呈现方式只差「一条记录占几行」：面板把记录压成单行摘要，页面折行并保留角色行。
 * 行数与滚动上界必须来自同一份实现，否则 view 端口的钳制会与真实可见内容错位。
 * 本模块只做文本投影与列宽推导，不涉及颜色与终端输出。
 */
import { displayWidth, stripAnsi, wrapTextToWidth } from '../../layout';
import { clampPlainText } from '../text';
import { calculatePageColumns } from '../page-columns';

import type { ResumeCommandSurfacePreviewRecord } from '../../../types/command';

export type ResumePreviewMode = 'single-line' | 'wrapped';

/**
 * 预览的一视觉行：角色行、正文行或记录之间的空行。
 *
 * `role` 保留未裁剪的原始标签供配色判定，`label` 是按列宽裁剪后的展示文本。
 */
export type ResumePreviewRow =
  | {kind: 'role'; role: string; label: string} // 折行模式下的记录角色行。
  | {kind: 'text'; role: string; label: string; text: string} // 已按可用宽度折好/截好的纯文本行。
  | {kind: 'blank'}; // 记录之间的分隔空行。

export const RESUME_PAGE_PREVIEW_INDENT = 2; // 正文相对角色行的悬挂缩进列数。

/**
 * 页面固定行数：标题、上分隔线、栏头、预览标题与说明、下分隔线、键位行（无页眉）。
 * 它必须等于 `rowBodyBottom(rows) - ROW_PREVIEW_BODY + 1` 的补集；
 * `resume-page.test.js` 的「chrome 行常量与页面行号一致」用例守住这条推导。
 */
export const RESUME_PAGE_CHROME_ROWS = 10;

/**
 * 把 transcript role 压成预览里可读的短标签；面板与页面共用同一口径。
 */
export function formatResumePreviewRole(role: string): string {
  const normalized = String(role || 'message').toLowerCase();

  if (normalized === 'tool_call') {
    return 'TOOL';
  }

  if (normalized === 'tool_result') {
    return 'RESULT';
  }

  if (normalized === 'local_notice') {
    return 'NOTICE';
  }

  return normalized.slice(0, 9).toUpperCase();
}

/**
 * 角色前缀的主题色 token：面板与页面共用同一套映射。
 *
 * 两种呈现只应在「一行还是多行」上不同，配色必须一致，否则同一份记录在
 * 面板与页面里会呈现不同的强调级别。
 */
export function resumePreviewRoleToken(role: string): 'accent' | 'success' | 'danger' | 'accentStrong' {
  if (role === 'USER') {
    return 'accent';
  }

  if (role === 'ASSISTANT') {
    return 'success';
  }

  return role === 'ERROR' ? 'danger' : 'accentStrong';
}

/**
 * 把预览记录投影为视觉行。
 *
 * `single-line` 的 `width` 是整行宽度（含角色前缀），与面板右栏列宽一致；
 * `wrapped` 的 `width` 是正文可用宽度，页面渲染器需自行扣掉悬挂缩进。
 */
/**
 * 折行结果的单槽缓存：同一份内容与列宽在连续帧之间复用。
 *
 * 列表悬停、滚轮与键盘移动都会重绘整帧；没有缓存时每帧都要重折整篇预览
 * （几百条记录可达数十毫秒），鼠标移动就会明显落后于指针。
 * surface 每帧都是 `structuredClone`，数组引用不稳定，因此键必须是内容指纹：
 * 模式、列宽、记录数、总字符数与逐字符哈希共同命中才算同一份内容，
 * 长度相同但正文被改写的记录不会命中旧结果。
 *
 * 返回的数组可能被多帧共享，调用方只能读取与切片，不得原地修改。
 */
let cachedProjection: { key: string; rows: ResumePreviewRow[] } | null = null;

export function projectResumePreviewRows(
  records: ResumeCommandSurfacePreviewRecord[],
  options: {width: number; mode: ResumePreviewMode}
): ResumePreviewRow[] {
  const width = Math.max(1, options.width);
  const key = createProjectionKey(records, options.mode, width);

  if (cachedProjection?.key === key) {
    return cachedProjection.rows;
  }

  const rows = projectRows(records, options.mode, width, Number.POSITIVE_INFINITY);
  cachedProjection = {key, rows};
  return rows;
}

/** 预览窗口：只折到可见范围末尾，并回报两侧是否还有未显示内容。 */
export type ResumePreviewWindow = {
  rows: ResumePreviewRow[]; // 已切到 [start, start + height) 的可见行；不足一屏表示已到底。
  start: number; // 收敛后的窗口起点；过期偏移会退回到最后一屏。
  hasPrevious: boolean; // 上方还有未显示行。
  hasMore: boolean; // 下方还有未显示行。
};

/**
 * 折出预览的可见窗口：只折到 `start + height + 1` 行就停。
 *
 * 多折的那一行专门用来判断「下面还有」：正好折满上限说明还有未显示行，折不满说明到底，
 * 因此不需要知道总行数也能给出准确的溢出提示，并据此收敛过期偏移。
 * 若全量投影已在缓存里（滚动上界先算过一遍），直接切片即可；否则才早停折行——
 * 早停只省得掉尾部，靠近末尾的偏移仍要从头折到该处。
 */
export function projectResumePreviewWindow(
  records: ResumeCommandSurfacePreviewRecord[],
  options: {width: number; mode: ResumePreviewMode; start: number; height: number}
): ResumePreviewWindow {
  const width = Math.max(1, options.width);
  const height = Math.max(1, Math.floor(options.height) || 1);
  const requested = Math.max(0, Math.floor(options.start) || 0);

  if (cachedProjection?.key === createProjectionKey(records, options.mode, width)) {
    return sliceWindow(cachedProjection.rows, requested, height);
  }

  const limit = requested + height + 1;
  const projection = projectRows(records, options.mode, width, limit);
  // 折不满上限说明已经到底：这时投影长度就是真实总行数。
  const exhausted = projection.length < limit;
  const start = exhausted ? Math.min(requested, Math.max(0, projection.length - height)) : requested;

  return {
    rows: projection.slice(start, start + height),
    start,
    hasPrevious: start > 0,
    hasMore: start + height < projection.length
  };
}

/** 从已知总行数的全量投影里取一屏；过期偏移退回到最后一屏。 */
function sliceWindow(rows: ResumePreviewRow[], requested: number, height: number): ResumePreviewWindow {
  const start = Math.min(requested, Math.max(0, rows.length - height));

  return {
    rows: rows.slice(start, start + height),
    start,
    hasPrevious: start > 0,
    hasMore: start + height < rows.length
  };
}

/** 按模式折行；`limit` 用于早停，超出部分调用方不会显示。 */
function projectRows(
  records: ResumeCommandSurfacePreviewRecord[],
  mode: ResumePreviewMode,
  width: number,
  limit: number
): ResumePreviewRow[] {
  return mode === 'wrapped'
    ? projectWrappedRows(records, width, limit)
    : projectSingleLineRows(records, width, limit);
}

/** 内容指纹：FNV-1a 覆盖 role 与正文，再拼上模式、列宽与条数。 */
function createProjectionKey(records: ResumeCommandSurfacePreviewRecord[], mode: ResumePreviewMode, width: number): string {
  let hash = 2166136261;
  let chars = 0;

  for (const record of records) {
    const text = record.text || '';
    chars += text.length;
    hash = mixHash(hash, record.role);
    hash = mixHash(hash, text);
  }

  return `${mode}|${width}|${records.length}|${chars}|${(hash >>> 0).toString(36)}`;
}

/** 逐字符混合；每条记录之间再混一次分隔值，避免相邻记录边界被拼成同一串。 */
function mixHash(hash: number, value: string): number {
  let next = hash;

  for (let index = 0; index < value.length; index += 1) {
    next ^= value.charCodeAt(index);
    next = Math.imul(next, 16777619);
  }

  next ^= 0x1f;
  return Math.imul(next, 16777619);
}

/** 预览可滚动到的最大偏移：行数减去一屏行数，不做额外估算。 */
export function calculateResumePreviewMaxScroll(rows: number, height: number): number {
  return Math.max(0, rows - Math.max(1, Math.floor(height)));
}

/**
 * 页面里预览正文的可用列宽：右栏宽度扣掉悬挂缩进。
 * 不设额外上限——栏位本身已经是排版预算，再钉一个固定列宽会在宽终端留下大片空白。
 */
export function resumePagePreviewWidth(columns: number): number {
  const {split, rightWidth, contentWidth} = calculatePageColumns(columns);
  // 单栏时预览占满内容宽度；双栏时只占右栏。
  const columnWidth = split ? rightWidth : contentWidth;
  return Math.max(1, columnWidth - RESUME_PAGE_PREVIEW_INDENT);
}

/** 页面的预览主体高度：整屏行数减去固定外壳；有提示行时再让出一行。 */
export function resumePageBodyHeight(rows: number, hasNotice = false): number {
  return Math.max(1, Math.floor(rows) - RESUME_PAGE_CHROME_ROWS - (hasNotice ? 1 : 0));
}

/** 面板口径：每条记录压成单行并跳过空正文，与既有右栏输出逐字节一致。 */
function projectSingleLineRows(records: ResumeCommandSurfacePreviewRecord[], width: number, limit: number): ResumePreviewRow[] {
  const rows: ResumePreviewRow[] = [];

  for (const record of records) {
    if (rows.length >= limit) {
      break;
    }

    const role = formatResumePreviewRole(record.role);
    const label = clampPlainText(role, Math.max(1, width - 2));
    const prefixWidth = displayWidth(`${label} `);
    const text = clampPlainText(stripAnsi(record.text || ''), Math.max(1, width - prefixWidth));

    if (!text) {
      continue;
    }

    rows.push({kind: 'text', role, label, text});
  }

  return rows;
}

/** 页面口径：角色行 + 折行正文，记录之间插入一个空行。 */
function projectWrappedRows(records: ResumeCommandSurfacePreviewRecord[], width: number, limit: number): ResumePreviewRow[] {
  const rows: ResumePreviewRow[] = [];

  for (const record of records) {
    if (rows.length >= limit) {
      break;
    }

    const lines = wrapTextToWidth(stripAnsi(record.text || ''), width).filter((line) => line !== '');

    if (lines.length === 0) {
      continue;
    }

    if (rows.length > 0) {
      rows.push({kind: 'blank'});
    }

    if (rows.length >= limit) {
      break;
    }

    const role = formatResumePreviewRole(record.role);
    const label = clampPlainText(role, width);
    rows.push({kind: 'role', role, label});

    for (const line of lines) {
      if (rows.length >= limit) {
        break;
      }

      rows.push({kind: 'text', role, label, text: line});
    }
  }

  return rows;
}
