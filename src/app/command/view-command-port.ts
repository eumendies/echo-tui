// command handler 的受控视图端口装配。
// 端口内部读取终端尺寸并钳制偏移，handler 只得到「是否发生变化」。

import {calculateCommandSurfaceMaxLines} from '../../render/footer';
import {diffPageDetailWidth, diffPanelDetailWidth, resolveDiffLayout} from '../../render/footer/diff-surface/projection';
import {surfacePageMetrics, surfaceScrollDomain, surfaceScrollMetrics as sharedSurfaceScrollMetrics} from '../../render/footer/surface-metrics';
import {resolveSelectionIndex} from '../../types/command';

import type {SurfaceViewStore} from './surface-view-store';
import type {AppContext} from '../state/app-context';
import type {CommandSurface, CommandViewPort, SurfaceScrollMetrics, SurfaceViewport} from '../../types/command';
import type {TuiTheme} from '../../config/theme-config';

type ViewCommandPortOptions = {
  appContext: Pick<AppContext, 'renderContext'>; // 终端尺寸的唯一读取来源。
  surfaceBodyHeight?: (rows: number, surface: CommandSurface) => number; // 内容区可用高度推导；按呈现方式区分。
  surfacePresentation?: (surface: CommandSurface) => 'surface' | 'page'; // 该 surface 在当前后端以 page 还是 footer surface 呈现。
  surfaceScrollMetrics?: (surface: CommandSurface, viewport: SurfaceViewport, options?: {theme?: TuiTheme}) => SurfaceScrollMetrics; // 后端专属滚动上界；缺省使用共享实现。
  store: SurfaceViewStore; // 视图态持有者；与渲染读取的是同一实例。
};

/**
 * 创建受控视图端口：所有尺寸与上界计算都留在这里，handler 只表达意图。
 */
function createViewCommandPort(options: ViewCommandPortOptions): CommandViewPort {
  const {appContext, store} = options;
  // 全屏后端的 footer 预算更小，端口必须与 renderer 用同一份推导，否则 surface 末行滚不到。
  const surfaceBodyHeight = options.surfaceBodyHeight ?? ((rows: number) => calculateCommandSurfaceMaxLines(rows));
  const surfacePresentation = options.surfacePresentation ?? (() => 'surface' as const);
  const calculateScrollMetrics = options.surfaceScrollMetrics ?? sharedSurfaceScrollMetrics;

  /** 读取当前终端对应的内容视口。 */
  function viewport(surface: CommandSurface): SurfaceViewport {
    const size = appContext.renderContext.terminal.getSize();
    return {
      width: size.columns,
      bodyHeight: surfaceBodyHeight(size.rows, surface),
      presentation: surfacePresentation(surface),
      diffView: store.diffView()
    };
  }

  /** 按当前视口计算指定 surface 的滚动边界。 */
  function metrics(surface: CommandSurface): SurfaceScrollMetrics {
    return calculateScrollMetrics(surface, viewport(surface), {theme: appContext.renderContext.theme});
  }

  return {
    focusedPane() {
      return store.focusedPane();
    },

    focusPane(pane) {
      return store.focusPane(pane);
    },

    contentScroll(surface) {
      const {domain, maxScroll} = metrics(surface);
      return Math.min(store.scrollOf(domain), maxScroll);
    },

    scrollContent(surface, delta) {
      const {domain, maxScroll} = metrics(surface);
      const stored = store.scrollOf(domain);
      // 历史路径可能留下超出视口的偏移：先按可见边界静默收敛，收敛本身不算用户可见变化。
      const current = Math.min(stored, maxScroll);
      if (stored !== current) store.setScroll(domain, current);
      const next = Math.min(Math.max(0, current + delta), maxScroll);
      return next === current ? false : store.setScroll(domain, next);
    },

    scrollContentByPage(surface, direction) {
      const {windowSize} = metrics(surface);
      return this.scrollContent(surface, direction * Math.max(1, windowSize));
    },

    scrollContentToEdge(surface, edge) {
      const {domain, maxScroll} = metrics(surface);
      return store.setScroll(domain, edge === 'start' ? 0 : maxScroll);
    },

    pageMetrics(surface) {
      return surfacePageMetrics(surface, viewport(surface));
    },

    toggleDiffView(surface) {
      if (surface.kind !== 'diff' || surface.files.length === 0) {
        return false;
      }

      const size = appContext.renderContext.terminal.getSize();
      const detailWidth = surfacePresentation(surface) === 'page'
        ? diffPageDetailWidth(size.columns)
        : diffPanelDetailWidth(surface, size.columns);
      const selectedIndex = resolveSelectionIndex(surface.files, (file) => file.path, surface.selectedId);
      const layout = resolveDiffLayout(surface.files[selectedIndex], detailWidth, store.diffView());

      if (!layout.canSwitch) {
        return false;
      }

      return store.setDiffView(layout.split ? 'unified' : 'split');
    },

    resetView() {
      store.reset();
    },

    resetContentScroll(surface) {
      // 返回是否真的清掉了偏移：只改视图状态时不产生 session 更新，调用方需要据此主动重绘。
      return store.resetDomain(surfaceScrollDomain(surface));
    }
  };
}

export {
  createViewCommandPort
};

export type {
  ViewCommandPortOptions
};
