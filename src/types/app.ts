import type {InputEvent} from './input';

export type TerminalController = {
  getSize: () => {columns: number; rows: number};
  setMouseTracking: (mode: MouseTrackingMode) => void;
  requestCursorPosition: () => boolean;
  cleanup: () => void;
};

/** 终端鼠标报告模式：off 关闭，buttons 只报按键/滚轮，move 额外追踪 hover 移动。 */
export type MouseTrackingMode = 'off' | 'buttons' | 'move';

export type AppController = {
  exit: () => void;
  handleChunk: (chunk: string | Buffer) => Promise<void>;
  handleEvent: (event: InputEvent) => Promise<void> | void;
  render: () => void;
  renderResizeRecovery: () => void;
  start: () => void;
};
