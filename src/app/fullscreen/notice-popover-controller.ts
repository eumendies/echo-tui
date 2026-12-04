import type {NoticeLevel, TransientNotice} from '../../types/notice';
import type {ActiveFullscreenPopover} from '../../types/fullscreen-popover';

// 驻留时长按语义等级取值：成功/信息类的价值只在那几秒内，警告与错误需要更长时间被看到。
const NOTICE_DURATION_MS: Record<NoticeLevel, number> = {
  success: 2800,
  info: 3200,
  warning: 6200,
  error: 8000
};

const NOTICE_OWNER = 'notice-popover';

type NoticePopoverControllerOptions = {
  onChange: () => void; // 新通知、到期后请求一次重绘，不写终端。
};

/**
 * 瞬时通知的单槽状态与驻留计时。
 *
 * 不持有定时器：等待时长由组合根的 activity tick 推进，`visible` 为 false（存在接管输入的
 * 消费者）时冻结，避免通知在用户看不见的时候过期。本控制器不消费输入、不产出指针区域。
 */
class NoticePopoverController {
  private readonly options: NoticePopoverControllerOptions;
  private active: {notice: TransientNotice; remainingMs: number} | null = null;

  constructor(options: NoticePopoverControllerOptions) {
    this.options = options;
  }

  /** 替换当前通知并重置剩余时长；同一时刻只保留一条。 */
  show(notice: TransientNotice): void {
    this.active = {notice: {...notice}, remainingMs: NOTICE_DURATION_MS[notice.level]};
    this.options.onChange();
  }

  /**
   * 推进驻留计时；只有当前可见时才递减。
   * 返回是否因到期而清除通知——调用方据此触发一次重绘，不做周期重绘。
   */
  tick(elapsedMs: number, visible: boolean): boolean {
    if (!this.active || !visible) {
      return false;
    }

    this.active.remainingMs -= Math.max(0, elapsedMs);

    if (this.active.remainingMs > 0) {
      return false;
    }

    this.active = null;
    return true;
  }

  /** 渲染层读取的最小状态；没有通知时返回 null。 */
  getSnapshot(): ActiveFullscreenPopover | null {
    if (!this.active) {
      return null;
    }

    const {level, text, detail} = this.active.notice;
    return {
      owner: NOTICE_OWNER,
      snapshot: {
        kind: 'notice',
        level,
        text,
        ...(detail === undefined ? {} : {detail})
      }
    };
  }
}

export {
  NoticePopoverController
};

export type {
  NoticePopoverControllerOptions
};
