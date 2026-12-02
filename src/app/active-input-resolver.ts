import {INPUT_EVENTS} from '../input/event-types';

import type {CommandSurface} from '../types/command';
import type {ActiveFullscreenPopover, ContextUsagePopoverSnapshot, FullscreenPopoverSnapshot, ListPopoverSnapshot} from '../types/fullscreen-popover';
import type {InputEvent, MouseWheelDirection} from '../types/input';
import type {PointerClickTarget, PointerHandler} from '../types/pointer';
import type {FooterMouseTarget, FooterWheelPane} from '../types/render';
import type {AppContext} from './state/app-context';
import type {ModalPromptPort} from './modal/port';
import type {SubagentViewController} from './subagent-view-controller';

type FooterRenderOwner = 'view' | 'btw' | 'main';

type InputConsumerResult = boolean | void | Promise<boolean | void>;

type PopoverInput = {
  getSnapshot(): FullscreenPopoverSnapshot | null; // 当前浮层的绘制快照，不包含输入回调。
  handleClick(target: Extract<PointerClickTarget, {kind: 'popover'}>): void; // 处理浮层内容和遮罩的激活。
  handleWheel?(direction: MouseWheelDirection): void; // 仅可滚动的浮层声明此能力。
};

type InputConsumer = {
  id: string; // 在一次 footer frame 与当前输入仲裁之间关联的稳定身份。
  isActive(): boolean; // 返回该消费者此刻是否应优先接收语义输入。
  handleEvent(event: InputEvent): InputConsumerResult; // 处理键盘语义事件；仅 false 表示继续交给低优先级 fallback。
  getSurface?(owner: FooterRenderOwner): CommandSurface | null; // 按当前可见 owner 返回可投影的 footer surface；无 surface 时省略。
  popover?: PopoverInput; // 覆盖 fullscreen 帧的浮层，不属于 footer surface 的区域协议。
  isModal?: boolean; // 标识全局 modal 层，供更新提示门控和静态 footer 重绘判断。
  canHandlePointer?(): boolean; // 返回当前 surface 是否实际支持 pointer，false 时不得因候选 region 启用鼠标协议。
  handlePointer?(target: FooterMouseTarget, activate: boolean): InputConsumerResult; // 处理已校准命中的鼠标语义 target；省略表示只支持键盘。
  canHandleWheel?(): boolean; // 当前 surface 是否明确支持滚轮；与点击能力独立。
  handleWheel?(pane: FooterWheelPane, direction: MouseWheelDirection): InputConsumerResult; // 处理已校准的栏位与方向。
};

type PointerInputConsumer = InputConsumer & {
  handlePointer?(target: FooterMouseTarget, activate: boolean): InputConsumerResult; // 已验证 identity 的 hover 或左键激活语义入口。
  handleWheel?(pane: FooterWheelPane, direction: MouseWheelDirection): InputConsumerResult; // 已验证 identity 的滚轮入口。
};

type CommandInputPort = {
  getSurface(): CommandSurface | null; // 返回当前 command session 的瞬时 footer surface。
  handleEvent(event: InputEvent): Promise<void> | undefined; // 将输入交给活跃 command session。
  handlePointer(target: FooterMouseTarget, activate: boolean): Promise<void> | undefined; // 转发已校准的 command 语义命中。
  hasActiveSession(): boolean; // 标识 command session 是否正在独占输入。
  hasPointerHandler(): boolean; // 仅当当前 handler 显式支持时才允许投影 executable identity。
  handleWheel(pane: FooterWheelPane, direction: MouseWheelDirection): Promise<void> | undefined; // 将滚轮交给 handler。
  hasWheelHandler(): boolean; // 当前 handler 是否显式支持滚轮。
};

type LocalInputSurfacePort = {
  dismiss(): void; // 按调用方既有优先级关闭当前本地 info surface。
  getSurface(): CommandSurface | null; // 返回 reference/MCP 等 main 持有的本地 surface。
};

/** 列表型浮层端口：只描述打开状态、键盘语义、绘制快照与提交意图，不感知渲染后端。 */
type ListPopoverInputPort = {
  isActive(): boolean; // 浮层此刻是否接管输入。
  handleEvent(event: InputEvent): boolean; // 导航键为 true；其余按键先关闭再交回下层。
  getSnapshot(): ListPopoverSnapshot | null; // 未打开时返回 null。
  close(): void; // 遮罩点击的关闭语义。
  activate(index: number): void; // 点击某一项的提交语义。
  handleWheel(direction: MouseWheelDirection): void; // 浮层内滚轮只移动焦点。
};

/** 只读浮层端口：没有选项与提交，「关闭」是唯一动作。 */
type InfoPopoverInputPort = {
  isActive(): boolean; // 浮层此刻是否接管输入。
  handleEvent(event: InputEvent): boolean; // `Esc` 关闭并消费；其余按键先关闭再交回下层。
  getSnapshot(): ContextUsagePopoverSnapshot | null; // 未打开或内容失效时返回 null。
  close(): void; // 遮罩或卡片本体的关闭语义。
};

/** 提示面板接入时由组合根补充的能力；面板本身只实现 ModalPromptPort。 */
type ModalConsumerExtras = Partial<Pick<InputConsumer, 'isModal' | 'canHandlePointer' | 'canHandleWheel' | 'handlePointer' | 'handleWheel'>>;

type ActiveInputRoutingOptions = {
  appContext: AppContext; // 提供 reference、model tuning、slash suggestion 与普通 app 瞬时状态。
  autoUpdate: ModalPromptPort; // 最低优先级更新 modal。
  cancelReferencePreparation(): void; // 取消仍在准备中的会话引用总结。
  command: CommandInputPort; // 活跃 slash command session 的输入与 surface 端口。
  dispatchPendingMessage(): Promise<void>; // command session 关闭后重新尝试 queued message。
  exit(): void; // 保留 reference/local surface 对 Exit 的全局退出语义。
  filePicker: ModalPromptPort & {
    handlePointerEntry(id: string, activate: boolean): boolean; // 文件选择条目的点击语义。
    handleWheel(pane: FooterWheelPane, direction: MouseWheelDirection): boolean; // 列表滚轮。
  }; // composer @ 文件选择 surface。
  localSurface: LocalInputSurfacePort; // main 持有的 reference error 与 MCP diagnostic surface。
  popoverConsumers?: readonly InputConsumer[]; // 模式装配提供的浮层消费者；固定插在更新提示之后、子 Agent 视图之前。
  render(): void; // 需要主动重绘的 model/slash/local 语义入口。
  subagentView: Pick<SubagentViewController, 'handleEvent' | 'isActive'>; // 只读子 Agent窗口输入端口。
  toolApproval: ModalPromptPort & {
    handlePointerOption(index: number, activate: boolean): boolean; // 审批选项的点击语义。
    canHandleWheel(): boolean; // 审批阅读模式是否声明滚轮能力。
    handleWheel(pane: FooterWheelPane, direction: MouseWheelDirection): boolean; // 阅读模式的正文滚动。
  }; // 工具审批 modal。
  userQuestion: ModalPromptPort & {
    handlePointerOption(index: number, activate: boolean): boolean; // 问题选项的点击语义。
    handlePointerTab(index: number): boolean; // 多问题之间的页签切换。
  }; // 用户问题 modal。
};

/** 把提示面板映射成消费者条目；id 与 modal 标记由组合根决定，面板不感知链路位置。 */
function withModal(id: string, prompt: ModalPromptPort, extras: ModalConsumerExtras = {}): InputConsumer {
  return {
    id,
    isActive: () => prompt.hasActiveRequest(),
    getSurface: () => prompt.getSurface(),
    handleEvent: (event) => prompt.handleEvent(event),
    ...extras
  };
}

/**
 * 把列表型浮层映射成输入消费者：键盘、遮罩、选项与滚轮语义只在这里定义一次，
 * 消费者在优先级链中的位置仍由组合根决定。
 */
function createListPopoverConsumer(id: string, port: ListPopoverInputPort): InputConsumer {
  return {
    id,
    isActive: () => port.isActive(),
    // 非导航键由菜单先关闭并返回 false，交回 composer fallback 继续处理。
    handleEvent: (event) => port.handleEvent(event),
    popover: {
      getSnapshot: () => port.getSnapshot(),
      handleClick(target) {
        if (target.action === 'dismiss') port.close();
        else port.activate(target.index);
      },
      handleWheel: (direction) => port.handleWheel(direction)
    }
  };
}

/**
 * 把只读浮层映射成输入消费者：不声明滚轮能力，任何弹出层点击都等价于关闭。
 *
 * 与列表消费者的差别只在没有选项下标，因此不共用端口——避免为只读卡片实现
 * 两个永远不被调用的 `activate` / `handleWheel`。
 */
function createInfoPopoverConsumer(id: string, port: InfoPopoverInputPort): InputConsumer {
  return {
    id,
    isActive: () => port.isActive(),
    handleEvent: (event) => port.handleEvent(event),
    popover: {
      getSnapshot: () => port.getSnapshot(),
      handleClick: () => port.close()
    }
  };
}

/**
 * 按组合根给定的固定顺序解析当前有效输入消费者；不缓存 active 状态，避免异步 modal 关闭后需要手工恢复下层。
 */
class ActiveInputResolver {
  private readonly consumers: readonly InputConsumer[];

  constructor(consumers: readonly InputConsumer[]) {
    this.consumers = consumers;
  }

  /** 返回当前最高优先级消费者；没有 active 状态时交由普通 composer fallback。 */
  resolve(): InputConsumer | null {
    return this.consumers.find((consumer) => consumer.isActive()) || null;
  }

  /** 返回当前有效消费者可展示的 footer surface；owner 边界由消费者自身保持。 */
  getSurface(owner: FooterRenderOwner): CommandSurface | null {
    return this.resolve()?.getSurface?.(owner) || null;
  }

  /** 只投影当前接管输入的浮层；更高层接管时不向下找仍打开的菜单。 */
  getActivePopover(): ActiveFullscreenPopover | null {
    const consumer = this.resolve();
    const snapshot = consumer?.popover?.getSnapshot();
    return consumer && snapshot ? {owner: consumer.id, snapshot} : null;
  }

  /** 绑定帧区域的固定 owner；旧区域可以拦住点击，但只有当前消费者能接收它。 */
  createPopoverPointerHandlers(): PointerHandler[] {
    return this.consumers.flatMap<PointerHandler>((consumer) => {
      const popover = consumer.popover;
      if (!popover) return [];

      return [{
        id: consumer.id,
        handlePointer: (target, phase) => {
          if (phase === 'activate' && target.kind === 'popover' && this.resolve() === consumer) {
            popover.handleClick(target);
          }
        },
        handleWheel: (target, direction) => {
          if (target.pane === 'popover' && this.resolve() === consumer) {
            popover.handleWheel?.(direction);
          }
        }
      }];
    });
  }

  /** 返回当前 active modal 的 surface，供不应周期重绘静态卡片的调用点判断。 */
  getActiveModalSurface(): CommandSurface | null {
    for (const consumer of this.consumers) {
      if (consumer.isModal && consumer.isActive()) {
        return consumer.getSurface?.('main') || null;
      }
    }
    return null;
  }

  /** 检查是否存在非指定消费者的 active 输入层，用于自动更新等空闲门控。 */
  hasActiveExcept(excludedId: string): boolean {
    return this.consumers.some((consumer) => consumer.id !== excludedId && consumer.isActive());
  }

  /** 仅暴露当前消费者已声明的点击/滚轮能力，避免一种区域替另一种能力开启路由。 */
  getPointerConsumer(): PointerInputConsumer | null {
    const consumer = this.resolve();
    if (!consumer) return null;
    const handlePointer = consumer.canHandlePointer?.() !== false ? consumer.handlePointer : undefined;
    const handleWheel = consumer.canHandleWheel?.() !== false ? consumer.handleWheel : undefined;
    return handlePointer || handleWheel ? {...consumer, handlePointer, handleWheel} : null;
  }
}

/**
 * 在 resolver 所在模块组装现有 app 状态的 consumer adapter 与唯一优先级，避免 main.ts 同时承担生命周期和长责任链。
 */
function createActiveInputRouting(options: ActiveInputRoutingOptions): ActiveInputResolver {
  return new ActiveInputResolver([
    withModal('user-question', options.userQuestion, {
      isModal: true,
      handlePointer: (target, activate) => target.kind === 'choice_option'
        ? options.userQuestion.handlePointerOption(target.index, activate && !target.inlineInput)
        : target.kind === 'choice_tab' ? options.userQuestion.handlePointerTab(target.index) : false
    }),
    withModal('tool-approval', options.toolApproval, {
      isModal: true,
      handlePointer: (target, activate) => target.kind === 'choice_option'
        ? options.toolApproval.handlePointerOption(target.index, activate && !target.inlineInput)
        : false,
      canHandleWheel: () => options.toolApproval.canHandleWheel(),
      handleWheel: (pane, direction) => options.toolApproval.handleWheel(pane, direction)
    }),
    withModal('file-picker', options.filePicker, {
      isModal: true,
      handlePointer: (target, activate) => target.kind === 'file_picker_entry'
        ? options.filePicker.handlePointerEntry(target.id, activate)
        : false,
      handleWheel: (pane, direction) => options.filePicker.handleWheel(pane, direction)
    }),
    withModal('auto-update', options.autoUpdate, {isModal: true}),
    // 模式装配提供的浮层消费者：只有 fullscreen 会注入，位置固定在更新提示之后。
    ...(options.popoverConsumers ?? []),
    {
      id: 'subagent-view',
      isActive: () => options.subagentView.isActive(),
      handleEvent: (event) => options.subagentView.handleEvent(event)
    },
    {
      id: 'command-session',
      isActive: () => options.command.hasActiveSession(),
      handleEvent(event) {
        const result = options.command.handleEvent(event);
        const dispatchAfterClose = (): void => {
          // queued command 只能在当前 session 已关闭后回到普通提交路径。
          if (!options.command.hasActiveSession()) {
            void options.dispatchPendingMessage();
          }
        };

        if (result) {
          return result.then(() => {
            dispatchAfterClose();
            return true;
          });
        }

        dispatchAfterClose();
        return true;
      },
      getSurface: (owner) => owner === 'main' ? options.command.getSurface() : null,
      canHandlePointer: () => options.command.hasPointerHandler(),
      handlePointer: (target, activate) => options.command.handlePointer(target, activate),
      canHandleWheel: () => options.command.hasWheelHandler(),
      handleWheel: (pane, direction) => options.command.handleWheel(pane, direction)
    },
    {
      id: 'reference-preparation',
      isActive: () => options.appContext.conversationReferenceContext.isPreparing(),
      handleEvent(event) {
        if (event.type === INPUT_EVENTS.ESCAPE) {
          options.cancelReferencePreparation();
        } else if (event.type === INPUT_EVENTS.EXIT) {
          options.exit();
        }
        return true;
      }
    },
    {
      id: 'local-info',
      isActive: () => options.localSurface.getSurface() !== null,
      handleEvent(event) {
        if (event.type === INPUT_EVENTS.EXIT) {
          options.exit();
        } else if (event.type === INPUT_EVENTS.ESCAPE || event.type === INPUT_EVENTS.SUBMIT) {
          options.localSurface.dismiss();
          options.render();
        }
        return true;
      },
      getSurface: (owner) => owner === 'main' ? options.localSurface.getSurface() : null
    },
    {
      id: 'model-tuning',
      isActive: () => options.appContext.modelTuningContext.isActive(),
      handleEvent(event) {
        const handled = options.appContext.handleModelTuningEvent(event);
        if (handled) {
          options.render();
        }
        return handled;
      }
    },
    {
      id: 'slash-suggestion',
      isActive: () => options.appContext.getMcpBootstrapStatus() !== 'initializing' && options.appContext.slashSuggestionContext.isVisible(),
      handleEvent(event) {
        const handled = options.appContext.slashSuggestionContext.handleEvent(event);
        if (handled) {
          options.render();
        }
        return handled;
      },
      handlePointer(target, activate) {
        if (target.kind !== 'slash_suggestion') {
          return false;
        }
        const handled = options.appContext.slashSuggestionContext.handlePointer(target.index, activate);
        if (handled) {
          options.render();
        }
        return handled;
      }
    }
  ]);
}

export {
  ActiveInputResolver,
  createActiveInputRouting,
  createInfoPopoverConsumer,
  createListPopoverConsumer,
  withModal
};

export type {
  ActiveInputRoutingOptions,
  FooterRenderOwner,
  InfoPopoverInputPort,
  InputConsumer,
  InputConsumerResult,
  ListPopoverInputPort,
  PointerInputConsumer
};
