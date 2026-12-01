/**
 * `/agents` 选中项摘要的视觉投影：标题与状态、策略字段、描述、诊断。
 *
 * 摘要只消费 command 层给出的结构化字段，不重新拼接 Agent 定义；
 * 裁剪严格按「先纯文本、后着色」的顺序，因此右栏再窄也不会把 ANSI 序列截断。
 */
import * as ansi from '../../../terminal/ansi';
import { displayWidth, wrapTextToWidth, wrapWordsToWidth } from '../../layout';
import { tokenText, type FooterTheme } from '../../colors';
import { clampPlainTextKeepEnd, padVisibleText } from '../text';
import { clampCellText, normalizeBlockText, normalizeSingleLineText } from './text';
import { formatSource, resolveStatus } from './status';

import type { AgentsCommandSummary } from '../../../types/command';

type SummaryEntry =
  | {kind: 'header'; metadata: string; title: string} // 摘要首行：标题与状态、来源元数据。
  | {kind: 'text'; text: string; token: 'dim' | 'warning'}; // 摘要正文行；样式在纯文本裁剪之后应用。

/** 摘要按重要性生成有限行；内容先在纯文本上裁剪，再应用 dim、警告等样式。 */
export function renderSummaryCells(summary: AgentsCommandSummary, width: number, budget: number, theme: FooterTheme): string[] {
  const entries: SummaryEntry[] = [{kind: 'header', metadata: summaryMetadata(summary), title: summary.title}];
  for (let index = 0; index < summary.fields.length; index += 3) {
    const fields = summary.fields.slice(index, index + 3);
    entries.push({kind: 'text', text: normalizeSingleLineText(fields.map((field) => `${field.label} ${field.value}`).join(' · ')), token: 'dim'});
  }
  // 描述与字段行同为信息层：补“描述”标签并统一 dim，避免出现无标签的唯一亮色行。
  if (summary.description) entries.push({kind: 'text', text: normalizeSingleLineText(`描述 ${summary.description}`), token: 'dim'});
  for (const diagnostic of summary.diagnostics) {
    entries.push({kind: 'text', text: normalizeSingleLineText(`! ${diagnostic}`), token: 'warning'});
  }
  const {hidden, visible} = budgetRows(entries, budget);
  const marker: SummaryEntry = {kind: 'text', text: `↓ ${hidden} 更多；Enter 查看详情`, token: 'dim'};
  return [...visible, ...(hidden > 0 ? [marker] : [])].map((entry) => padVisibleText(renderSummaryEntry(entry, width, theme), width));
}

/** 标题右侧的状态与来源元数据：卡片与页面两份摘要共用同一份拼装。 */
function summaryMetadata(summary: AgentsCommandSummary): string {
  const status = summary.status ? resolveStatus(summary.status) : undefined;
  const source = summary.sourceKind ? formatSource(summary.sourceKind) : '';
  return [status ? `${status.marker} ${status.label}` : '', source].filter(Boolean).join(' · ');
}

/** 行数超出预算时保留前 `budget - 1` 行，末行位置留给调用方的提示文案。 */
function budgetRows<T>(rows: readonly T[], budget: number): {hidden: number; visible: T[]} {
  if (budget <= 0) {
    return {hidden: 0, visible: []};
  }
  const visible = rows.length > budget ? rows.slice(0, Math.max(0, budget - 1)) : [...rows];
  return {hidden: rows.length - visible.length, visible};
}

/** 页面类摘要的行预算提示；卡片用另一套「更多」文案，因此只有页面两处共用。 */
function remainingRowsMarker(hidden: number): string {
  return `… 还有 ${hidden} 行`;
}

/** 摘要行裁剪在着色之前完成，避免在 ANSI 序列中间截断，也避免超宽时静默丢失样式。 */
function renderSummaryEntry(entry: SummaryEntry, width: number, theme: FooterTheme): string {
  if (entry.kind === 'header') return renderSummaryHeader(entry.title, entry.metadata, width, theme);
  const text = clampCellText(entry.text, width);
  return entry.token === 'warning' ? tokenText(theme, 'warning', text) : ansi.dim(text);
}

function renderSummaryHeader(title: string, metadata: string, width: number, theme: FooterTheme): string {
  const safeTitle = normalizeSingleLineText(title);
  const safeMetadata = normalizeSingleLineText(metadata);
  // 元数据列最多占 48%，且必须给标题留 1 列与 2 列列间隔，避免极窄右栏整行超宽。
  const metadataWidth = Math.min(displayWidth(safeMetadata), Math.max(0, Math.floor(width * 0.48)), Math.max(0, width - 3));
  const titleWidth = Math.max(1, width - metadataWidth - (metadataWidth > 0 ? 2 : 0));
  const left = tokenText(theme, 'accentStrong', ansi.bold(clampCellText(safeTitle, titleWidth)));
  const right = metadataWidth > 0 ? ansi.dim(clampCellText(safeMetadata, metadataWidth)) : '';
  return `${padVisibleText(left, titleWidth)}${metadataWidth > 0 ? '  ' : ''}${right}`;
}

/**
 * 页面用的流式摘要：字段按栏宽贪心排布，单个字段或描述放不下时折行而不是截断。
 *
 * inline 卡片高度有限，仍用 `renderSummaryCells` 的单行投影；本函数只被整屏页面调用，
 * 因此宽栏里不会再出现 `描述 …` 被截掉半句、右侧大片留白的情况。
 */
export function renderSummaryCellsWrapped(summary: AgentsCommandSummary, width: number, budget: number, theme: FooterTheme): string[] {
  const cells: string[] = [renderSummaryHeader(summary.title, summaryMetadata(summary), width, theme)];

  for (const row of flowChunks(summary.fields, width)) {
    cells.push(padVisibleText(ansi.dim(clampCellText(row, width)), width));
  }
  if (summary.description) {
    for (const row of flowValueRows('描述', summary.description, width)) {
      cells.push(padVisibleText(ansi.dim(clampCellText(row, width)), width));
    }
  }
  for (const diagnostic of summary.diagnostics) {
    for (const row of flowValueRows('!', diagnostic, width)) {
      cells.push(padVisibleText(tokenText(theme, 'warning', clampCellText(row, width)), width));
    }
  }

  const {hidden, visible} = budgetRows(cells, budget);
  const marker = padVisibleText(ansi.dim(clampCellText(remainingRowsMarker(hidden), width)), width);
  return [...visible, ...(hidden > 0 ? [marker] : [])];
}

/** 字段按栏宽贪心拼行：短字段共用一行，超宽的单个字段独占行再折行。 */
function flowChunks(fields: readonly AgentsCommandSummary['fields'][number][], width: number): string[] {
  const rows: string[] = [];
  let current = '';

  for (const field of fields) {
    const chunk = `${field.label} ${field.value}`;
    const candidate = current === '' ? chunk : `${current} · ${chunk}`;
    if (displayWidth(candidate) <= width) {
      current = candidate;
      continue;
    }
    if (current !== '') rows.push(current);
    const own = flowValueRows(field.label, field.value, width);
    // 单行结果可以继续接后续短字段；折行结果已经占满整行，直接落盘。
    if (own.length === 1) current = own[0];
    else rows.push(...own);
  }

  if (current !== '') rows.push(current);
  return rows;
}

/**
 * 单个「标签 + 值」的折行：首行从第 1 列开始，续行相对首行缩进两列。
 *
 * 不含空白的值（路径、ID、模型名）折行会切断语义，因此改为保留尾部并用 `…` 标记省略部分。
 */
function flowValueRows(label: string, value: string, width: number): string[] {
  const head = `${label} `;
  const chunk = `${head}${value}`;
  if (displayWidth(chunk) <= width) {
    return [chunk];
  }
  if (!/\s/u.test(value)) {
    return [`${head}${clampPlainTextKeepEnd(value, Math.max(1, width - displayWidth(head)))}`];
  }

  const indent = ' '.repeat(displayWidth(head));
  const rows = wrapWordsToWidth(value, width, indent);
  // 首行换成标签：缩进与标签等宽，因此字符偏移可以直接替换。
  rows[0] = `${head}${rows[0].slice(indent.length)}`;
  return rows;
}

/**
 * 选中定义的正文块：整屏页面右栏空间充裕，因此把 instructions 按栏宽折行而不是压成一行。
 *
 * 末行在放不下时改为剩余行数提示；调用方只提供栏宽与可用行数，不关心数据来源。
 * inline 卡片不调用本函数，单行摘要输出因此保持不变。
 */
export function renderSummaryBodyCells(body: string, width: number, budget: number, theme: FooterTheme): string[] {
  if (budget <= 0) {
    return [];
  }

  const text = normalizeBlockText(body).trim();
  if (text === '') {
    return [];
  }

  const rows = wrapTextToWidth(text, width);
  if (rows.length === 0) {
    return [];
  }

  const label = tokenText(theme, 'muted', clampCellText('正文', width));
  const available = budget - 1;
  if (available <= 0) {
    return [padVisibleText(label, width)];
  }

  const {hidden, visible} = budgetRows(rows, available);
  const marker = padVisibleText(ansi.dim(clampCellText(remainingRowsMarker(hidden), width)), width);
  return [label, ...visible.map((row) => padVisibleText(clampCellText(row, width), width)), ...(hidden > 0 ? [marker] : [])];
}
