import {INPUT_EVENTS} from '../input/event-types';

import type {CommandSurface} from '../types/command';
import type {ActiveFullscreenPopover, FullscreenPopoverSnapshot} from '../types/fullscreen-popover';
import type {InputEvent, MouseWheelDirection} from '../types/input';
import type {PointerHandler} from '../types/pointer';
import type {FooterMouseTarget, FooterWheelPane} from '../types/render';
import type {SubagentViewSnapshot} from '../types/subagent-view';
import type {AppContext} from './state/app-context';
import type {UiInputController} from './ui-controller/ui-controller';

type FooterRenderOwner = 'view' | 'btw' | 'main';

/** 输入链复用共同控制器能力，但允许纯键盘消费者没有视图。 */
type InputConsumer = Omit<UiInputController<unknown>, 'getView'> & (
  | {
    readonly viewKind: 'popover'; // fullscreen 浮层走独立的帧投影路径。
    getView(owner: FooterRenderOwner): FullscreenPopoverSnapshot | null; // 当前浮层的候选快照。
  }
  | {
    readonly viewKind: 'session-view'; // 会话窗口由正文投影消费，不属于 footer 或浮层。
    getView(): SubagentViewSnapshot | null; // 当前窗口的语义快照。
  }
  | {
    readonly viewKind?: undefined; // 未标记浮层时保持 footer surface 路径。
    getView?(owner: FooterRenderOwner): CommandSurface | null; // 仅键盘消费者不必伪造 surface。
  }
);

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

type ActiveInputRoutingOptions = {
  appContext: AppContext; // 提供 reference、model tuning、slash suggestion 与普通 app 瞬时状态。
  autoUpdate: UiInputController<CommandSurface>; // 最低优先级更新 modal。
  cancelReferencePreparation(): void; // 取消仍在准备中的会话引用总结。
  command: CommandInputPort; // 活跃 slash command session 的输入与 surface 端口。
  dispatchPendingMessage(): Promise<void>; // command session 关闭后重新尝试 queued message。
  exit(): void; // 保留 reference/local surface 对 Exit 的全局退出语义。
  filePicker: UiInputController<CommandSurface>; // composer @ 文件选择 surface。
  localSurface: LocalInputSurfacePort; // main 持有的 reference error 与 MCP diagnostic surface。
  popoverConsumers?: readonly InputConsumer[]; // 模式装配提供的浮层消费者；固定插在更新提示之后、子 Agent 视图之前。
  render(): void; // 需要主动重绘的 model/slash/local 语义入口。
  subagentView: UiInputController<SubagentViewSnapshot> & {readonly viewKind: 'session-view'}; // 直接参与仲裁的只读窗口。
  toolApproval: UiInputController<CommandSurface>; // 工具审批 modal。
  userQuestion: UiInputController<CommandSurface>; // 用户问题 modal。
};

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
    const consumer = this.resolve();
    return consumer?.viewKind === undefined ? consumer?.getView?.(owner) ?? null : null;
  }

  /** 只投影当前接管输入的浮层；更高层接管时不向下找仍打开的菜单。 */
  getActivePopover(): ActiveFullscreenPopover | null {
    const consumer = this.resolve();
    const snapshot = consumer?.viewKind === 'popover' ? consumer.getView('main') : null;
    return consumer && snapshot ? {owner: consumer.id, snapshot} : null;
  }

  /** 绑定帧区域的固定 owner；派发时同时校验模式交互开关与当前消费者。 */
  createPopoverPointerHandlers(canRoute: (owner: string) => boolean): PointerHandler[] {
    return this.consumers.flatMap<PointerHandler>((consumer) => {
      if (consumer.viewKind !== 'popover' || (!consumer.handlePointer && !consumer.handleWheel)) return [];

      return [{
        id: consumer.id,
        ...(consumer.handlePointer ? {handlePointer: (target, phase) => {
          if (phase === 'activate' && target.kind === 'popover' && canRoute(consumer.id) && this.resolve() === consumer && consumer.canHandlePointer?.() !== false) {
            return consumer.handlePointer?.(target, phase);
          }
        }} : {}),
        ...(consumer.handleWheel ? {handleWheel: (target, direction) => {
          if (target.pane === 'popover' && canRoute(consumer.id) && this.resolve() === consumer && consumer.canHandleWheel?.() !== false) {
            return consumer.handleWheel?.(target, direction);
          }
        }} : {})
      }];
    });
  }

  /** 返回当前 active modal 的 surface，供不应周期重绘静态卡片的调用点判断。 */
  getActiveModalSurface(): CommandSurface | null {
    for (const consumer of this.consumers) {
      if (consumer.isModal && consumer.isActive() && consumer.viewKind === undefined) {
        return consumer.getView?.('main') ?? null;
      }
    }
    return null;
  }

  /** 检查是否存在非指定消费者的 active 输入层，用于自动更新等空闲门控。 */
  hasActiveExcept(excludedId: string): boolean {
    return this.consumers.some((consumer) => consumer.id !== excludedId && consumer.isActive());
  }

  /** 返回具有可用点击或滚轮能力的当前消费者；具体能力在派发时再次校验。 */
  getPointerConsumer(): InputConsumer | null {
    const consumer = this.resolve();
    if (!consumer || consumer.viewKind !== undefined) return null;
    const handlePointer = consumer.canHandlePointer?.() !== false ? consumer.handlePointer : undefined;
    const handleWheel = consumer.canHandleWheel?.() !== false ? consumer.handleWheel : undefined;
    return handlePointer || handleWheel ? consumer : null;
  }
}

/**
 * 在 resolver 所在模块组装现有 app 状态的 consumer adapter 与唯一优先级，避免 main.ts 同时承担生命周期和长责任链。
 */
function createActiveInputRouting(options: ActiveInputRoutingOptions): ActiveInputResolver {
  return new ActiveInputResolver([
    options.userQuestion,
    options.toolApproval,
    options.filePicker,
    options.autoUpdate,
    // 模式装配提供的浮层消费者：只有 fullscreen 会注入，位置固定在更新提示之后。
    ...(options.popoverConsumers ?? []),
    options.subagentView,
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
      getView: (owner) => owner === 'main' ? options.command.getSurface() : null,
      canHandlePointer: () => options.command.hasPointerHandler(),
      handlePointer: (target, phase) => target.kind === 'command' ? options.command.handlePointer(target.target, phase === 'activate') : undefined,
      canHandleWheel: () => options.command.hasWheelHandler(),
      handleWheel: (target, direction) => target.pane === 'secondary' ? options.command.handleWheel(target.pane, direction) : undefined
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
      getView: (owner) => owner === 'main' ? options.localSurface.getSurface() : null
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
      handlePointer(target, phase) {
        if (target.kind !== 'command' || target.target.kind !== 'slash_suggestion') {
          return false;
        }
        const handled = options.appContext.slashSuggestionContext.handlePointer(target.target.index, phase === 'activate');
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
  createActiveInputRouting
};

export type {
  ActiveInputRoutingOptions,
  FooterRenderOwner,
  InputConsumer
};
