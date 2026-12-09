/**
 * 标签栏交互控制器：把鼠标命中与标签快捷键翻译成标签生命周期动作。
 *
 * 键盘职责分三块：标签快捷键（新建、上一个、下一个、直跳、关闭当前标签）、关闭确认
 * 卡片的按键语义，以及「关闭自己打开的列表」这条取消语义。快捷键不另建标签事务，
 * 而是复用同名鼠标动作，因此首尾环绕、单标签空转、越界与浮层交互都不需要第二套规则；
 * 列表打开时除 `Esc` 与标签快捷键外的按键照常交给活动标签。
 */
import { INPUT_EVENTS } from '../../../input/event-types';
import { TAB_BAR_OWNER, parseTabHoverTarget } from '../../../input/tab-hover';

import type { InputEvent, MouseWheelDirection } from '../../../types/input';
import type { PointerClickTarget, PointerWheelTarget, TabPointerAction } from '../../../types/pointer';
import type { TabBarItem, TabOverlayRenderState } from '../../../types/tabs';
import type { UiController } from '../../ui-controller/ui-controller';

/** 关闭标签前需要确认的风险条目；null 表示可以直接关闭。 */
type TabCloseRisk = { reasons: string[] };

/** 关闭确认的按钮动作；键盘焦点与指针点击共用同一组语义。 */
type CloseConfirmAction = 'cancel-close' | 'confirm-close';

/** 一份待确认的关闭：目标标签、风险条目与当前键盘焦点。 */
type TabCloseConfirm = {
  id: string; // 目标标签身份；确认后直接交给关闭事务。
  reasons: string[]; // 风险条目；浮层逐条展示。
  focus: CloseConfirmAction; // 键盘焦点；指针悬停不改变它。
};

type TabBarControllerOptions = {
  getActiveTabId: () => string | null; // 活动标签身份；关闭按钮缺省作用于它。
  getCloseRisk: (id: string) => TabCloseRisk | null; // 关闭前判断草稿、运行、任务与等待提示。
  getItems: () => TabBarItem[]; // 实时标签投影：顺序与身份供浮层、键盘环回与滚轮夹取共用。
  getHoveredRegionId: () => string | null; // 当前指针命中身份；浮层快照不另存 hover 状态。
  onActivate: (id: string) => void; // 激活标签；由外壳切换运行时与视图。
  onClose: (id: string) => void; // 执行关闭事务；确认已在前一步完成。
  onCreate: () => void; // 新建标签。
  onFrame: () => void; // 状态变化后请求一帧重绘。
};

type TabBarController = Omit<UiController<TabOverlayRenderState>, 'handleEvent' | 'handlePointer' | 'handleWheel'> & {
  handleEvent: (event: InputEvent) => boolean; // 消费标签快捷键、关闭确认的按键与列表打开时的 `Esc`。
  handlePointer: (target: PointerClickTarget, phase: 'hover' | 'activate') => void; // 点击与 hover。
  handleWheel: (target: PointerWheelTarget, direction: MouseWheelDirection) => void; // 列表内滚轮只移动焦点。
  shimmerStep: () => number; // 当前亮带步进，交给标签栏渲染。
  tick: (running: boolean) => boolean; // 有运行中标签时推进亮带；返回是否产生了变化。
};

/**
 * 创建标签栏控制器。
 *
 * 关闭确认与溢出列表互斥：同一时刻至多一个存在，因此点击语义按
 * 「先浮层、后条带」的固定顺序分派，不需要额外的层级状态。
 */
function createTabBarController(options: TabBarControllerOptions): TabBarController {
  let listOpen = false;
  let listIndex = 0;
  let confirm: TabCloseConfirm | null = null;
  let step = 0;

  function openList(): void {
    listOpen = true;
    listIndex = Math.max(0, options.getItems().findIndex((item) => item.active));
    options.onFrame();
  }

  /** 关闭当前浮层；没有浮层时保持静默，避免多余重绘。 */
  function dismissOverlay(): void {
    if (!listOpen && confirm === null) {
      return;
    }

    listOpen = false;
    confirm = null;
    options.onFrame();
  }

  /** 关闭前先问风险：空闲标签直接关闭，其余进入确认。 */
  function requestClose(id: string): void {
    const risk = options.getCloseRisk(id);
    listOpen = false;

    if (risk === null) {
      confirm = null;
      options.onClose(id);
      return;
    }

    // 默认焦点落在「取消」：Enter 最容易被误触，而误触确认会中断正在跑的回合。
    confirm = { id, reasons: risk.reasons, focus: 'cancel-close' };
    options.onFrame();
  }

  /** 执行确认卡片上的一个按钮动作；确认后浮层立即消失。 */
  function runConfirm(action: CloseConfirmAction): void {
    if (confirm === null) {
      return;
    }

    const id = confirm.id;

    if (action === 'confirm-close') {
      confirm = null;
      options.onClose(id);
      return;
    }

    dismissOverlay();
  }

  /**
   * 关闭确认的键盘边界。
   *
   * 卡片持有键盘焦点，`Enter` 因此有了确认语义：除进程退出键以外的按键都由它消费，
   * 否则同一个 `Enter` 会同时可能是「提交 composer」。退出键返回 false，让既有退出路径执行。
   */
  function handleConfirmEvent(event: InputEvent, pending: TabCloseConfirm): boolean {
    if (event.type === INPUT_EVENTS.EXIT) {
      return false;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      dismissOverlay();
      return true;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      runConfirm(pending.focus);
      return true;
    }

    // 两个按钮之间只有「另一端」，因此 Tab、Shift+Tab 与左右方向键都归结为一次切换。
    if (event.type === INPUT_EVENTS.TAB || event.type === INPUT_EVENTS.SHIFT_TAB ||
        event.type === INPUT_EVENTS.MOVE_LEFT || event.type === INPUT_EVENTS.MOVE_RIGHT) {
      pending.focus = pending.focus === 'cancel-close' ? 'confirm-close' : 'cancel-close';
      options.onFrame();
      return true;
    }

    // 其余按键吞掉但不产生动作：composer、模式循环、中断与标签快捷键都不该在模态期间生效。
    return true;
  }

  function moveList(delta: number, length: number): void {
    const next = Math.max(0, Math.min(listIndex + delta, Math.max(0, length - 1)));

    if (next === listIndex) {
      return;
    }

    listIndex = next;
    options.onFrame();
  }

  /** 激活标签并收起自己打开的列表；键盘与点击共用这一条路径。 */
  function activateTab(id: string): void {
    listOpen = false;
    options.onActivate(id);
  }

  /** 新建标签并收起自己打开的列表；与点击新建入口同义。 */
  function createTab(): void {
    listOpen = false;
    options.onCreate();
  }

  /**
   * 把标签快捷键翻译成同名鼠标动作。
   *
   * 返回 true 表示事件已属标签语义，包含「单标签无可切换目标」与「直跳越界」这类
   * 消费但不动作的情况——它们不请求重绘，避免空闲时空转；返回 false 表示该事件
   * 不是标签快捷键，仍需交给会话输入链。
   */
  function handleShortcut(event: InputEvent): boolean {
    if (event.type === INPUT_EVENTS.NEW_TAB) {
      createTab();
      return true;
    }

    if (event.type === INPUT_EVENTS.CLOSE_TAB) {
      // 与点击活动标签的关闭按钮同义：风险判定、确认卡片与关闭事务都走同一条路径。
      const activeId = options.getActiveTabId();

      if (activeId) {
        requestClose(activeId);
      }

      return true;
    }

    const items = options.getItems();

    if (event.type === INPUT_EVENTS.SELECT_TAB) {
      const target = items[event.index - 1];

      if (target) {
        activateTab(target.id);
      }

      return true;
    }

    let step: number;

    if (event.type === INPUT_EVENTS.PREVIOUS_TAB) {
      step = -1;
    } else if (event.type === INPUT_EVENTS.NEXT_TAB) {
      step = 1;
    } else {
      return false;
    }

    // 单标签没有可切换的目标：消费事件但不动作、也不重绘。
    if (items.length < 2) {
      return true;
    }

    // 顺序切换首尾相接：从活动标签出发按集合顺序环回，关闭过标签也不会留下空洞。
    const active = items.findIndex((item) => item.active);
    const next = ((active < 0 ? 0 : active) + step + items.length) % items.length;
    activateTab(items[next].id);
    return true;
  }

  return {
    id: TAB_BAR_OWNER,

    /** 投影当前标签浮层；条带仍由外壳按独立帧路径组装。 */
    getView(): TabOverlayRenderState | null {
      const items = options.getItems();
      const hover = parseTabHoverTarget(options.getHoveredRegionId() ?? undefined);

      if (confirm !== null) {
        const hoveredAction = hover?.action === 'confirm-close' || hover?.action === 'cancel-close' ? hover.action : undefined;

        return {
          kind: 'close-confirm',
          reasons: confirm.reasons,
          focusedAction: confirm.focus,
          ...(hoveredAction ? { hoveredAction } : {})
        };
      }

      return listOpen
        ? {
          kind: 'tab-list',
          items,
          selectedIndex: Math.min(listIndex, Math.max(0, items.length - 1)),
          // 只有下拉行自己的身份才算「悬停某一行」：标签槽位的 hover 不参与。
          ...(hover?.action === 'menu-row' && hover.id ? { hoveredId: hover.id } : {})
        }
        : null;
    },

    handleEvent(event: InputEvent): boolean {
      // 标签快捷键与浮层同属外壳级边界；关闭确认打开时它不生效，按键改由卡片消费。
      if (confirm === null && handleShortcut(event)) {
        return true;
      }

      if (confirm !== null) {
        return handleConfirmEvent(event, confirm);
      }

      if (!listOpen) {
        return false;
      }

      if (event.type !== INPUT_EVENTS.ESCAPE) {
        // 除 Esc 与标签快捷键外不占用任何键位：列表打开时仍可继续打字。
        return false;
      }

      dismissOverlay();
      return true;
    },

    handlePointer(target, phase): void {
      if (target.kind !== 'tab') return;
      if (confirm !== null) {
        // 悬停只改视觉：按钮强调由浮层快照里的 hoveredAction 决定，控制器不另存悬停状态。
        if (phase !== 'activate') {
          return;
        }

        if (target.action === 'confirm-close' || target.action === 'cancel-close') {
          runConfirm(target.action);
        } else if (target.action === 'dismiss') {
          // 卡片外的遮罩与取消同义：保持标签、草稿、请求与任务原样。
          dismissOverlay();
        }

        return;
      }

      if (phase !== 'activate') {
        return;
      }

      const activate = (): void => {
        if (target.id) {
          activateTab(target.id);
        }
      };
      const actions: Record<TabPointerAction, () => void> = {
        activate,
        // 下拉行与标签本体的点击语义相同，只是 hover 身份不同。
        'menu-row': activate,
        close: () => {
          const id = target.id ?? options.getActiveTabId();

          if (id) {
            requestClose(id);
          }
        },
        new: createTab,
        list: () => {
          if (listOpen) {
            dismissOverlay();
          } else {
            openList();
          }
        },
        dismiss: dismissOverlay,
        // 条带上没有这两个目标；确认框内的同名动作已在上面处理。
        'confirm-close': () => {},
        'cancel-close': () => {}
      };

      actions[target.action]();
    },

    handleWheel(target: PointerWheelTarget, direction: MouseWheelDirection): void {
      if (target.pane !== 'popover' || !listOpen) {
        return;
      }

      // 列表容量由渲染层按窗口高度决定，这里只在标签集合范围内移动焦点。
      moveList(direction === 'up' ? -1 : 1, options.getItems().length);
    },

    shimmerStep: () => step,

    tick(running: boolean): boolean {
      if (!running) {
        // 没有运行中标签时不推进也不重绘，避免空闲时空转。
        return false;
      }

      step += 1;
      return true;
    }
  };
}

export { createTabBarController };

export type { TabBarController, TabBarControllerOptions, TabCloseRisk };
