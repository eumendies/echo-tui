import {INPUT_EVENTS} from '../../input/event-types';
import {createPointerRegionKey} from '../../render/pointer-frame';

import type {TerminalController} from '../../types/app';
import type {InputEvent, MouseWheelDirection} from '../../types/input';
import type {PointerDragPhase, PointerFrame, PointerHandlerResult, PointerRegion, PointerRegionHover, PointerSpace} from '../../types/pointer';
import type {PointerHandlerRegistry} from './handler-registry';

type PointerRouterOptions = {
  registry: PointerHandlerRegistry; // owner → 处理器的解析来源。
  requestRender?: () => void; // highlight hover 变化时请求一次重绘；其他语义不触发。
  terminal: TerminalController; // TTY 鼠标模式与 CPR 查询的唯一能力边界。
};

type PointerCalibration = {
  version: number; // 已被 CPR 确认的 frame 版本。
  footerTopRow: number; // footer 首行的屏幕绝对 1-based 行。
};

const CURSOR_POSITION_TIMEOUT_MS = 300;

/**
 * 指针路由层：把鼠标坐标命中到当前帧的区域，再按 owner 派发给注册表。
 *
 * 只做机械工作——坐标归一、版本校验、命中、hover 去重、鼠标报告模式决策；
 * 不解释任何业务语义，也不持有业务状态。
 */
class PointerRouter {
  private readonly registry: PointerHandlerRegistry;
  private readonly requestRender: (() => void) | undefined;
  private readonly terminal: TerminalController;
  private interactive = false;
  private frame: PointerFrame | null = null;
  private calibration: PointerCalibration | null = null;
  private pendingCalibrationVersion: number | null = null;
  private calibrationTimeout: NodeJS.Timeout | null = null;
  private hoveredKey: string | null = null;
  private hoveredSemantics: PointerRegionHover | null = null;
  private dragOwner: string | null = null;

  constructor(options: PointerRouterOptions) {
    this.registry = options.registry;
    this.requestRender = options.requestRender;
    this.terminal = options.terminal;
  }

  /** 当前 hover 的区域身份；渲染层据此给自绘控件加高亮。 */
  hoveredRegionKey(): string | null {
    return this.hoveredKey;
  }

  /**
   * 接收已成功写入终端的帧投影：先同步鼠标模式和坐标校准，再清理已消失区域的 hover。
   * 清理高亮可同步重绘；只有仍是当前帧时，才为缺失的 footer 原点请求 CPR。
   */
  update(frame: PointerFrame): void {
    const mode = this.resolveTrackingMode(frame);
    this.interactive = mode !== 'off';
    this.terminal.setMouseTracking(mode);

    if (!this.interactive) {
      this.clearCurrentFrame();
      this.cancelPendingCalibration();
      return;
    }

    this.frame = frame;
    if (frame.footerTopRow !== undefined) {
      // fullscreen 每帧都给出 footer 的屏幕绝对首行，无需 CPR 校准。
      this.calibration = {version: frame.version, footerTopRow: frame.footerTopRow};
      this.cancelPendingCalibration();
    } else if (frame.footerTopStable && this.calibration) {
      // 原位 footer 重绘不改变物理原点，复用已确认坐标但绑定新 frame。
      this.calibration = {...this.calibration, version: frame.version};
    } else {
      this.calibration = null;
    }

    if (this.hoveredKey !== null && !frameHasRegionKey(frame, this.hoveredKey)) {
      this.clearHover();
    }

    if (!this.calibration) {
      this.requestCalibration();
    }
  }

  /** 关闭鼠标模式并丢弃所有可能对应旧帧的定位与 hover 状态。 */
  dispose(): void {
    this.terminal.setMouseTracking('off');
    this.interactive = false;
    this.clearCurrentFrame();
    this.cancelPendingCalibration();
  }

  /**
   * 消费 parser 产生的 CPR 与鼠标事件；返回 true 表示该终端控制事件不应继续污染普通输入路由。
   */
  handleEvent(event: InputEvent): boolean {
    if (event.type === INPUT_EVENTS.CURSOR_POSITION) {
      this.acceptCursorPosition(event.row, event.column);
      return true;
    }

    if (event.type === INPUT_EVENTS.MOUSE_WHEEL) {
      // 鼠标报告不带来源帧：只要当前帧存在就按当前帧区域命中，footer 坐标另需匹配校准。
      const frame = this.frame;
      if (!frame) {
        return true;
      }

      // footer 滚轮区域优先：右栏预览的既有语义不能被会话窗口抢走。
      const region = this.findRegion(frame.regions, 'wheel', 'footer', this.footerRowOf(frame, event.row), event.column)
        || this.findRegion(frame.regions, 'wheel', 'screen', event.row, event.column);
      if (region) {
        this.routeWheel(region, event.direction);
      }
      return true;
    }

    if (event.type !== INPUT_EVENTS.MOUSE) {
      return false;
    }

    // ----------------------------
    // 处理鼠标拖拽
    // ----------------------------
    const frame = this.frame;
    if (!frame) {
      return true;
    }

    // 拖拽中忽略按钮判定、修饰键与命中：坐标可能已经离开窗口，
    // 选区要继续跟随手指，不能因为一次越界就中断。
    if (this.dragOwner !== null) {
      if (event.phase !== 'down') {
        this.routeSelection(this.dragOwner, event.phase === 'up' ? 'end' : 'move', event.row, event.column);
        if (event.phase === 'up') {
          this.dragOwner = null;
        }
        return true;
      }

      // 上一次释放被终端吞掉时，新的按下必须重新开始一次选区。
      this.dragOwner = null;
    }

    // SGR 无按键移动用 button=other 报告；仅允许无按键 hover、左键拖动与左键按下。
    const acceptedButton = event.phase === 'move'
      ? event.button === 'other' || event.button === 'left'
      : event.button === 'left';
    if (!acceptedButton || event.shift || event.alt || event.ctrl) {
      return true;
    }

    // 屏幕绝对区域直接使用终端坐标；footer 区域需要与当前帧匹配的校准。
    const region = this.findRegion(frame.regions, 'click', 'screen', event.row, event.column)
      || this.findRegion(frame.regions, 'click', 'footer', this.footerRowOf(frame, event.row), event.column);

    if (!region) {
      this.clearHover();
      return true;
    }

    const key = createPointerRegionKey(region);
    if (event.phase === 'move') {
      if (key === this.hoveredKey) {
        return true;
      }
      this.setHover(region, key, true);
      return true;
    }

    if (event.phase === 'down') {
      if (region.target.kind === 'transcript' && region.target.action === 'select') {
        // 按下即建立锚点：拖选不派发 activate，避免窗口内控件语义被拖拽吞掉。
        this.dragOwner = region.owner;
        this.routeSelection(region.owner, 'start', event.row, event.column);
        this.clearHover();
        return true;
      }

      // 按下只同步 hover 身份，不重复派发 hover。
      this.setHover(region, key, false);
      this.routePointer(region, 'activate');
    }

    return true;
  }

  /** 消费唯一在途 CPR；旧帧的回复只会触发当前帧的下一次定位，绝不用于命中。 */
  private acceptCursorPosition(row: number, column: number): void {
    const frame = this.frame;
    const requestedVersion = this.pendingCalibrationVersion;

    if (requestedVersion === null) {
      return;
    }

    this.settlePendingCalibration();
    if (!frame || !this.interactive || frame.version !== requestedVersion) {
      this.requestCalibration();
      return;
    }

    // 光标绝对行 = footer 首行 + 光标在 footer 内的行，因此首行可由两者相减得到。
    const footerTopRow = row - frame.footerCursorRow;

    if (footerTopRow <= 0 || column !== frame.footerCursorColumn + 1) {
      return;
    }

    this.calibration = {version: frame.version, footerTopRow};
  }

  /** 串行请求一次有界 CPR；已有在途查询时等待其回复或超时，防止旧回复错配新帧。 */
  private requestCalibration(): void {
    const frame = this.frame;

    if (!this.interactive || !frame || this.pendingCalibrationVersion !== null) {
      return;
    }

    // 没有 footer 坐标区域的帧不需要 footer 原点，直接跳过定位。
    if (!frame.regions.some((region) => region.space === 'footer')) {
      return;
    }

    if (!this.terminal.requestCursorPosition()) {
      return;
    }

    const version = frame.version;
    this.pendingCalibrationVersion = version;
    this.calibrationTimeout = setTimeout(() => {
      if (this.pendingCalibrationVersion !== version) {
        return;
      }
      this.settlePendingCalibration();
      // 超时的旧帧不应阻塞已完成的新 render；只为最新帧重试一次。
      if (this.frame?.version !== version) {
        this.requestCalibration();
      }
    }, CURSOR_POSITION_TIMEOUT_MS);
  }

  /** 记录当前 hover 区域，并按声明语义决定是否派发或请求重绘。 */
  private setHover(region: Extract<PointerRegion, {kind: 'click'}>, key: string, dispatch: boolean): void {
    const semantics = region.hover || null;
    const previous = this.hoveredSemantics;
    const changed = key !== this.hoveredKey;
    this.hoveredKey = key;
    this.hoveredSemantics = semantics;

    if (dispatch && semantics === 'select') {
      this.routePointer(region, 'hover');
    }

    // highlight 只改视觉：离开或进入高亮区域都需要一次重绘，select 派发不替代这次重绘；
    // 但按下同一控件不改变外观，不重复请求重绘。
    if ((semantics === 'highlight' || previous === 'highlight') && changed) {
      this.requestRender?.();
    }
  }

  /** 清除 hover；原型态控件需要在下一帧取消高亮。 */
  private clearHover(): void {
    const wasHighlight = this.hoveredSemantics === 'highlight';
    this.hoveredKey = null;
    this.hoveredSemantics = null;
    if (wasHighlight) {
      this.requestRender?.();
    }
  }

  /** 派发点击或 hover；异步结果不阻塞终端协议输入，失败也不影响后续事件。 */
  private routePointer(region: Extract<PointerRegion, {kind: 'click'}>, phase: 'hover' | 'activate'): void {
    const handler = this.registry.resolve(region.owner);
    if (!handler?.handlePointer) {
      return;
    }

    settleAsync(handler.handlePointer(region.target, phase));
  }

  /** 派发滚轮；离开列表后重置 hover，返回原 surface 时仍可重新聚焦。 */
  private routeWheel(region: Extract<PointerRegion, {kind: 'wheel'}>, direction: MouseWheelDirection): void {
    const handler = this.registry.resolve(region.owner);
    if (!handler?.handleWheel) {
      return;
    }

    this.clearHover();
    settleAsync(handler.handleWheel(region.target, direction));
  }

  /** 派发拖拽阶段；坐标原样透传，钳制由目标自己按窗口边界处理。 */
  private routeSelection(owner: string, phase: PointerDragPhase, row: number, column: number): void {
    const handler = this.registry.resolve(owner);
    handler?.handleSelection?.(phase, {row, column});
  }

  /**
   * 把终端报告的屏幕绝对行换算成 footer 相对行。
   * 校准缺失或不属于当前帧时返回 null，调用方据此让 footer 相对区域不可命中。
   */
  private footerRowOf(frame: PointerFrame, row: number): number | null {
    if (!this.calibration || this.calibration.version !== frame.version) {
      return null;
    }

    return row - this.calibration.footerTopRow;
  }

  /**
   * 在指定「种类 + 坐标空间」内查找命中区域。
   * 行坐标为 null 表示该空间当前不可命中；同级内后写者在上，因此倒序遍历。
   */
  private findRegion<K extends PointerRegion['kind']>(
    regions: PointerRegion[],
    kind: K,
    space: PointerSpace,
    row: number | null,
    column: number
  ): Extract<PointerRegion, {kind: K}> | null {
    if (row === null) {
      return null;
    }

    for (let index = regions.length - 1; index >= 0; index -= 1) {
      const region = regions[index];
      if (region.kind !== kind || region.space !== space) continue;
      if (row < region.rowStart || row > region.rowEnd) continue;
      if (column < region.columnStart || column > region.columnEnd) continue;
      if (!this.registry.resolve(region.owner)) continue;
      // 已按 kind 过滤，泛型收窄在此处成立。
      return region as Extract<PointerRegion, {kind: K}>;
    }

    return null;
  }

  /**
   * 由当前帧区域推导鼠标报告模式：
   * 存在可执行点击目标 → 含移动追踪；仅有滚轮目标 → 基础报告；都没有 → 关闭。
   */
  private resolveTrackingMode(frame: PointerFrame): 'off' | 'buttons' | 'move' {
    let hasWheel = false;

    for (const region of frame.regions) {
      const handler = this.registry.resolve(region.owner);
      if (!handler) continue;

      if (region.kind === 'wheel') {
        hasWheel ||= Boolean(handler.handleWheel);
        continue;
      }

      // 拖拽同样依赖移动上报：只用滚轮的基础报告拿不到按键期间的移动。
      if (handler.handlePointer || handler.handleSelection) {
        return 'move';
      }
    }

    return hasWheel ? 'buttons' : 'off';
  }

  /** 清空当前帧、校准与 hover 状态；调用方在关闭交互时同时取消在途 CPR。 */
  private clearCurrentFrame(): void {
    this.frame = null;
    this.calibration = null;
    this.hoveredKey = null;
    this.hoveredSemantics = null;
    this.dragOwner = null;
  }

  /** 结束当前在途 CPR 并释放 timer；仅 shutdown 或回复/超时结算调用。 */
  private settlePendingCalibration(): void {
    this.pendingCalibrationVersion = null;
    this.clearCalibrationTimeout();
  }

  /** 退出时丢弃不再会被输入控制器消费的 CPR 请求。 */
  private cancelPendingCalibration(): void {
    this.pendingCalibrationVersion = null;
    this.clearCalibrationTimeout();
  }

  private clearCalibrationTimeout(): void {
    if (this.calibrationTimeout) {
      clearTimeout(this.calibrationTimeout);
      this.calibrationTimeout = null;
    }
  }
}

function frameHasRegionKey(frame: PointerFrame, key: string): boolean {
  return frame.regions.some((region) => createPointerRegionKey(region) === key);
}

/** 指针结果不改变命中；异步拒绝在此收尾，避免影响后续终端事件。 */
function settleAsync(result: PointerHandlerResult): void {
  if (result && typeof result === 'object' && typeof result.then === 'function') {
    void result.catch(() => {});
  }
}

export {
  PointerRouter
};

export type {
  PointerRouterOptions
};
