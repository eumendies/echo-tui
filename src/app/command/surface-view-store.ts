// command surface 视图态的唯一持有者：焦点区域与内容偏移。
// 偏移不进入 command session data，也不进入 surface；session 生命周期负责重置。

import {DEFAULT_SURFACE_VIEW} from '../../types/command';

import type {DiffViewMode, SurfacePane, SurfaceScrollDomain, SurfaceViewSnapshot} from '../../types/command';

/**
 * 按当前 active command session 持有视图态。
 * 同一时刻只有一个 command session 可见，因此状态是单一快照而非 map。
 */
class SurfaceViewStore {
  private view: SurfaceViewSnapshot = {focusedPane: DEFAULT_SURFACE_VIEW.focusedPane, scroll: {}};

  /** 返回当前视图态快照，供渲染层消费；调用方只读。 */
  snapshot(): SurfaceViewSnapshot {
    return this.view;
  }

  /** 返回当前焦点区域。 */
  focusedPane(): SurfacePane {
    return this.view.focusedPane;
  }

  /** 切换焦点区域；目标与当前一致时返回 false，避免多余重绘。 */
  focusPane(pane: SurfacePane): boolean {
    if (this.view.focusedPane === pane) {
      return false;
    }

    this.view = {...this.view, focusedPane: pane};
    return true;
  }

  /** 返回 `/diff` 详情布局偏好；未设置时按 auto。 */
  diffView(): DiffViewMode {
    return this.view.diffView ?? 'auto';
  }

  /** 写入详情布局偏好；与当前值一致时返回 false。 */
  setDiffView(mode: DiffViewMode): boolean {
    if (this.diffView() === mode) {
      return false;
    }

    this.view = {...this.view, diffView: mode};
    return true;
  }

  /** 读取指定滚动域的偏移；未设置时为 0。 */
  scrollOf(domain: SurfaceScrollDomain): number {
    return this.view.scroll[domain] || 0;
  }

  /** 写入指定滚动域的偏移；与旧值一致时返回 false。 */
  setScroll(domain: SurfaceScrollDomain, offset: number): boolean {
    const normalized = Math.max(0, Math.floor(Number.isFinite(offset) ? offset : 0));

    if (normalized === this.scrollOf(domain)) {
      return false;
    }

    this.view = {...this.view, scroll: {...this.view.scroll, [domain]: normalized}};
    return true;
  }

  /** 回到初始视图态：新 command session 打开时调用。 */
  reset(): void {
    this.view = {focusedPane: DEFAULT_SURFACE_VIEW.focusedPane, scroll: {}};
  }

  /** 只把一个滚动域的偏移归零，保留当前焦点与其他域的阅读位置。 */
  resetDomain(domain: SurfaceScrollDomain): boolean {
    if (this.scrollOf(domain) === 0) {
      return false;
    }

    this.view = {...this.view, scroll: {...this.view.scroll, [domain]: 0}};
    return true;
  }
}

export {
  SurfaceViewStore
};
