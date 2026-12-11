import type { INPUT_EVENTS } from '../input/event-types';

export type InputEventType = (typeof INPUT_EVENTS)[keyof typeof INPUT_EVENTS];

export type ControlInputEventType = Exclude<
  InputEventType,
  typeof INPUT_EVENTS.TEXT | typeof INPUT_EVENTS.UNKNOWN | typeof INPUT_EVENTS.MOUSE | typeof INPUT_EVENTS.MOUSE_WHEEL | typeof INPUT_EVENTS.CURSOR_POSITION | typeof INPUT_EVENTS.SELECT_TAB
>;

export type TextInputEvent = {
  type: typeof INPUT_EVENTS.TEXT; // 交给当前输入消费者的普通文本事件。
  value: string; // 原始文本内容；粘贴换行已统一为 LF。
  source?: 'paste'; // bracketed paste 的明确来源；缺省不推测终端是否粘贴。
};

export type UnknownInputEvent = {
  type: typeof INPUT_EVENTS.UNKNOWN;
  raw?: string;
};

export type ControlInputEvent = {
  type: ControlInputEventType;
};

export type SelectTabInputEvent = {
  type: typeof INPUT_EVENTS.SELECT_TAB; // 标签直跳：把 Alt+数字 翻译成「第 N 个标签」。
  index: number; // 目标标签的 1-based 序号；越界判定属于外壳，parser 只负责取数。
};

export type MouseInputEvent = {
  type: typeof INPUT_EVENTS.MOUSE; // 标识该事件来自终端 SGR 鼠标报告。
  phase: 'move' | 'down' | 'up'; // 鼠标移动、按键按下或按键释放的报告阶段。
  button: 'left' | 'middle' | 'right' | 'none' | 'other'; // 仅无按键移动为 none；未知按键归为 other。
  column: number; // 终端屏幕 1-based 列坐标，解析器已拒绝非正数。
  row: number; // 终端屏幕 1-based 行坐标，解析器已拒绝非正数。
  shift: boolean; // 报告中是否包含 Shift 修饰键。
  alt: boolean; // 报告中是否包含 Alt 修饰键。
  ctrl: boolean; // 报告中是否包含 Ctrl 修饰键。
};

export type MouseWheelDirection = 'up' | 'down';

export type MouseWheelInputEvent = {
  type: typeof INPUT_EVENTS.MOUSE_WHEEL; // 独立于鼠标点击/移动的垂直滚轮报告。
  direction: MouseWheelDirection; // 一个报告仅对应一个离散方向步长。
  column: number; // 终端屏幕 1-based 列坐标。
  row: number; // 终端屏幕 1-based 行坐标。
};

export type CursorPositionInputEvent = {
  type: typeof INPUT_EVENTS.CURSOR_POSITION; // 标识终端对 cursor position query 的 CPR 回复。
  column: number; // 终端屏幕 1-based 光标列坐标。
  row: number; // 终端屏幕 1-based 光标行坐标。
};

export type InputEvent = TextInputEvent | UnknownInputEvent | ControlInputEvent | SelectTabInputEvent | MouseInputEvent | MouseWheelInputEvent | CursorPositionInputEvent;
