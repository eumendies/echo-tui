// command surface 的视图态协议：描述「现在看到哪里」，与领域事实和业务状态分离。
// 这里的类型只由 render/app 层持有，command handler 只能通过受控视图端口读写。

import type {CommandSurface} from './surface';

/**
 * command surface 中可聚焦的内容区域。
 * 两栏 surface 区分列表与内容；单栏 surface 恒为 content。
 */
export type SurfacePane = 'list' | 'content';

/** `/diff` 详情布局偏好：auto 按宽度自动，unified / split 为显式选择。 */
export type DiffViewMode = 'auto' | 'unified' | 'split';

/**
 * 渲染层消费的视图态快照。
 * 偏移可能超出当前视口上界，renderer 在投影时钳制；command 层不读这两个字段。
 */
export type SurfaceViewSnapshot = {
  focusedPane: SurfacePane; // 当前接收上下方向键的区域。
  scroll: Readonly<Record<SurfaceScrollDomain, number>>; // 各滚动域相对首行的视觉行偏移。
  diffView?: DiffViewMode; // `/diff` 的详情布局偏好；缺省按 auto，由视图层持有。
};

/**
 * 内容滚动的独立域标识。
 * 同一 surface 内需要各自保留阅读位置的区域使用不同域（例如 `/status` 的两个详情页），
 * 只有一个内容区域的 surface 统一使用 `content`。
 */
export type SurfaceScrollDomain = string;

/** 渲染层可消费的终端视口，只表达可用宽高，不暴露终端行列原始值。 */
export type SurfaceViewport = {
  width: number; // 内容可用列数。
  bodyHeight: number; // 内容区域可用行数。
  presentation?: 'surface' | 'page'; // 渲染后端选定的呈现方式；缺省按 footer surface 处理。
  diffView?: DiffViewMode; // `/diff` 的详情布局偏好；滚动上界按同一模式推导。
};

/**
 * 传给单个 surface renderer 的内容视图参数。
 * 只携带当前焦点区域与该内容域的偏移，renderer 负责按自身布局钳制。
 */
export type SurfaceContentView = {
  focusedPane: SurfacePane; // 当前焦点区域。
  scroll: number; // 当前内容域的视觉行偏移。
  diffView?: DiffViewMode; // `/diff` 的详情布局偏好；其他 surface 忽略。
};

/** 内容区域的滚动边界；windowSize 供 PageUp/PageDown 使用。 */
export type SurfaceScrollMetrics = {
  domain: SurfaceScrollDomain; // 该 surface 当前内容区域对应的滚动域。
  maxScroll: number; // 内容区域可滚动到的最大偏移。
  windowSize: number; // 内容区域一屏可显示的视觉行数。
};

/**
 * command handler 可用的受控视图端口。
 * 所有方法只表达意图并返回「是否发生变化」，不向 handler 暴露尺寸或上界数值。
 */
export type CommandViewPort = {
  focusedPane(): SurfacePane; // 返回当前焦点区域。
  focusPane(pane: SurfacePane): boolean; // 切换焦点区域，返回是否发生变化。
  contentScroll(surface: CommandSurface): number; // 返回该 surface 内容域已按当前视口钳制的偏移。
  scrollContent(surface: CommandSurface, delta: number): boolean; // 按步长滚动内容区域，返回是否发生变化。
  scrollContentByPage(surface: CommandSurface, direction: 1 | -1): boolean; // 按一屏行数滚动内容区域。
  scrollContentToEdge(surface: CommandSurface, edge: 'start' | 'end'): boolean; // 滚动内容区域到首行或末行。
  pageMetrics(surface: CommandSurface): {pageSize: number; maxOffset: number}; // 分页列表的一页条目数与最大窗口偏移。
  toggleDiffView(surface: CommandSurface): boolean; // 切换 `/diff` 详情布局偏好；不可切换时返回未变化。
  resetView(): void; // 回到初始视图态：焦点在列表、所有偏移归零。
  resetContentScroll(surface: CommandSurface): boolean; // 只重置该 surface 内容域的偏移并返回是否变化；调用方据此决定是否需要重绘。
};

/** 视图层的初始状态：焦点在列表，内容从首行开始。 */
export const DEFAULT_SURFACE_VIEW: SurfaceViewSnapshot = Object.freeze({
  focusedPane: 'list',
  scroll: {}
});
