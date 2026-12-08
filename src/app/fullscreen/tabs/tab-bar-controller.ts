/**
 * 标签栏交互控制器：把鼠标命中的语义目标翻译成标签生命周期动作。
 *
 * v1 的标签操作只有鼠标。本控制器唯一的键盘职责是「关闭自己打开的浮层」这一条
 * 模态取消语义：浮层打开时吞掉 `Esc`，避免它落到 composer 触发中断；
 * 其余按键照常交给活动标签，因此这里不声明任何标签快捷键。
 */
import { INPUT_EVENTS } from '../../../input/event-types';
import { TAB_BAR_OWNER, parseTabHoverTarget } from '../../../input/tab-hover';

import type { InputEvent, MouseWheelDirection } from '../../../types/input';
import type { PointerClickTarget, PointerWheelTarget, TabPointerAction } from '../../../types/pointer';
import type { TabBarItem, TabOverlayRenderState } from '../../../types/tabs';
import type { UiController } from '../../ui-controller/ui-controller';

/** 关闭标签前需要确认的原因；null 表示可以直接关闭。 */
type TabCloseRisk = { reason: string };

type TabBarControllerOptions = {
  getActiveIndex: () => number; // 活动标签下标；打开列表时把焦点放上去。
  getActiveTabId: () => string | null; // 活动标签身份；关闭按钮缺省作用于它。
  getCloseRisk: (id: string) => TabCloseRisk | null; // 关闭前判断草稿、运行、任务与等待提示。
  getItems: () => TabBarItem[]; // 最近一帧的标签快照；滚轮用它夹取焦点上界。
  getHoveredRegionId: () => string | null; // 当前指针命中身份；浮层快照不另存 hover 状态。
  onActivate: (id: string) => void; // 激活标签；由外壳切换运行时与视图。
  onClose: (id: string) => void; // 执行关闭事务；确认已在前一步完成。
  onCreate: () => void; // 新建标签。
  onFrame: () => void; // 状态变化后请求一帧重绘。
};

type TabBarController = Omit<UiController<TabOverlayRenderState>, 'handleEvent' | 'handlePointer' | 'handleWheel'> & {
  handleEvent: (event: InputEvent) => boolean; // 只消费浮层打开时的 `Esc`。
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
  let confirm: { id: string; reason: string } | null = null;
  let step = 0;

  function openList(): void {
    listOpen = true;
    listIndex = Math.max(0, options.getActiveIndex());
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

    confirm = { id, reason: risk.reason };
    options.onFrame();
  }

  function moveList(delta: number, length: number): void {
    const next = Math.max(0, Math.min(listIndex + delta, Math.max(0, length - 1)));

    if (next === listIndex) {
      return;
    }

    listIndex = next;
    options.onFrame();
  }

  return {
    id: TAB_BAR_OWNER,

    /** 投影当前标签浮层；条带仍由外壳按独立帧路径组装。 */
    getView(): TabOverlayRenderState | null {
      const items = options.getItems();
      const hover = parseTabHoverTarget(options.getHoveredRegionId() ?? undefined);

      if (confirm !== null) {
        const target = items.find((item) => item.id === confirm?.id);
        const hoveredAction = hover?.action === 'confirm-close' || hover?.action === 'cancel-close' ? hover.action : undefined;

        return {
          kind: 'close-confirm',
          title: target?.title ?? '该标签',
          reason: confirm.reason,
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
      if (confirm === null && !listOpen) {
        return false;
      }

      if (event.type !== INPUT_EVENTS.ESCAPE) {
        // 除 Esc 外不占用任何键位：列表打开时仍可继续打字。
        return false;
      }

      dismissOverlay();
      return true;
    },

    handlePointer(target, phase): void {
      if (target.kind !== 'tab') return;
      if (confirm !== null) {
        // 悬停只改视觉：按钮强调由浮层快照里的 hoveredAction 决定，控制器不持有它。
        if (phase !== 'activate') {
          return;
        }

        if (target.action === 'confirm-close') {
          const id = confirm.id;
          confirm = null;
          options.onClose(id);
          return;
        }

        // 取消按钮与卡片外的遮罩同义：保持标签、草稿与请求原样。
        if (target.action === 'cancel-close' || target.action === 'dismiss') {
          dismissOverlay();
        }

        return;
      }

      if (phase !== 'activate') {
        return;
      }

      const activate = (): void => {
        if (target.id) {
          listOpen = false;
          options.onActivate(target.id);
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
        new: () => {
          listOpen = false;
          options.onCreate();
        },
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
