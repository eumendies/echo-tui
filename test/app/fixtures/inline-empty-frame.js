/**
 * inline renderer 桩的最小帧形状。
 *
 * inline 的绘制入口每次调用都会写出一个 footer 帧，因此桩也必须返回帧而不是 null：
 * 空区域表示这一帧没有任何可交互区域。真实帧由 `src/render/app-renderer.ts` 产出。
 */
function createEmptyFooterFrame() {
  return {version: 1, footerCursorRow: 0, footerCursorColumn: 0, footerTopStable: false, regions: []};
}

module.exports = {createEmptyFooterFrame};
