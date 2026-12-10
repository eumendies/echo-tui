import type { TerminalController } from '../types/app';
import { disableAutoWrap, disableBracketedPaste, disableMouseTracking, enableAutoWrap, enableBracketedPaste, enableMouseTracking, enableWheelTracking, enterAlternateScreen, leaveAlternateScreen, requestCursorPosition, reset, showCursor } from './ansi';

import type { MouseTrackingMode } from '../types/app';

type SetupTerminalOptions = {
  fullscreen?: boolean; // 为 true 且在真实 TTY 中时进入 alternate screen，退出时统一离开。
};

// stdout 在非 TTY 场景可能没有 columns/rows，给渲染层一个稳定 fallback。
/**
 * 读取当前终端尺寸；在非 TTY 场景下提供稳定 fallback。
 *
 */
export function getSize(output: NodeJS.WriteStream = process.stdout): {columns: number; rows: number} {
  return {
    columns: output.columns || 80,
    rows: output.rows || 24
  };
}

/**
 * 配置 raw mode、输入编码和退出清理逻辑，并返回供 app 层使用的终端能力封装。
 *
 */
export function setupTerminal(
  input: NodeJS.ReadStream = process.stdin,
  output: NodeJS.WriteStream = process.stdout,
  options: SetupTerminalOptions = {}
): TerminalController {
  // 记录进入应用前的状态，退出时尽量还原，不把用户终端留在 raw mode。
  const wasRaw = Boolean(input.isRaw);
  const wasPaused = input.isPaused ? input.isPaused() : false;
  // 非 TTY 无法安全切换屏幕，静默降级为就地输出。
  const alternateScreen = Boolean(options.fullscreen) && output.isTTY;
  let cleaned = false;
  let mouseTracking: MouseTrackingMode = 'off';

  if (input.isTTY && typeof input.setRawMode === 'function') {
    input.setRawMode(true);
  }

  if (typeof input.setEncoding === 'function') {
    input.setEncoding('utf8');
  }

  if (typeof input.resume === 'function') {
    input.resume();
  }

  if (alternateScreen) {
    // 进入必须在首帧之前，退出统一收在 cleanup；顺序与 bracketed paste 初始化保持一致。
    // 同时关闭自动换行：整帧绘制按物理行定位，折行会让后续行整体失步。
    output.write(enterAlternateScreen() + disableAutoWrap());
  }

  if (output.isTTY) {
    output.write(enableBracketedPaste());
  }

  /**
   * 恢复终端状态，只执行一次，避免重复切换 raw mode 或重复写 ANSI reset。
   */
  function cleanup(): void {
    // cleanup 可能来自快捷键、signal 或 process exit；只执行一次避免重复写状态。
    if (cleaned) {
      return;
    }
    cleaned = true;

    // alternate screen 必须在鼠标与粘贴模式关闭之后、光标恢复之前退出，避免序列落进已交还的屏幕。
    output.write((output.isTTY ? `${disableMouseTracking()}${disableBracketedPaste()}` : '')
      + (alternateScreen ? enableAutoWrap() : '')
      + (alternateScreen ? leaveAlternateScreen() : '')
      + showCursor()
      + reset());
    mouseTracking = 'off';

    if (input.isTTY && typeof input.setRawMode === 'function') {
      input.setRawMode(wasRaw);
    }

    if (wasPaused && typeof input.pause === 'function') {
      input.pause();
    }

    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    process.off('exit', cleanup);
  }

  /**
   * 在进程信号触发时先恢复终端，再退出当前进程。
   */
  function onSignal(): void {
    // 先恢复终端，再交给进程退出。raw mode 下这一步很关键。
    cleanup();
    process.exit(0);
  }

  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  process.once('exit', cleanup);

  return {
    cleanup,
    getSize: () => getSize(output),
    /**
     * 仅在真实 TTY 中切换鼠标报告；同模式去重，清理后不再写入。
     * 写入可能同步触发重绘或清理，先更新本地状态避免重入覆盖较新的终端状态。
     */
    setMouseTracking(mode: MouseTrackingMode): void {
      if (cleaned) return;
      const supported = input.isTTY && output.isTTY;
      const next: MouseTrackingMode = supported && (mode === 'move' || mode === 'buttons') ? mode : 'off';
      if (next === mouseTracking) return;
      // 先关闭旧模式再开启新模式，避免 1003 与 1000 叠加导致重复上报。
      const disable = mouseTracking === 'off' ? '' : disableMouseTracking();
      const enable = next === 'off' ? '' : next === 'move' ? enableMouseTracking() : enableWheelTracking();
      mouseTracking = next;
      output.write(disable + enable);
    },
    /** 请求 CPR 前确认终端仍可交互；调用方以 false 作为安全降级信号。 */
    requestCursorPosition(): boolean {
      if (!input.isTTY || !output.isTTY || cleaned) return false;
      output.write(requestCursorPosition());
      return true;
    },
    /**
     * 写一条零宽终端序列（OSC 52 等），返回是否真的写出。
     *
     * 只接受不改变光标与屏幕内容、不参与行宽计算的序列；非 TTY 输出（重定向、headless）
     * 直接返回 false，避免把控制字节写进日志或管道。
     */
    writeSequence(sequence: string): boolean {
      if (!output.isTTY || cleaned) return false;
      output.write(sequence);
      return true;
    }
  };
}
