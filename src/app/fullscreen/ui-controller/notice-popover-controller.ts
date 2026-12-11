import type {NoticeLevel, TransientNotice} from '../../../types/notice';
import type {NoticePopoverSnapshot} from '../../../types/fullscreen-popover';
import type {PointerClickTarget} from '../../../types/pointer';
import type {UiController} from '../../ui-controller/ui-controller';

// 驻留时长按语义等级取值：成功/信息类的价值只在那几秒内，警告与错误需要更长时间被看到。
const NOTICE_DURATION_MS: Record<NoticeLevel, number> = {
  success: 2800,
  info: 3200,
  warning: 6200,
  error: 8000
};

type NoticePopoverControllerOptions = {
  getSessionGeneration: () => number; // 当前逻辑会话代次；切换会话后旧通知不再有效。
  onChange: () => void; // 新通知、到期后请求一次重绘，不写终端。
};

type NoticePopoverState = {
  instance: number; // 区分单槽中被替换的不同通知。
  snapshot: NoticePopoverSnapshot; // 当前通知的绘制内容。
};

/**
 * 瞬时通知的单槽状态与驻留计时。
 *
 * 不持有定时器：等待时长由组合根的 activity tick 推进，仅实际绘制当前通知时递减。
 * 控制器不消费键盘，也不持有终端坐标。
 */
class NoticePopoverController implements UiController<NoticePopoverState> {
  readonly id = 'notice-popover';
  private readonly options: NoticePopoverControllerOptions;
  private active: {
    notice: TransientNotice; // 单槽中当前通知的内容。
    remainingMs: number; // 尚需实际呈现的时长。
    instance: number; // 本控制器内单调递增的通知代次。
    sessionGeneration: number; // 创建通知时所属的逻辑会话。
  } | null = null;
  private nextInstance = 0;

  constructor(options: NoticePopoverControllerOptions) {
    this.options = options;
  }

  /** 替换当前通知并重置剩余时长；同一时刻只保留一条。 */
  show(notice: TransientNotice): void {
    this.active = {
      notice: {...notice},
      remainingMs: NOTICE_DURATION_MS[notice.level],
      instance: ++this.nextInstance,
      sessionGeneration: this.options.getSessionGeneration()
    };
    this.options.onChange();
  }

  /** 只关闭指定代次的当前通知，避免旧帧点击关闭替换后的新通知。 */
  close(instance: number): void {
    if (!this.current() || this.active?.instance !== instance) return;
    this.active = null;
    this.options.onChange();
  }

  /** 关闭命中的通知实例；配置、活动标签和绘制帧由路由边界验证。 */
  handlePointer(target: PointerClickTarget, phase: 'hover' | 'activate'): void {
    if (phase === 'activate' && target.kind === 'notice') this.close(target.instance);
  }

  /**
   * 推进驻留计时；只有当前可见时才递减。
   * 返回是否因到期而清除通知——调用方据此触发一次重绘，不做周期重绘。
   */
  tick(elapsedMs: number, visible: boolean): boolean {
    const active = this.current();
    if (!active || !visible) {
      return false;
    }

    active.remainingMs -= Math.max(0, elapsedMs);

    if (active.remainingMs > 0) {
      return false;
    }

    this.active = null;
    return true;
  }

  /** 渲染层读取的最小状态；没有通知时返回 null。 */
  getView(): NoticePopoverState | null {
    const active = this.current();
    if (!active) {
      return null;
    }

    const {level, text, detail} = active.notice;
    return {
      instance: active.instance,
      snapshot: {
        kind: 'notice',
        level,
        text,
        ...(detail === undefined ? {} : {detail})
      }
    };
  }

  /** 读取单槽时淘汰属于旧逻辑会话的通知，不影响其他标签或首次落盘。 */
  private current(): typeof this.active {
    if (this.active && this.active.sessionGeneration !== this.options.getSessionGeneration()) {
      this.active = null;
    }
    return this.active;
  }
}

export {
  NoticePopoverController
};

export type {
  NoticePopoverControllerOptions
};
