/**
 * 会话切换浮层的状态与输入：只持有候选、焦点与提交意图。
 *
 * 候选由组合根提供的端口在打开时读取一次；会话加载、新建与整屏重建也属于组合根，
 * 控制器不读盘、不渲染、不感知 terminal 尺寸。列表可见行数由渲染器按终端高度决定，
 * 因此这里不提供按屏翻页，只用方向键与首尾跳转。
 */
import { INPUT_EVENTS } from '../../../input/event-types';

import type { ListPopoverItem, ListPopoverSnapshot } from '../../../types/fullscreen-popover';
import type { InputEvent, MouseWheelDirection } from '../../../types/input';
import type { PointerClickTarget, PointerWheelTarget } from '../../../types/pointer';
import type { UiInputController } from '../../ui-controller/ui-controller';

type SessionPickerCandidate = {
  sessionId: string; // 提交时使用的稳定标识。
  title: string; // 候选会话标题，直接作为列表主文本。
  updatedAt: string; // 持久化更新时间，格式化为右栏次要信息。
};

/** 列表行：固定的新建动作行与会话行共用同一份下标，快照按行序 1:1 投影。 */
type SessionPickerRow =
  | { kind: 'new' } // 顶部动作行，不对应任何会话身份，提交即开启新会话。
  | { kind: 'session'; candidate: SessionPickerCandidate }; // 历史会话行，提交即切换。

type SessionPickerOptions = {
  candidates: () => SessionPickerCandidate[]; // 打开时读取一次当前 cwd 的候选，顺序由数据源决定。
  currentSessionId: () => string | null; // 标记「当前」会话；新会话尚未落盘时为 null。
  onSwitch: (sessionId: string) => void; // 提交意图；加载事务由组合根执行。
  onNewSession: () => void; // 动作行提交意图；清空与建新会话事务由组合根执行。
  onChange: () => void; // 状态变化后请求一次重绘。
};

const CURRENT_BADGE = '当前';
const NEW_SESSION_LABEL = '＋ 新建会话';

class SessionPickerController implements UiInputController<ListPopoverSnapshot> {
  readonly id = 'session-picker';
  readonly viewKind = 'popover';
  private readonly options: SessionPickerOptions;
  private rows: SessionPickerRow[] = [];
  private selectedIndex = 0;
  private opened = false;

  constructor(options: SessionPickerOptions) {
    this.options = options;
  }

  /** 浮层是否打开；用于输入消费者优先级判定。 */
  isActive(): boolean {
    return this.opened;
  }

  /** 渲染层读取的最小状态；未打开时返回 null。 */
  getView(): ListPopoverSnapshot | null {
    if (!this.opened) {
      return null;
    }

    const currentSessionId = this.options.currentSessionId();

    return {
      kind: 'list-picker',
      title: '切换会话',
      items: this.rows.map((row) => row.kind === 'new'
        ? {label: NEW_SESSION_LABEL}
        : createSessionItem(row.candidate, currentSessionId)),
      selectedIndex: this.selectedIndex
    };
  }

  /**
   * 打开浮层：动作行恒在首位，因此空候选也照常打开。
   * 焦点落在当前会话所在行，当前会话不在候选时落在首个会话行。
   */
  open(): void {
    const candidates = this.options.candidates();
    const currentIndex = candidates.findIndex((item) => item.sessionId === this.options.currentSessionId());

    this.rows = [{kind: 'new'}, ...candidates.map((candidate) => ({kind: 'session' as const, candidate}))];
    // 动作行占首位，当前会话下标整体后移一位；没有当前会话时落在首个会话行。
    this.selectedIndex = currentIndex >= 0 ? currentIndex + 1 : Math.min(1, this.rows.length - 1);
    this.opened = true;
    this.options.onChange();
  }

  /** 关闭浮层；不带提交语义。 */
  close(): void {
    if (!this.opened) {
      return;
    }

    this.opened = false;
    this.rows = [];
    this.selectedIndex = 0;
    this.options.onChange();
  }

  /** 鼠标点击某一项：先同步焦点再提交，避免状态与视觉错位。 */
  activate(index: number): void {
    if (!this.opened || index < 0 || index >= this.rows.length) {
      return;
    }

    this.selectedIndex = index;
    this.commit();
  }

  /** 命中浮层后按关闭遮罩或列表项执行；身份与当前 winner 已由路由校验。 */
  handlePointer(target: PointerClickTarget, phase: 'hover' | 'activate'): void {
    if (phase !== 'activate' || target.kind !== 'popover') return;
    if (target.action === 'dismiss') this.close();
    else this.activate(target.index);
  }

  /** 浮层滚轮与方向键共用一项的移动步长，只移动焦点，不提交。 */
  handleWheel(target: PointerWheelTarget, direction: MouseWheelDirection): void {
    if (target.pane === 'popover' && this.opened) {
      this.move(direction === 'up' ? -1 : 1);
    }
  }

  /**
   * 处理键盘：方向键移动焦点、Home/End 跳首尾、回车提交、Esc 关闭；
   * 其余按键先关闭再交回下层，避免「打字打到一半变成浮层操作」。
   */
  handleEvent(event: InputEvent): boolean {
    if (!this.opened) {
      return false;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.move(event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1);
      return true;
    }

    if (event.type === INPUT_EVENTS.MOVE_HOME || event.type === INPUT_EVENTS.MOVE_END) {
      this.select(event.type === INPUT_EVENTS.MOVE_HOME ? 0 : this.rows.length - 1);
      return true;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.commit();
      return true;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.close();
      return true;
    }

    // 退出键先收起浮层，但仍放行给下层消费者。
    this.close();
    return false;
  }

  private move(delta: number): void {
    this.select(this.selectedIndex + delta);
  }

  private select(index: number): void {
    const next = Math.max(0, Math.min(index, this.rows.length - 1));

    if (next === this.selectedIndex) {
      return;
    }

    this.selectedIndex = next;
    this.options.onChange();
  }

  private commit(): void {
    const row = this.rows[this.selectedIndex];

    if (!row) {
      return;
    }

    // 先关浮层再提交：加载失败时界面已回到普通输入态，只留一条提示。
    this.close();

    if (row.kind === 'new') {
      this.options.onNewSession();
      return;
    }

    this.options.onSwitch(row.candidate.sessionId);
  }
}

/** 会话行快照：更新时间无效时省略右栏，当前会话追加徽标。 */
function createSessionItem(candidate: SessionPickerCandidate, currentSessionId: string | null): ListPopoverItem {
  const meta = formatSessionTime(candidate.updatedAt);

  return {
    label: candidate.title,
    ...(meta === '' ? {} : {meta}),
    ...(candidate.sessionId === currentSessionId ? {badge: CURRENT_BADGE} : {})
  };
}

/**
 * 列表右栏的更新时间：只保留到分钟，避免在窄浮层里被截断。
 * 无效持久化值返回空串，由渲染层省略该列而不是显示占位噪声。
 */
function formatSessionTime(updatedAt: string): string {
  const date = new Date(updatedAt);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');

  return `${month}-${day} ${hour}:${minute}`;
}

export {SessionPickerController};
export type {SessionPickerCandidate, SessionPickerOptions};
