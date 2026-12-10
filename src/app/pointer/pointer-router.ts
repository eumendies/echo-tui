import {INPUT_EVENTS} from '../../input/event-types';
import {createPointerRegionKey} from '../../render/pointer-frame';

import type {TerminalController} from '../../types/app';
import type {InputEvent, MouseWheelDirection} from '../../types/input';
import type {PointerFrame, PointerHandler, PointerHandlerResult, PointerRegion, PointerRegionHover, PointerSpace} from '../../types/pointer';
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

type PointerDragCapture = {
  owner: string; // 发起拖拽的区域身份；用于检测 owner 替换或区域失效。
  handler: PointerHandler; // 发起时的处理器实例；不能将旧手势交给同名新处理器。
};

const CURSOR_POSITION_TIMEOUT_MS = 300;

/**
 * 指针路由层：把鼠标坐标命中到当前帧的区域，再按 owner 派发给注册表。
 *
 * 负责坐标归一、命中、hover、鼠标报告模式和会话选区拖拽的捕获与派发；
 * 选区范围、文本复制和边缘滚动由目标处理器管理。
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
  // 当前 hover 身份是否已真正派发过；跨帧重定位记下的身份不算，需等指针移动补派发。
  private hoveredDispatched = false;
  private lastPointer: {row: number; column: number} | null = null;
  private drag: PointerDragCapture | null = null;
  private disposed = false;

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
   * 接收已成功写入终端的帧投影：取消失效拖选，同步鼠标模式与坐标校准，并清理消失区域的 hover。
   * 取消或清理高亮可同步重绘；重入后不能以旧帧覆盖新帧，footer 原点只为当前帧请求 CPR。
   */
  update(frame: PointerFrame): void {
    if (this.disposed) return;

    const previousFrame = this.frame;
    if (this.drag && (this.registry.resolve(this.drag.owner) !== this.drag.handler || !frameHasDragOwner(frame, this.drag.owner))) {
      this.cancelDrag();
      // 取消处理器可能同步绘制新帧；不能让旧的 update 覆盖那一帧。
      if (this.frame !== previousFrame || this.disposed) return;
    }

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

    // 列表行会随选中项平移：只认元素身份会让高亮跟着实体走，因此按最后一次坐标重新命中。
    this.refreshHoverFromPointer();

    if (!this.calibration) {
      this.requestCalibration();
    }
  }

  /** 取消在途拖选并关闭鼠标模式，丢弃旧帧的定位与 hover；退出后不再接受新帧。 */
  dispose(): void {
    this.disposed = true;
    this.cancelDrag();
    this.terminal.setMouseTracking('off');
    this.interactive = false;
    this.clearCurrentFrame();
    this.cancelPendingCalibration();
  }

  /** 取消在途拖选并通知发起手势的处理器；清掉捕获后才派发，避免重绘重入。 */
  cancelDrag(): boolean {
    const drag = this.drag;
    if (!drag) return false;

    this.drag = null;
    drag.handler.handleSelection?.('cancel');
    return true;
  }

  /**
   * 消费 parser 的 CPR 与鼠标事件，维护拖选捕获并恢复缺失释放；true 表示不再进入普通输入路由。
   */
  handleEvent(event: InputEvent): boolean {
    if (event.type === INPUT_EVENTS.CURSOR_POSITION) {
      this.acceptCursorPosition(event.row, event.column);
      return true;
    }

    if (event.type === INPUT_EVENTS.MOUSE_WHEEL) {
      this.lastPointer = {row: event.row, column: event.column};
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

    // 注册表可能已摘除或替换同名 owner；旧手势必须交给原处理器取消。
    if (this.drag && this.registry.resolve(this.drag.owner) !== this.drag.handler) {
      this.cancelDrag();
    }

    let frame = this.frame;
    if (!frame) {
      return true;
    }

    const drag = this.drag;
    if (drag) {
      if (event.phase === 'down') {
        // 新按下取代旧手势，取消必须先停止原选区的边缘滚动。
        this.cancelDrag();
        frame = this.frame;
        if (!frame) return true;
      } else if (event.phase === 'move' && event.button === 'none') {
        // 无按键坐标不代表释放位置；目标按自己的已记录范围收尾。
        this.drag = null;
        drag.handler.handleSelection?.('recover');
        this.resetMouseTracking();
        return true;
      } else if (event.phase === 'up' && event.button === 'left') {
        this.drag = null;
        drag.handler.handleSelection?.('end', {row: event.row, column: event.column});
        return true;
      } else if (event.phase === 'move' && event.button === 'left') {
        // 拖动时坐标可越界且修饰键可变化；目标负责窗口钳制。
        drag.handler.handleSelection?.('move', {row: event.row, column: event.column});
        return true;
      } else {
        // 其他按键的移动或释放不能结束左键手势，也不能触发普通 hover。
        return true;
      }
    }

    // 仅允许无按键 hover、左键移动与左键按下；未知按键不能伪装成 hover。
    const acceptedButton = event.phase === 'move'
      ? event.button === 'none' || event.button === 'left'
      : event.button === 'left';
    if (!acceptedButton || event.shift || event.alt || event.ctrl) {
      return true;
    }

    this.lastPointer = {row: event.row, column: event.column};

    // 屏幕绝对区域直接使用终端坐标；footer 区域需要与当前帧匹配的校准。
    const region = this.findRegion(frame.regions, 'click', 'screen', event.row, event.column)
      || this.findRegion(frame.regions, 'click', 'footer', this.footerRowOf(frame, event.row), event.column);

    if (!region) {
      this.clearHover();
      return true;
    }

    const key = createPointerRegionKey(region);
    if (event.phase === 'move') {
      // 只有上一次真实派发过同一区域才算重复；帧更新预先记下的身份仍需补派发一次。
      if (key === this.hoveredKey && this.hoveredDispatched) {
        return true;
      }
      this.setHover(region, key, true);
      return true;
    }

    if (event.phase === 'down') {
      if (region.target.kind === 'transcript' && region.target.action === 'select') {
        // 按下即建立锚点：拖选不派发 activate，避免窗口内控件语义被拖拽吞掉。
        const handler = this.registry.resolve(region.owner);
        if (!handler?.handleSelection) return true;
        const point = {row: event.row, column: event.column};
        this.drag = {owner: region.owner, handler};
        handler.handleSelection('start', point);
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
    // 校准恢复后按同一坐标重新命中：footer 高度变化曾让命中失效，鼠标不动时高亮不能一直缺席。
    this.refreshHoverFromPointer();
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
    // 只有真正派发过 hover 的身份才允许被后续移动去重；跨帧重定位只记住位置。
    this.hoveredDispatched = dispatch && semantics === 'select';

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
    this.hoveredDispatched = false;
    if (wasHighlight) {
      this.requestRender?.();
    }
  }

  /**
   * 按最后一次鼠标坐标在新帧上重新命中，只更新高亮身份、不派发处理器。
   *
   * 元素身份跨帧稳定但位置会变（列表随选中项平移），因此高亮必须跟随坐标而不是实体；
   * 滚轮清掉 hover 后也能在下一帧按指针位置恢复。
   * 这里记下的身份不带「已派发」标记：select 区域真正的 hover 仍要等指针移动时补派发，
   * 否则新帧里凭空出现的控件会被当成已经选中过。
   */
  private refreshHoverFromPointer(): void {
    const frame = this.frame;
    const pointer = this.lastPointer;

    if (!frame || !pointer) {
      this.clearHover();
      return;
    }

    const region = this.findRegion(frame.regions, 'click', 'screen', pointer.row, pointer.column)
      || this.findRegion(frame.regions, 'click', 'footer', this.footerRowOf(frame, pointer.row), pointer.column);

    if (!region) {
      this.clearHover();
      return;
    }

    this.setHover(region, createPointerRegionKey(region), false);
  }

  /** 派发点击或 hover；异步结果不阻塞终端协议输入，失败也不影响后续事件。 */
  private routePointer(region: Extract<PointerRegion, {kind: 'click'}>, phase: 'hover' | 'activate'): void {
    const handler = this.registry.resolve(region.owner);
    if (!handler?.handlePointer) {
      return;
    }

    settleAsync(handler.handlePointer(region.target, phase));
  }

  /** 派发滚轮；不清 hover——指针没动，视觉高亮应由新帧按同一坐标重新命中决定。 */
  private routeWheel(region: Extract<PointerRegion, {kind: 'wheel'}>, direction: MouseWheelDirection): void {
    const handler = this.registry.resolve(region.owner);
    if (!handler?.handleWheel) {
      return;
    }

    settleAsync(handler.handleWheel(region.target, direction));
  }

  /** 显式关闭并恢复当前帧需要的鼠标模式；退出或模式失效时不重启终端追踪。 */
  private resetMouseTracking(): void {
    if (this.disposed || this.drag || !this.interactive || !this.frame || this.resolveTrackingMode(this.frame) === 'off') return;

    this.terminal.setMouseTracking('off');
    if (this.disposed || !this.interactive || !this.frame) return;
    const mode = this.resolveTrackingMode(this.frame);
    if (mode !== 'off') this.terminal.setMouseTracking(mode);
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

  /**
   * 清空当前帧、校准、hover 与指针坐标；关闭交互期间指针可能已经移开，
   * 保留旧坐标会让重新开启后的第一帧命中到用户实际并不在的位置。
   */
  private clearCurrentFrame(): void {
    this.frame = null;
    this.calibration = null;
    this.hoveredKey = null;
    this.hoveredSemantics = null;
    this.lastPointer = null;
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

/** 判断发起选区拖拽的 owner 是否仍由当前帧发布，而不是只看同名处理器是否注册。 */
function frameHasDragOwner(frame: PointerFrame, owner: string): boolean {
  return frame.regions.some((region) => region.kind === 'click' && region.owner === owner &&
    region.target.kind === 'transcript' && region.target.action === 'select');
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
