// command surface 内容滚动的唯一上界与可见窗口来源。
// command 层不得自行计算这些数值；handler 通过受控视图端口间接使用。

import {calculateCopyPagePreviewMaxScroll} from './copy-surface/preview';
import {calculateCopyPreviewMaxScroll} from './copy-surface/renderer';
import {calculateDiffPageDetailMaxScroll} from './diff-surface/projection';
import {calculateDiffDetailMaxScroll} from './diff-surface/renderer';
import {calculateFilePickerPagePreviewMaxScroll, calculateFilePickerPreviewMaxScroll} from './file-picker-surface';
import {calculateHooksDetailMaxScroll, hooksPageDetailLayout, projectHooksCommandRows} from './hooks-surface';
import {memoryPageDetailWindowSize, projectMemoryDetailRows} from './memory-surface';
import {calculatePageColumns} from './page-columns';
import {calculateResumePreviewMaxScroll, projectResumePreviewRows, resumePagePreviewWidth} from './resume-surface/preview';
import {calculateResumePanelPreviewMaxScroll} from './resume-surface/renderer';
import {calculateStatusNavigation} from './status-surface';
import {isPermissionReaderSurface, projectPermissionReaderRows} from './choice-surface/reader';
import {safeRenderWidth} from '../layout';
import {resolveUsagePageWindows} from './usage-surface/page-windows';
import {calculateUsageNavigation} from './usage-surface/renderer';
import {projectSystemPromptRead, projectSystemPromptReadPage} from './system-prompt-surface';
import {clampIndex} from './window';

import type {CommandSurface, SurfaceScrollDomain, SurfaceScrollMetrics, SurfaceViewport} from '../../types/command';
import type {TuiTheme} from '../../config/theme-config';

type SurfaceMetricsOptions = {
  theme?: TuiTheme; // 需要按主题投影时传入；缺省使用默认主题。
};

/**
 * 返回当前 surface 内容区域对应的滚动域。
 * 只有需要各自保留阅读位置的 surface 才使用非 `content` 的域。
 */
function surfaceScrollDomain(surface: CommandSurface): SurfaceScrollDomain {
  if (isPermissionReaderSurface(surface)) {
    // 审批阅读模式独占一个域：返回面板后普通内容滚动不会被阅读位置污染。
    return 'preview';
  }

  if (surface.kind === 'status') {
    return surface.page;
  }

  if (surface.kind === 'config' && surface.view === 'systemPrompt') {
    return 'read';
  }

  return 'content';
}

/**
 * 返回分页列表（例如 `/usage` 的日期窗口）的一页条目数与最大窗口偏移。
 * 分页与内容滚动是两种语义：分页窗口与选中项联动，内容偏移是阅读位置。
 */
function surfacePageMetrics(surface: CommandSurface, viewport: SurfaceViewport): {pageSize: number; maxOffset: number} {
  if (surface.kind === 'usage') {
    // 页面同屏两栏：先按页面行预算算出两侧窗口，再取 surface 声明的当前活动栏。
    if (viewport.presentation === 'page') {
      const windows = resolveUsagePageWindows({
        bodyHeight: viewport.bodyHeight,
        dayCount: surface.dailyUsage.length,
        modelCount: surface.modelUsage.length,
        selectedDay: surface.dailyUsage[clampIndex(surface.selectedIndex, surface.dailyUsage.length)],
        width: viewport.width
      });
      return surface.view === 'dayModels'
        ? {pageSize: windows.modelWindowSize, maxOffset: windows.modelMaxOffset}
        : {pageSize: windows.dayWindowSize, maxOffset: windows.dayMaxOffset};
    }

    const navigation = calculateUsageNavigation(surface, viewport.width, viewport.bodyHeight);
    return {pageSize: Math.max(1, navigation.windowSize), maxOffset: navigation.maxOffset};
  }

  return {pageSize: 1, maxOffset: 0};
}

/**
 * 返回当前 surface 内容区域的最大滚动偏移与一屏行数。
 * 不支持内容滚动的 surface 返回零值，调用方无需按 kind 分支。
 */
function surfaceScrollMetrics(surface: CommandSurface, viewport: SurfaceViewport, options: SurfaceMetricsOptions = {}): SurfaceScrollMetrics {
  const maxLines = viewport.bodyHeight;
  const width = viewport.width;
  const theme = options.theme;
  const domain = surfaceScrollDomain(surface);

  if (isPermissionReaderSurface(surface)) {
    // 上界与阅读页/阅读卡片共用同一份折行投影与正文窗口行数，末行必然可见。
    const rows = projectPermissionReaderRows(surface, width, viewport.presentation === 'page' ? 'page' : 'surface');
    const windowSize = Math.max(1, maxLines);
    return {domain, maxScroll: Math.max(0, rows.length - windowSize), windowSize};
  }

  if (surface.kind === 'diff') {
    // unified / split 的行数不同：上界必须与当前视图模式和呈现方式使用同一份投影。
    const maxScroll = viewport.presentation === 'page'
      ? calculateDiffPageDetailMaxScroll(surface, width, maxLines, viewport.diffView)
      : calculateDiffDetailMaxScroll(surface, width, maxLines, viewport.diffView);
    return {domain, maxScroll, windowSize: Math.max(1, maxLines)};
  }

  if (surface.kind === 'copy') {
    // 页面与面板的预览列宽、主体高度不同：上界必须按当前呈现方式各取同一份推导。
    const maxScroll = viewport.presentation === 'page'
      ? calculateCopyPagePreviewMaxScroll(surface, width, maxLines)
      : calculateCopyPreviewMaxScroll(surface, width, maxLines);
    return {domain, maxScroll, windowSize: Math.max(1, maxLines)};
  }

  if (surface.kind === 'resume') {
    if (viewport.presentation === 'page') {
      // 页面：折行投影 + 页面主体高度，两者与渲染器共用同一份推导。
      const records = (surface.previewStatus || 'ready') === 'ready' ? surface.previewRecords : [];
      const rows = projectResumePreviewRows(records, {width: resumePagePreviewWidth(width), mode: 'wrapped'}).length;
      return {domain, maxScroll: calculateResumePreviewMaxScroll(rows, maxLines), windowSize: Math.max(1, maxLines)};
    }

    const maxScroll = calculateResumePanelPreviewMaxScroll(surface, width, maxLines);
    return {domain, maxScroll, windowSize: Math.max(1, maxLines)};
  }

  if (surface.kind === 'file_picker') {
    // 页面按页面列宽与主体高度取上界，面板沿用 box 宽度与面板主体高度。
    const maxScroll = viewport.presentation === 'page'
      ? calculateFilePickerPagePreviewMaxScroll(surface, width, maxLines, theme)
      : calculateFilePickerPreviewMaxScroll(surface, width, maxLines, theme);
    return {domain, maxScroll, windowSize: Math.max(1, maxLines)};
  }

  if (surface.kind === 'hooks') {
    // 页面与面板的正文宽度、主体高度不同：上界必须按呈现方式各取同一份折行投影与窗口行数。
    if (viewport.presentation === 'page') {
      const entry = surface.entries[clampIndex(surface.entryIndex, surface.entries.length)];

      if (surface.mode !== 'entryDetail' || !entry || surface.editTarget === 'command') {
        return {domain, maxScroll: 0, windowSize: 1};
      }

      const windowSize = hooksPageDetailLayout(maxLines).commandRows;
      const rows = projectHooksCommandRows(entry.command, calculatePageColumns(width).contentWidth);
      return {domain, maxScroll: Math.max(0, rows.length - windowSize), windowSize};
    }

    const maxScroll = calculateHooksDetailMaxScroll(surface, width, maxLines);
    return {domain, maxScroll, windowSize: Math.max(1, maxLines)};
  }

  if (surface.kind === 'memory') {
    // 只有整屏页面的详情层支持正文滚动；offset 来自视图端口，上界与页面投影同源。
    if (viewport.presentation !== 'page' || surface.detailContent === undefined) {
      return {domain, maxScroll: 0, windowSize: 1};
    }

    const windowSize = memoryPageDetailWindowSize(surface, maxLines);
    const rows = projectMemoryDetailRows(surface.detailContent, calculatePageColumns(width).contentWidth);
    return {domain, maxScroll: Math.max(0, rows.length - windowSize), windowSize};
  }

  if (surface.kind === 'status') {
    const navigation = calculateStatusNavigation(surface, width, maxLines);
    return {domain, ...navigation};
  }

  if (surface.kind === 'config' && surface.view === 'systemPrompt') {
    // 页面与面板的正文宽度、可见行数不同：上界必须按当前呈现方式使用同一份投影。
    const projection = viewport.presentation === 'page'
      ? projectSystemPromptReadPage({
          safeColumns: safeRenderWidth(width),
          bodyHeight: maxLines,
          content: surface.state.baseContent,
          offset: 0
        })
      : projectSystemPromptRead({
          columns: width,
          content: surface.state.baseContent,
          maxLines,
          offset: 0
        });
    return {domain, maxScroll: projection.maxScroll, windowSize: Math.max(1, projection.viewport)};
  }

  return {domain, maxScroll: 0, windowSize: 1};
}

export {
  surfacePageMetrics,
  surfaceScrollDomain,
  surfaceScrollMetrics
};

export type {
  SurfaceMetricsOptions
};
