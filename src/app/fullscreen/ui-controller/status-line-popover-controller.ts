/**
 * status line 浮层的状态与输入：只持有打开的菜单、选项和焦点，
 * 选项来自既有模型通道，提交也复用同一通道，因此与 `/model`、`/effort` 语义一致。
 */
import { INPUT_EVENTS } from '../../../input/event-types';

import type { ModelContext } from '../../state/model-context';
import type { InputEvent, MouseWheelDirection } from '../../../types/input';
import type { ReasoningEffort } from '../../../types/agent';
import type { ListPopoverSnapshot } from '../../../types/fullscreen-popover';
import type { PointerClickTarget, PointerWheelTarget } from '../../../types/pointer';
import type { UiInputController } from '../../ui-controller/ui-controller';

type StatusLinePopoverMenu = 'model' | 'effort';

type StatusLinePopoverOptions = {
  modelContext: Pick<ModelContext, 'createModelCommandInfo' | 'createEffortCommandInfo' | 'selectModel' | 'selectEffort'>; // 模型与推理强度的读写通道。
  onChange: () => void; // 状态变化后请求一次重绘。
  onError: (message: string) => void; // 提交失败的提示通道，复用既有本地提示。
};

type MenuItem = {
  id: string; // 提交时使用的稳定标识。
  label: string; // 列表主文本：模型名或推理强度。
  meta?: string; // 模型选项的 provider；推理强度没有右栏信息。
};

class StatusLinePopoverController implements UiInputController<ListPopoverSnapshot> {
  readonly id = 'status-line-popover';
  readonly viewKind = 'popover';
  private readonly options: StatusLinePopoverOptions;
  private menu: StatusLinePopoverMenu | null = null;
  private items: MenuItem[] = [];
  private selectedIndex = 0;

  constructor(options: StatusLinePopoverOptions) {
    this.options = options;
  }

  /** 菜单是否打开；用于输入消费者优先级判定。 */
  isActive(): boolean {
    return this.menu !== null;
  }

  /** 渲染层读取的最小状态；未打开时返回 null。 */
  getView(): ListPopoverSnapshot | null {
    if (this.menu === null) {
      return null;
    }

    return {
      kind: 'list-picker',
      title: this.menu === 'model' ? '选择模型' : '推理强度',
      items: this.items.map(({label, meta}) => meta ? {label, meta} : {label}),
      selectedIndex: this.selectedIndex
    };
  }

  /** 打开菜单时以会话生效项为初始焦点；读取候选失败时只提示、不打开。 */
  open(menu: StatusLinePopoverMenu): void {
    let items: MenuItem[];
    let selectedIndex: number;

    if (menu === 'model') {
      const info = this.options.modelContext.createModelCommandInfo();
      if ('error' in info) {
        this.options.onError(info.error);
        return;
      }
      items = info.models.map((model) => ({id: model.id, label: model.model || model.id, meta: model.provider}));
      selectedIndex = info.selectedIndex;
    } else {
      const info = this.options.modelContext.createEffortCommandInfo();
      if ('error' in info) {
        this.options.onError(info.error);
        return;
      }
      items = info.efforts.map((effort) => ({id: effort, label: effort}));
      selectedIndex = info.selectedIndex;
    }

    if (items.length === 0) {
      return;
    }

    this.menu = menu;
    this.items = items;
    this.selectedIndex = Math.max(0, Math.min(selectedIndex, items.length - 1));
    this.options.onChange();
  }

  /** 关闭菜单；不带提交语义。 */
  close(): void {
    if (this.menu === null) {
      return;
    }

    this.menu = null;
    this.items = [];
    this.selectedIndex = 0;
    this.options.onChange();
  }

  /** 鼠标点击某一项：先同步选中项再提交，避免状态与视觉错位。 */
  activate(index: number): void {
    if (this.menu === null || index < 0 || index >= this.items.length) {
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

  /** 浮层滚轮和方向键共用一项的移动步长，只移动焦点，不提交。 */
  handleWheel(target: PointerWheelTarget, direction: MouseWheelDirection): void {
    if (target.pane === 'popover' && this.menu !== null) {
      this.move(direction === 'up' ? -1 : 1);
    }
  }

  /**
   * 处理键盘：方向键改选中、回车提交、Esc 关闭；其余按键先关闭再交回下层，
   * 避免"打字打到一半变成菜单操作"。
   */
  handleEvent(event: InputEvent): boolean {
    if (this.menu === null) {
      return false;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.move(event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1);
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

    // 退出键先收起菜单，但仍放行给退出逻辑。
    this.close();
    return false;
  }

  private move(delta: number): void {
    const next = Math.max(0, Math.min(this.selectedIndex + delta, this.items.length - 1));
    if (next === this.selectedIndex) {
      return;
    }

    this.selectedIndex = next;
    this.options.onChange();
  }

  private commit(): void {
    // menu 非空与下标范围由 open/activate/handleEvent 前置保证，这里只做提交。
    const item = this.items[this.selectedIndex];
    const menu = this.menu;
    const result = menu === 'model'
      ? this.options.modelContext.selectModel(item.id)
      : this.options.modelContext.selectEffort(item.id as ReasoningEffort);

    this.close();
    if (!result.ok) {
      this.options.onError(result.error || '切换模型失败');
    }
  }
}

export {
  StatusLinePopoverController
};
