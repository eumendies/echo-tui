/**
 * context 用量浮层的开关：只持有「是否打开」，内容每次从当前 provider usage 读取。
 *
 * 不缓存 usage 快照——浮层打开期间到达的新 usage 应直接反映到卡片上；usage 被清空时
 * 由 `isActive()` 惰性复位，避免「没有卡片却占着输入」或在后续回合莫名重新出现。
 */
import { INPUT_EVENTS } from '../../../input/event-types';

import type { ContextUsage } from '../../../types/agent';
import type { ContextUsagePopoverSnapshot } from '../../../types/fullscreen-popover';
import type { InputEvent } from '../../../types/input';
import type { PointerClickTarget } from '../../../types/pointer';
import type { UiInputController } from '../../ui-controller/ui-controller';

const CONTEXT_POPOVER_TITLE = '上下文占用';

type ContextPopoverOptions = {
  getUsage: () => ContextUsage | null; // 当前 provider usage 的只读副本。
  onChange: () => void; // 打开或关闭后请求一次重绘。
};

class ContextPopoverController implements UiInputController<ContextUsagePopoverSnapshot> {
  readonly id = 'context-popover';
  readonly viewKind = 'popover';
  private readonly options: ContextPopoverOptions;
  private opened = false;

  constructor(options: ContextPopoverOptions) {
    this.options = options;
  }

  /** 浮层是否接管输入；usage 已失效时顺手复位，避免空卡片占住输入链。 */
  isActive(): boolean {
    if (this.opened && this.options.getUsage() === null) {
      this.opened = false;
    }

    return this.opened;
  }

  /** 渲染层读取的最小状态；未打开或 usage 已失效时返回 null。 */
  getView(): ContextUsagePopoverSnapshot | null {
    const usage = this.opened ? this.options.getUsage() : null;

    return usage === null
      ? null
      : { kind: 'context-usage', title: CONTEXT_POPOVER_TITLE, usage };
  }

  /** 打开浮层；没有 provider usage 时拒绝打开，也不产生状态变化。 */
  open(): void {
    if (this.opened || this.options.getUsage() === null) {
      return;
    }

    this.opened = true;
    this.options.onChange();
  }

  /** 关闭浮层；不带提交语义。 */
  close(): void {
    if (!this.opened) {
      return;
    }

    this.opened = false;
    this.options.onChange();
  }

  /** 只读卡片及遮罩共用关闭语义，不提供滚轮能力。 */
  handlePointer(target: PointerClickTarget, phase: 'hover' | 'activate'): void {
    if (phase === 'activate' && target.kind === 'popover') this.close();
  }

  /**
   * 处理键盘：`Esc` 关闭并消费；其余按键先关闭再交回下层，避免吞掉正在输入的内容。
   */
  handleEvent(event: InputEvent): boolean {
    if (!this.opened) {
      return false;
    }

    this.opened = false;
    this.options.onChange();
    return event.type === INPUT_EVENTS.ESCAPE;
  }
}

export {ContextPopoverController};

export type {ContextPopoverOptions};
