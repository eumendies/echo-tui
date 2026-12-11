import type {MouseWheelDirection} from './input';
import type {FooterMouseTarget} from './render';

/** composer 区域的可交互控件：回到底部按钮与 status line 的五个可点段。 */
export type ComposerControlId = 'scroll_bottom' | 'model' | 'effort' | 'session' | 'context' | 'dir';

/** 会话窗口内控件可表达的动作。 */
export type TranscriptAction = 'toggle_collapse' | 'copy_record' | 'select';

/**
 * 标签栏与标签浮层的动作。
 *
 * 这些动作由标签栏的 pointer owner 翻译成标签生命周期事务；标签键盘快捷键映射到同一组
 * 动作（见 tab-bar-controller 的快捷键分派），因此不引入第二套标签语义。
 */
export type TabPointerAction =
  | 'activate' // 激活某个标签。
  | 'menu-row' // 溢出列表里的某一行：点击语义与 activate 相同，但 hover 身份必须与标签槽位区分。
  | 'close' // 请求关闭该标签。
  | 'new' // 新建标签。
  | 'list' // 打开或关闭溢出列表。
  | 'dismiss' // 点击浮层矩形之外：关闭浮层。
  | 'confirm-close' // 确认关闭。
  | 'cancel-close'; // 取消关闭。

/** 滚轮作用的栏位：footer 左栏列表、右栏预览、会话窗口或状态栏浮层。 */
export type PointerWheelPane = 'list' | 'secondary' | 'transcript' | 'popover';

/**
 * 区域的坐标空间，与交互种类正交。
 *
 * `footer` 的行相对 footer（0-based），`screen` 的行是屏幕绝对（1-based）；
 * 命中前由路由层按该标签分别归一化。
 */
export type PointerSpace = 'footer' | 'screen';

/** 可点区域的语义目标；command 分支内嵌既有 command target，保证 8 种 surface 的鼠标语义零迁移。 */
export type PointerClickTarget =
  | {kind: 'command'; target: FooterMouseTarget} // command session / choice / file picker 的既有语义目标。
  | {kind: 'composer'; control: ComposerControlId} // composer 及其附属控件。
  | {kind: 'transcript'; action: TranscriptAction; key?: string} // 会话窗口内控件。
  | {kind: 'popover'; action: 'dismiss'} // fullscreen 浮层：关闭遮罩。
  | {kind: 'popover'; action: 'select'; index: number} // fullscreen 浮层：选择某一项，index 必填。
  | {kind: 'notice'; instance: number} // fullscreen 通知卡片：按代次识别被点击的通知。
  | {kind: 'tab'; action: TabPointerAction; id?: string}; // 标签栏与标签浮层：id 只在指向具体标签时提供。

/** 可滚区域的语义目标：按栏位区分。 */
export type PointerWheelTarget = {pane: PointerWheelPane};

/** 区域矩形；行单位由所属区域的 `space` 决定，列恒为 1-based。 */
export type PointerRect = {
  rowStart: number; // 起始行，含端点。
  rowEnd: number; // 结束行，含端点。
  columnStart: number; // 1-based 起始列，含端点。
  columnEnd: number; // 1-based 结束列，含端点。
};

/** hover 语义：select 会派发处理器（沿用列表跟随），highlight 只改视觉。 */
export type PointerRegionHover = 'select' | 'highlight';

/** 拖拽坐标：屏幕绝对 1-based 行列，由路由层原样透传，钳制交给目标自己。 */
export type PointerDragPoint = {
  row: number; // 屏幕绝对行，1-based。
  column: number; // 屏幕绝对列，1-based。
};

/** 正常手势需要实际坐标；恢复或取消没有可用的新坐标。 */
type PointerDragArguments =
  | [phase: 'start' | 'move' | 'end', point: PointerDragPoint] // 正常拖选携带本次事件坐标。
  | [phase: 'recover' | 'cancel']; // 恢复或取消只通知手势阶段。

/** 拖拽阶段：正常手势使用 start/move/end；丢失释放时恢复或取消。 */
export type PointerDragPhase = PointerDragArguments[0];

/**
 * 一个可鼠标交互的矩形区域：只有「可点」与「可滚」两类。
 *
 * 坐标空间写在区域自身上（`space`），因此单个列表即可表达全部区域；
 * 身份（`owner`）由产出方在知道归属时一次性补齐，路由层不再注入。
 */
export type PointerRegion =
  | (PointerRect & {
    kind: 'click'; // 可点击（含 hover）区域。
    space: PointerSpace; // 行坐标所在的坐标空间。
    owner: string; // 归属处理器身份；是否可执行由注册表的解析结果决定。
    target: PointerClickTarget; // 命中后交给处理器的语义目标。
    hover?: PointerRegionHover; // 缺省表示不可 hover。
  })
  | (PointerRect & {
    kind: 'wheel'; // 可滚动区域。
    space: PointerSpace;
    owner: string;
    target: PointerWheelTarget;
  });

/**
 * 一帧的指针投影；区域与版本绑定，新帧使旧区域失效。
 *
 * 行单位由每条区域的 `space` 决定：`footer` 归一化为 `event.row - footerTopRow`，
 * `screen` 直接使用终端报告的行（两者都是 1-based 绝对行的减法与直比）。
 */
export type PointerFrame = {
  version: number; // 单调递增的渲染帧版本。
  footerCursorRow: number; // 光标在 footer 内的 0-based 行；仅用于由 CPR 反推 footer 原点。
  footerCursorColumn: number; // 光标在 footer 内的 0-based 列；仅用于校验 CPR 回复确属本帧。
  footerTopStable: boolean; // footer 顶部物理位置是否未变，可复用既有校准。
  footerTopRow?: number; // footer 首行的屏幕绝对 1-based 行；提供时免 CPR。
  regions: PointerRegion[]; // 本帧全部区域；数组顺序即层级，后写者在上。
};

/** 指针处理的结果只用于处理异步失败；布尔值不像按键结果那样影响后续路由。 */
export type PointerHandlerResult = boolean | void | Promise<boolean | void>;

/**
 * 指针处理器：按语义目标执行动作。
 * `matches` 用于解析无法枚举的稳定身份（例如当前 command session），
 * 同时充当"该 owner 当前是否可执行"的判定。
 */
export type PointerHandler = {
  id: string; // 处理器稳定身份。
  matches?: (owner: string) => boolean; // 按规则匹配动态 owner；精确 id 匹配优先于它。
  handlePointer?: (target: PointerClickTarget, phase: 'hover' | 'activate') => PointerHandlerResult; // 点击与 hover 入口。
  handleWheel?: (target: PointerWheelTarget, direction: MouseWheelDirection) => PointerHandlerResult; // 滚轮入口；命中已由身份解析决定，返回值不改变路由。
  handleSelection?: (...args: PointerDragArguments) => void; // 拖拽入口；正常阶段带坐标，恢复和取消不带坐标。
};

/** 指针处理器注册入口：只暴露「注册并返回注销函数」，不泄漏注册表的存储细节。 */
export type PointerHandlerSink = {
  register: (handler: PointerHandler) => () => void; // 返回注销函数；重复 id 覆盖前一个。
};
