/**
 * `/agents` 的单行渲染原语：列表单元格、工具多选行、字段行、动作行与分区标题。
 *
 * 全部返回「不含外框」的定宽单元格：卡片渲染器负责加 `│ … │` 边框，整屏页面负责加页边距，
 * 因此同一份行语言可以在两种呈现方式下复用而不会各自漂移。
 */
import * as ansi from '../../../terminal/ansi';
import { displayWidth } from '../../layout';
import { tokenText, type FooterTheme } from '../../colors';
import { sectionTitle } from '../config-panel-rows';
import { padVisibleText } from '../text';
import { createSelectedWindowRows } from '../window';
import {
  clampCellText,
  normalizeFocusEntry,
  padLeftVisibleText,
  renderFocusableCell,
  renderSelectableCell,
  splitRowColumns
} from '../cells';
import { formatBadge, resolveStatus } from './status';

import type {
  AgentsCommandSection,
  SurfaceFact,
  SurfaceFocusEntry,
  SurfaceItem
} from '../../../types/command';

const SECTION_LABELS: Record<AgentsCommandSection, string> = {
  identity: '身份',
  policy: '运行策略',
  capability: '能力与权限',
  actions: '操作'
};

/** 条目的主文本：事实与开关用 label，条目与动作用 title。 */
export function entryLabel(focus: SurfaceFocusEntry): string {
  return focus.kind === 'fact' || focus.kind === 'toggle' ? focus.entry.label : focus.entry.title;
}

/** 分区标题复用配置面板原语，保持管理面板之间一致的视觉层级。 */
export function renderSectionTitle(label: string, contentWidth: number, theme: FooterTheme): string {
  return sectionTitle(label, contentWidth, theme);
}

/**
 * 非列表层级的整行单元格。
 * 条目类型决定行原语：动作走动作行，多选条目走圆点行，事实走字段行。
 */
export function renderRowCell(focus: SurfaceFocusEntry, active: boolean, contentWidth: number, theme: FooterTheme): string {
  if (focus.kind === 'action') {
    const token = focus.entry.tone === 'danger' ? 'danger' : 'accent';
    return renderSelectableCell(focus.entry.title, focus.entry.detail, active, contentWidth, theme, token);
  }

  if (focus.kind === 'item' && focus.entry.selected !== undefined) {
    return renderToolRowCell(focus.entry, active, contentWidth, theme);
  }

  if (focus.kind === 'item') {
    return renderListCell(focus, active, contentWidth, theme);
  }

  if (focus.kind === 'fact') {
    return renderFieldRowCell(focus.entry, active, contentWidth, theme);
  }

  return renderFieldRowCell({id: focus.entry.id, label: focus.entry.label, value: ''}, active, contentWidth, theme);
}

/** 工具多选沿用 Skills surface 的实心/空心圆点，不使用复选框字形。 */
export function renderToolRowCell(item: SurfaceItem, active: boolean, contentWidth: number, theme: FooterTheme): string {
  const detail = item.detail || '';
  const {detailWidth, gapWidth, labelWidth, prefix} = splitRowColumns(contentWidth, active, displayWidth(`● ${item.title}`), detail);
  const contentBudget = Math.max(0, labelWidth - displayWidth(prefix) - gapWidth);
  const marker = contentBudget > 0
    ? tokenText(theme, item.selected ? 'success' : 'off', item.selected ? ansi.bold('●') : '○')
    : '';
  const separator = contentBudget > 1 ? ' ' : '';
  const visibleLabel = clampCellText(item.title, Math.max(0, contentBudget - displayWidth(marker) - displayWidth(separator)));
  const labelToken = item.status === 'invalid' || item.status === 'stale' ? 'warning' : active ? 'accentStrong' : 'accent';
  const label = tokenText(theme, labelToken, active ? ansi.bold(visibleLabel) : visibleLabel);
  const detailText = detailWidth > 0 ? ansi.dim(clampCellText(detail, detailWidth)) : '';
  const body = `${padVisibleText(`${prefix}${marker}${separator}${label}`, labelWidth)}${padLeftVisibleText(detailText, detailWidth)}`;
  return renderFocusableCell(body, active, contentWidth, theme);
}

/** 字段值使用动态右列；短值贴右展示，长值只在右列预算内按 grapheme 截断。 */
export function renderFieldRowCell(fact: SurfaceFact, active: boolean, contentWidth: number, theme: FooterTheme): string {
  const value = fact.value || '';
  const {detailWidth: valueWidth, gapWidth, labelWidth, prefix} = splitRowColumns(contentWidth, active, displayWidth(fact.label), value);
  const labelText = clampCellText(fact.label, Math.max(0, labelWidth - displayWidth(prefix) - gapWidth));
  const labelToken = active ? 'accentStrong' : fact.tone === 'danger' ? 'danger' : fact.tone === 'warning' ? 'warning' : fact.readonly ? 'muted' : 'accent';
  const label = tokenText(theme, labelToken, active ? ansi.bold(labelText) : labelText);
  const valueText = valueWidth > 0 ? ansi.dim(clampCellText(value, valueWidth)) : '';
  const body = `${padVisibleText(`${prefix}${label}`, labelWidth)}${padLeftVisibleText(valueText, valueWidth)}`;
  return renderFocusableCell(body, active, contentWidth, theme);
}

/**
 * 列表单元格：左侧是名称，右侧是状态投影加附加标记。
 * Agent 与诊断行共用同一形状——诊断行只是没有标记，因此不需要单独的行原语。
 */
export function renderListCell(focus: SurfaceFocusEntry, active: boolean, width: number, theme: FooterTheme): string {
  if (focus.kind === 'action') {
    return renderSelectableCell(focus.entry.title, focus.entry.detail || '按 Enter 执行', active, width, theme, focus.entry.tone === 'danger' ? 'danger' : 'accent');
  }

  if (focus.kind !== 'item') {
    return renderSelectableCell(entryLabel(focus), '', active, width, theme, 'accent');
  }

  const status = resolveStatus(focus.entry.status);
  const badges = (focus.entry.badges || []).map(formatBadge).filter(Boolean);
  const detail = `${status.marker} ${status.label}${badges.map((badge) => ` · ${badge}`).join('')}`;
  return renderSelectableCell(focus.entry.title, detail, active, width, theme, status.token);
}

/** 创建包含焦点的紧凑列表窗口；返回未加外框的固定宽度单元格。 */
export function renderListWindowCells(entries: SurfaceFocusEntry[], selectedIndex: number, budget: number, width: number, theme: FooterTheme): string[] {
  return createSelectedWindowRows(entries, selectedIndex, budget).map((entry) => {
    if (entry.kind === 'more') {
      // 提示文案先在纯文本上裁剪再着色，保证极窄单元格内也不会超出声明宽度。
      const hint = clampCellText(`  ${entry.direction === 'up' ? '↑' : '↓'} ${entry.count} 更多`, width);
      return padVisibleText(ansi.dim(hint), width);
    }
    return renderListCell(normalizeFocusEntry(entry.item), entry.index === selectedIndex, width, theme);
  });
}

/** 供 body 层取分区标签；未知分区回落到原始标识。 */
export function sectionLabelOf(group: string): string {
  return SECTION_LABELS[group as AgentsCommandSection] ?? group;
}

/** 空范围提示：只有一个说明行，不参与焦点索引。 */
export function renderEmptyCell(): string {
  return ansi.dim('当前范围没有 Agent。');
}
