/**
 * `/usage` 整屏页面的行预算与两侧窗口推导，与同目录的 `renderer.ts` 一起构成这一族 surface 的
 * 渲染模块（对齐 `resume-surface/{renderer,preview}.ts`）。
 *
 * 页面同屏两栏：左栏日期列表、右栏选中日期的模型明细，两栏高度不同（右栏先让出当日摘要行与
 * 表头）。视图端口算滚动上界、页面渲染器切片都必须用这一份推导，否则钳制出的上界会比
 * 实际可滚行数多一行。本模块只做行数与列宽计算，不涉及颜色与终端输出。
 */
import {displayWidth} from '../../layout';
import {calculatePageColumns} from '../page-columns';
import {humanizeTokens} from '../context-surface/shape';

import type {UsageDailyAggregate} from '../../../types/usage';

/**
 * 页面固定外壳行数：标题、上规则、汇总行、栏头、栏头下空行，加底部规则与键位行。
 * 页面行号见 `render-fullscreen/surfaces/usage-page.ts`，其测试钉住两者一致。
 */
export const USAGE_PAGE_CHROME_ROWS = 7;

/** 页面主体可用行数：整屏行数减去固定外壳。 */
export function usagePageBodyHeight(rows: number): number {
  return Math.max(1, Math.floor(rows) - USAGE_PAGE_CHROME_ROWS);
}

/**
 * 当日摘要：一行放得下就并排，放不下拆成输入/输出与缓存两行。
 * 拆行会挤掉模型列表一行，因此模型窗口大小必须用同一个函数计算。
 */
export function usageDaySummaryLines(day: UsageDailyAggregate | undefined, width: number): string[] {
  if (!day) {
    return ['暂无模型用量记录'];
  }

  const input = `输入 ${humanizeTokens(day.inputTokens)} · 输出 ${humanizeTokens(day.outputTokens)}`;
  const cache = `缓存命中 ${Math.round(day.hitRate * 100)}% (${humanizeTokens(day.cacheReadInputTokens)})`;
  const combined = `${input}   ${cache}`;
  return displayWidth(combined) <= width ? [combined] : [input, cache];
}

/** 模型栏的可用列宽：分栏取右栏，单栏取整段内容宽度。 */
export function usagePageModelColumnWidth(columns: number): number {
  const {split, rightWidth, contentWidth} = calculatePageColumns(columns);
  return Math.max(1, split ? rightWidth : contentWidth);
}

export type UsagePageWindowOptions = {
  bodyHeight: number; // 页面主体行数，通常取自 `usagePageBodyHeight`。
  dayCount: number; // 日期列表总项数。
  modelCount: number; // 当日模型列表总项数。
  selectedDay?: UsageDailyAggregate; // 右栏摘要所属日期；缺省显示空数据说明。
  width: number; // 终端列数，用于推算摘要是否折行。
};

export type UsagePageWindows = {
  dayMaxOffset: number; // 日期列表允许的最大起始索引。
  dayWindowSize: number; // 日期列表一屏可见项数。
  modelMaxOffset: number; // 模型列表允许的最大起始索引。
  modelSummaryRows: number; // 右栏在表头之前占用的摘要行数。
  modelWindowSize: number; // 模型列表一屏可见项数。
};

/**
 * 推导两栏各自的可见项数与上界。
 *
 * 左栏主体是「表头 + 数据行」，右栏是「摘要 + 表头 + 数据行」，因此右栏要额外让出
 * `modelSummaryRows`。两栏都至少保留一行，极矮终端由页面渲染器统一退化为尺寸提示。
 */
export function resolveUsagePageWindows(options: UsagePageWindowOptions): UsagePageWindows {
  const body = Math.max(1, Math.floor(options.bodyHeight));
  const summaryWidth = usagePageModelColumnWidth(options.width);
  const modelSummaryRows = usageDaySummaryLines(options.selectedDay, summaryWidth).length;
  const dayWindowSize = Math.max(1, body - 1);
  const modelWindowSize = Math.max(1, body - modelSummaryRows - 1);

  return {
    dayMaxOffset: Math.max(0, options.dayCount - dayWindowSize),
    dayWindowSize,
    modelMaxOffset: Math.max(0, options.modelCount - modelWindowSize),
    modelSummaryRows,
    modelWindowSize
  };
}
