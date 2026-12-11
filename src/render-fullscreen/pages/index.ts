/**
 * 整屏页面的渲染分派：按 surface kind 选择页面渲染器，未迁移的种类继续走共享面板渲染器。
 *
 * 阅读模式是 `choice` 的一个变体而不是独立 kind——同一个 surface 会在 footer 面板与整页
 * 之间切换，因此它进不了按 kind 枚举的分派表，但在 kind 分派之前收口，入口仍然只有这一个。
 * 呈现方式是渲染后端的决定，surface 数据与 command handler 都不携带该信息。
 */
import { surfaceScrollDomain } from '../../render/footer/surface-metrics';
import { isPermissionReaderSurface, permissionReaderBodyHeight } from '../../render/footer/choice-surface/reader';
import { renderPermissionReaderPage } from '../footer/choice-surface/permission';
import { agentsPageBodyHeight, renderAgentsPage } from './agents-page';
import { configPageBodyHeight } from './config-page';
import { copyPageBodyHeight, copyPageHasNotice } from '../../render/footer/copy-surface/preview';
import { diffPageBodyHeight, diffPageHasNotice } from '../../render/footer/diff-surface/projection';
import { resumePageBodyHeight } from '../../render/footer/resume-surface/preview';
import { filePickerPageHasNotice, filePickerPagePreviewHeight } from '../../render/footer/file-picker-surface';
import { hooksPageBodyHeight } from './hooks-page';
import { mcpPageBodyHeight } from './mcp-page';
import { memoryPageBodyHeight } from './memory-page';
import { promptsPageBodyHeight } from './prompts-page';
import { skillsPageBodyHeight } from './skills-page';
import { tasksPageBodyHeight } from './tasks-page';
import { usagePageBodyHeight } from '../../render/footer/usage-surface/page-windows';
import { renderConfigPage } from './config-page';
import { renderCopyPage } from './copy-page';
import { renderConfirmPage } from './confirm-page';
import { renderDiffPage } from './diff-page';
import { renderFilePickerPage } from './file-picker-page';
import { renderHooksPage } from './hooks-page';
import { renderMcpPage } from './mcp-page';
import { renderMemoryPage } from './memory-page';
import { renderPromptsPage } from './prompts-page';
import { renderSkillsPage } from './skills-page';
import { renderResumePage } from './resume-page';
import { renderTasksPage } from './tasks-page';
import { renderUsagePage } from './usage-page';

import type { CommandSurface, SurfaceContentView, SurfaceScrollDomain, SurfaceViewSnapshot } from '../../types/command';
import type { FooterLayout } from '../../types/render';
import type { PageSurfaceRenderOptions } from './page';

export type RenderPageSurfaceOptions = {
  width: number; // 终端列数。
  rows: number; // 终端行数；页面恒占满。
  theme: PageSurfaceRenderOptions['theme']; // 完整主题。
  view?: SurfaceViewSnapshot; // 当前 command session 的视图态。
  owner?: string | null; // 页面指针区域的归属身份；缺省表示本帧不产出可交互区域。
  hoveredRegionId?: string; // 当前帧被悬停的区域身份；页面据此高亮被悬停的行。
};

const PAGE_SURFACE_KINDS = new Set<CommandSurface['kind']>(['resume', 'confirm', 'file_picker', 'usage', 'copy', 'diff', 'config', 'agents', 'mcp', 'memory', 'skills', 'prompts', 'hooks', 'tasks']);

/** 是否已有整屏页面实现；供组合根推导页面预算与断言分派一致。 */
export function isPageSurface(kind: CommandSurface['kind']): boolean {
  return PAGE_SURFACE_KINDS.has(kind);
}

/**
 * 该 surface 是否按整屏页面呈现：kind 在分派表里，或者它是阅读模式的 `choice` 变体。
 *
 * 外壳的呈现策略与预算推导都读这一条，避免「算页面」与「画页面」各判一份。
 */
export function isPagePresentation(surface: CommandSurface): boolean {
  return isPermissionReaderSurface(surface) || isPageSurface(surface.kind);
}

/** 归一化某一滚动域的视觉行偏移；缺失或非法值按首行处理。 */
function resolveSurfaceScroll(view: SurfaceViewSnapshot | undefined, domain: SurfaceScrollDomain): number {
  return Math.max(0, Math.floor(Number(view?.scroll?.[domain]) || 0));
}

/** 页面呈现下内容区的可用行数；提示行会再让出一行，与渲染器的切片保持同源。 */
export function pageSurfaceBodyHeight(surface: CommandSurface, rows: number): number {
  // 阅读页的正文窗口 = 容器行数 - 固定外壳行，与渲染器共用同一份推导。
  if (isPermissionReaderSurface(surface)) {
    return permissionReaderBodyHeight(rows);
  }

  if (surface.kind === 'resume') {
    return resumePageBodyHeight(rows, Boolean(surface.notice));
  }

  if (surface.kind === 'file_picker') {
    // 预算与渲染共用 `filePickerPageHasNotice`：空列表时 notice 落在左栏说明里，不占正文行。
    return filePickerPagePreviewHeight(rows, filePickerPageHasNotice(surface));
  }

  if (surface.kind === 'usage') {
    // 页面主体是「表头 + 数据行」；右栏摘要与表头由同一份页面预算扣减。
    return usagePageBodyHeight(rows);
  }

  if (surface.kind === 'copy') {
    // 页面主体是预览正文；列表与预览高度不同，两者都由同一份页面行号推导。
    return copyPageBodyHeight(rows, copyPageHasNotice(surface));
  }

  if (surface.kind === 'diff') {
    // 页面主体是详情；列表与详情高度不同，详情行数还随 unified/split 变化。
    return diffPageBodyHeight(rows, diffPageHasNotice(surface));
  }

  if (surface.kind === 'config') {
    return configPageBodyHeight(rows);
  }

  if (surface.kind === 'agents') {
    // 列表层级比子层级多一行栏头下的空行，主体高度因此各减一档。
    return agentsPageBodyHeight(surface, rows);
  }

  if (surface.kind === 'mcp') {
    // 总览与清单多出栏头与栏头下的空行，主体高度因此各减一档。
    return mcpPageBodyHeight(surface, rows);
  }

  if (surface.kind === 'memory') {
    // 列表层多出栏头与栏头下的空行；详情层把正文与底部动作都算在同一份预算里。
    return memoryPageBodyHeight(surface, rows);
  }

  if (surface.kind === 'prompts') {
    // 列表层多出栏头与栏头下的空行；表单层把这些行还给字段与正文窗口。
    return promptsPageBodyHeight(surface, rows);
  }

  if (surface.kind === 'skills') {
    // 表格与预览同屏：主体高度只由页面外壳推导，与列表是否溢出无关。
    return skillsPageBodyHeight(rows);
  }

  if (surface.kind === 'hooks') {
    // 列表层多出栏头与栏头下的空行；详情层把这些行全部还给命令正文。
    return hooksPageBodyHeight(surface, rows);
  }

  if (surface.kind === 'tasks') {
    // 列表层多出栏头与栏头下的空行；详情与停止确认共用同一份单栏预算。
    return tasksPageBodyHeight(surface, rows);
  }

  // 确认页既不滚动也不分页，可用高度只用于端口类型完整；给整屏高度，避免再引入一个魔法数。
  return Math.max(1, rows);
}

/** 渲染页面；没有页面实现时返回 null，由调用方回落到面板渲染器。 */
export function renderPageSurface(surface: CommandSurface, options: RenderPageSurfaceOptions): FooterLayout | null {
  // 阅读模式的偏移落在 preview 域，其余页面按各自的内容域取；两者都在这里归一化。
  if (isPermissionReaderSurface(surface)) {
    return renderPermissionReaderPage(surface, {
      width: options.width,
      rows: options.rows,
      theme: options.theme,
      scroll: resolveSurfaceScroll(options.view, 'preview')
    });
  }

  const domain = surfaceScrollDomain(surface);
  const view: SurfaceContentView = {
    focusedPane: options.view?.focusedPane || 'list',
    scroll: resolveSurfaceScroll(options.view, domain),
    diffView: options.view?.diffView
  };
  const renderOptions: PageSurfaceRenderOptions = {
    width: options.width,
    rows: options.rows,
    theme: options.theme,
    view,
    owner: options.owner ?? null,
    ...(options.hoveredRegionId ? {hoveredRegionId: options.hoveredRegionId} : {})
  };

  switch (surface.kind) {
    case 'resume':
      return renderResumePage(surface, renderOptions);
    case 'confirm':
      return renderConfirmPage(surface, renderOptions);
    case 'file_picker':
      return renderFilePickerPage(surface, renderOptions);
    case 'usage':
      return renderUsagePage(surface, renderOptions);
    case 'copy':
      return renderCopyPage(surface, renderOptions);
    case 'diff':
      return renderDiffPage(surface, renderOptions);
    case 'config':
      return renderConfigPage(surface, renderOptions);
    case 'agents':
      return renderAgentsPage(surface, renderOptions);
    case 'mcp':
      return renderMcpPage(surface, renderOptions);
    case 'memory':
      return renderMemoryPage(surface, renderOptions);
    case 'prompts':
      return renderPromptsPage(surface, renderOptions);
    case 'skills':
      return renderSkillsPage(surface, renderOptions);
    case 'hooks':
      return renderHooksPage(surface, renderOptions);
    case 'tasks':
      return renderTasksPage(surface, renderOptions);
    default:
      return null;
  }
}
