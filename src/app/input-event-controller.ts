import * as composerOps from '../input/composer';
import {INPUT_EVENTS} from '../input/event-types';
import {createKeyParser} from '../input/key-parser';

import type {InputEvent} from '../types/input';
import {ActiveInputResolver} from './active-input-resolver';
import type {AppContext} from './state/app-context';
import type {PointerRouter} from './pointer/pointer-router';

const ESCAPE_SEQUENCE_WAIT_MS = 30;

/**
 * 活动标签的输入端口。
 *
 * 切换标签只改 `ports()` 的返回：key parser、孤立 ESC 的等待窗口与空闲计时
 * 始终只有一份，因此不会出现两套按键状态互相抢 stdin。
 */
type InputPorts = {
  appContext: AppContext; // 提供普通 composer fallback 所需的状态与语义方法。
  resolver: ActiveInputResolver; // 按唯一注册顺序解析当前非协议输入消费者。
  openFilePicker(triggerStart: number): void; // 普通 composer 输入 @ 后打开文件选择器。
  openSubagentView(): void; // Ctrl+O 在没有 active surface 时尝试打开子 Agent窗口。
  toggleAllowAllForSession(): void; // 普通输入态 Shift+Tab 的工具授权快捷键。
  clearTranscriptSelection?(): boolean; // 清除会话窗口选区并返回是否真的清掉；没有选区的后端不提供。
  submitComposer(): Promise<void>; // 提交或排队 live composer。
  interruptActiveShellCommand(): boolean; // 尝试中断当前 shell mode 进程。
  interruptActiveTurn(): boolean; // 尝试中断当前 assistant turn。
  render(): void; // 瞬时输入状态变化后刷新当前可见投影。
};

type InputEventControllerOptions = {
  exit(): void; // 执行 app 退出与终端清理；退出属于进程语义，不随标签切换。
  overlay?: (event: InputEvent) => boolean; // 外壳级浮层（标签列表、关闭确认）优先消费；返回 true 表示已处理。
  pointer?: Pick<PointerRouter, 'handleEvent'>; // 指针命中与 CPR 的临时路由。
  ports: () => InputPorts; // 当前活动标签的输入端口；每次事件现读，标签切换无需重建控制器。
};

/**
 * 持有跨 chunk key parser，并将协议事件、active consumer 与普通 composer fallback 保持在同一输入协调边界。
 */
class InputEventController {
  private readonly ports: () => InputPorts;
  private readonly exit: () => void;
  private readonly overlay: ((event: InputEvent) => boolean) | null;
  private readonly pointer: Pick<PointerRouter, 'handleEvent'> | null;
  private readonly keyParser = createKeyParser();
  private lastInputAt = 0;
  private pendingEscape: {
    timer: ReturnType<typeof setTimeout>; // 为孤立 ESC 留出终端序列后续字节的短暂到达窗口。
    finish: () => void; // 后续 chunk 或退出接管时释放等待中的 handleChunk。
  } | null = null;

  constructor(options: InputEventControllerOptions) {
    this.ports = options.ports;
    this.exit = options.exit;
    this.overlay = options.overlay || null;
    this.pointer = options.pointer || null;
  }

  /**
   * 解析 stdin 并等待异步路由；孤立 ESC 短暂等待，避免被拆包的粘贴标记误触发取消。
   */
  readonly handleChunk = (chunk: string | Buffer): Promise<void> => {
    this.lastInputAt = Date.now();
    this.cancelEscapeWait();
    const pendingWork: Array<Promise<void>> = [];

    for (const event of this.keyParser.parse(chunk)) {
      const result = this.handleEvent(event);

      if (result) {
        pendingWork.push(result);
      }
    }

    if (this.keyParser.hasPendingEscape()) {
      pendingWork.push(new Promise<void>((resolve, reject) => {
        const timer = setTimeout(async () => {
          this.pendingEscape = null;
          try {
            const event = this.keyParser.flushPendingEscape();
            if (event) await this.handleEvent(event);
            resolve();
          } catch (error) {
            reject(error);
          }
        }, ESCAPE_SEQUENCE_WAIT_MS);
        this.pendingEscape = {timer, finish: resolve};
      }));
    }

    return Promise.all(pendingWork).then(() => undefined);
  };

  /** 停止待定 Esc 的计时交付；下一包继续解析，退出时不再触碰已交还的终端。 */
  cancelEscapeWait(): void {
    if (!this.pendingEscape) return;
    clearTimeout(this.pendingEscape.timer);
    this.pendingEscape.finish();
    this.pendingEscape = null;
  }

  /**
   * 优先消费终端协议事件，再把语义事件交给 resolver 的当前消费者；只有明确放行时才进入 composer fallback。
   */
  readonly handleEvent = (event: InputEvent): Promise<void> | void => {
    this.lastInputAt = Date.now();
    if (this.pointer?.handleEvent(event)) {
      return undefined;
    }

    // 标签浮层属于外壳：它先拿到 Esc，避免浮层打开时中断活动标签正在跑的请求。
    if (this.overlay?.(event)) {
      return undefined;
    }

    const ports = this.ports();
    const consumer = ports.resolver.resolve();

    if (!consumer) {
      return this.handleComposerFallback(event, ports);
    }

    const result = consumer.handleEvent(event);

    if (isPromiseLike(result)) {
      return result.then((handled) => {
        if (handled === false) {
          return this.handleComposerFallback(event, ports);
        }
      });
    }

    return result === false ? this.handleComposerFallback(event, ports) : undefined;
  };

  /**
   * 处理未被 surface 消费的 composer 事件；主响应期 Tab 只选择后续提交模式，其他响应锁仍阻止切换。
   * 普通/计划模式仅在空白边界键入 @ 时打开选择器；粘贴与引用内部编辑保留普通文本语义。
   */
  private handleComposerFallback(event: InputEvent, ports: InputPorts): Promise<void> | void {
    const {appContext} = ports;

    if (event.type === INPUT_EVENTS.OPEN_SUBAGENT_VIEW) {
      ports.openSubagentView();
      return undefined;
    }

    if (event.type === INPUT_EVENTS.TOGGLE_MODEL_TUNING) {
      appContext.openModelTuning();
      ports.render();
      return undefined;
    }

    if (event.type === INPUT_EVENTS.SHIFT_TAB) {
      ports.toggleAllowAllForSession();
      return undefined;
    }

    if (event.type === INPUT_EVENTS.TEXT && event.value === '@' && event.source !== 'paste') {
      const composer = appContext.composerContext.composer;
      const mode = appContext.getInteractionMode();
      const atBoundary = composer.cursor === 0 || /^\s+$/u.test(composer.chars[composer.cursor - 1]);
      const insideMention = composer.fileMentions.some((mention) => mention.start < composer.cursor && composer.cursor < mention.end);

      if ((mode === 'normal' || mode === 'plan') && atBoundary && !insideMention) {
        appContext.composerContext.leaveHistoryBrowsing();
        composerOps.insertText(composer, '@');
        ports.openFilePicker(composer.cursor - 1);
        return undefined;
      }
    }

    if (event.type === INPUT_EVENTS.TAB) {
      if ((!appContext.turnContext.responding || appContext.turnContext.canInterruptAssistantTurn()) && appContext.getMcpBootstrapStatus() !== 'initializing') {
        appContext.cycleInteractionMode();
      }
      ports.render();
      return undefined;
    }

    if (composerOps.applyComposerEditEvent(appContext.composerContext.composer, event)) {
      appContext.composerContext.leaveHistoryBrowsing();
      ports.render();
      return undefined;
    }

    switch (event.type) {
      case INPUT_EVENTS.MOVE_UP:
        if (!appContext.composerContext.browseHistory(-1)) {
          composerOps.moveUp(appContext.composerContext.composer);
        }
        ports.render();
        return undefined;
      case INPUT_EVENTS.MOVE_DOWN:
        if (!appContext.composerContext.browseHistory(1)) {
          composerOps.moveDown(appContext.composerContext.composer);
        }
        ports.render();
        return undefined;
      case INPUT_EVENTS.INSERT_NEWLINE:
        appContext.composerContext.leaveHistoryBrowsing();
        composerOps.insertNewline(appContext.composerContext.composer);
        ports.render();
        return undefined;
      case INPUT_EVENTS.ESCAPE:
        if (appContext.pendingMessageContext.getPending()) {
          appContext.pendingMessageContext.clear();
          ports.render();
          return undefined;
        }
        if (appContext.conversationReferenceContext.getPending()) {
          appContext.conversationReferenceContext.clearPending();
          ports.render();
          return undefined;
        }
        // 选区是最轻的可见状态：先撤掉它，再把 Esc 交给中断语义。
        if (ports.clearTranscriptSelection?.()) {
          ports.render();
          return undefined;
        }
        if (ports.interruptActiveShellCommand()) {
          return undefined;
        }
        ports.interruptActiveTurn();
        return undefined;
      case INPUT_EVENTS.SUBMIT:
        return ports.submitComposer();
      case INPUT_EVENTS.EXIT:
        this.exit();
        return undefined;
      default:
        return undefined;
    }
  }

  /**
   * 返回最近一次输入事件的毫秒时间戳；0 表示本实例尚未收到输入。更新提示的空闲门控读取该值。
   */
  getLastInputAt(): number {
    return this.lastInputAt;
  }
}

function isPromiseLike(value: unknown): value is Promise<boolean | void> {
  return Boolean(value && typeof value === 'object' && 'then' in value && typeof value.then === 'function');
}

export {
  InputEventController
};

export type {
  InputEventControllerOptions,
  InputPorts
};
