import type {MouseWheelDirection} from './input';
import type {FooterMouseTarget} from './render';

/** composer 自身的可交互控件；本变更只定义身份，不实现任何控件。 */
export type ComposerControlId = 'scroll_bottom';

/** 会话窗口内控件可表达的动作；本变更只定义身份，不实现任何控件。 */
export type TranscriptAction = 'toggle_collapse' | 'copy_record';

/** 滚轮作用的栏位：footer 右栏预览，或会话窗口本体。 */
export type PointerWheelPane = 'secondary' | 'transcript';

/**
 * 指针语义目标：可判别、可序列化，不含回调。
 * command 分支直接复用既有 command pointer target，保证 8 种 surface 的鼠标语义零迁移。
 */
export type PointerTarget =
  | {kind: 'command'; target: FooterMouseTarget} // command session / choice / file picker 的既有语义目标。
  | {kind: 'composer'; control: ComposerControlId} // composer 及其附属控件；本变更不产出。
  | {kind: 'transcript'; action: TranscriptAction; key?: string} // 会话窗口内控件；本变更不产出。
  | {kind: 'wheel'; pane: PointerWheelPane}; // 滚轮区域，按栏位区分。

/** hover 语义：select 会派发处理器（沿用列表跟随），highlight 只改视觉。 */
export type PointerRegionHover = 'select' | 'highlight';

/**
 * 一个可鼠标交互的矩形区域。
 *
 * footerRegions 的行相对 footer（0-based），screenRegions 的行是屏幕绝对 1-based；
 * 两者在命中前由路由层统一归一化为屏幕绝对坐标。
 */
export type PointerRegion = {
  owner: string; // 归属处理器身份；是否可执行由注册表的解析结果决定。
  target: PointerTarget; // 命中后交给处理器的语义目标。
  rowStart: number; // 起始行，含端点。
  rowEnd: number; // 结束行，含端点。
  columnStart: number; // 1-based 起始列，含端点。
  columnEnd: number; // 1-based 结束列，含端点。
  hover?: PointerRegionHover; // 缺省表示不可 hover。
};

/**
 * 一帧的指针投影；区域与版本绑定，新帧使旧区域失效。
 *
 * 行单位：`footerRegions` 是 footer 相对 0-based，`screenRegions` 是屏幕绝对 1-based；
 * 前者归一化为 `event.row - footerTopRow`（终端鼠标报告的行也是 1-based 绝对行）。
 */
export type PointerFrame = {
  version: number; // 单调递增的渲染帧版本。
  footerCursorRow: number; // 光标在 footer 内的 0-based 行；仅用于由 CPR 反推 footer 原点。
  footerCursorColumn: number; // 光标在 footer 内的 0-based 列；仅用于校验 CPR 回复确属本帧。
  footerTopStable: boolean; // footer 顶部物理位置是否未变，可复用既有校准。
  footerTopRow?: number; // footer 首行的屏幕绝对 1-based 行；提供时免 CPR。
  footerRegions: PointerRegion[]; // 行相对 footer（0-based）。
  screenRegions: PointerRegion[]; // 行列均为屏幕绝对（1-based）。
};

/**
 * 指针处理器：按语义目标执行动作。
 * `matches` 用于解析无法枚举的稳定身份（例如当前 command session），
 * 同时充当"该 owner 当前是否可执行"的判定。
 */
export type PointerHandler = {
  id: string; // 处理器稳定身份。
  matches?: (owner: string) => boolean; // 按规则匹配动态 owner；精确 id 匹配优先于它。
  handlePointer?: (target: PointerTarget, phase: 'hover' | 'activate') => void | Promise<void>; // 点击与 hover 入口。
  handleWheel?: (target: PointerTarget, direction: MouseWheelDirection) => void | Promise<void>; // 滚轮入口；命中已由身份解析决定，无需回报是否接受。
};
