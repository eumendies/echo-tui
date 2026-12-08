import type {InputEvent, MouseWheelDirection} from '../../types/input';
import type {PointerClickTarget, PointerWheelTarget} from '../../types/pointer';

/** 控制器操作的结果；只有显式 false 表示按键应回退到 composer。 */
type UiControllerResult = boolean | void | Promise<boolean | void>;

/**
 * 模式无关的 UI 控制器契约。
 *
 * 快照只描述候选视图，不证明它已绘制或取得输入；键盘和指针能力按实际行为声明。
 * 语义目标由现有路由验证后提供，控制器不读取终端坐标或依赖 renderer。
 */
type UiController<View> = {
  readonly id: string; // 控制器与输入仲裁、指针帧共享的稳定身份。
  getView(): View | null; // 当前候选视图的纯数据；未打开时返回 null。
  isActive?(): boolean; // 是否接管会话键盘；不接管键盘的控制器省略。
  handleEvent?(event: InputEvent): UiControllerResult; // 处理键盘语义；缺省表示没有键盘能力。
  readonly isModal?: boolean; // 是否为阻塞式提示，与视图存在及键盘能力独立。
  canHandlePointer?(): boolean; // 当前状态是否允许已声明的点击能力。
  handlePointer?(target: PointerClickTarget, phase: 'hover' | 'activate'): UiControllerResult; // 处理已验证的语义点击或 hover。
  canHandleWheel?(): boolean; // 当前状态是否允许已声明的滚轮能力。
  handleWheel?(target: PointerWheelTarget, direction: MouseWheelDirection): UiControllerResult; // 处理已验证的语义滚轮。
};

/** 参与输入仲裁的控制器必须同时提供活跃判定和键盘处理。 */
type UiInputController<View> = UiController<View> & {
  isActive(): boolean; // 当前是否接管会话输入。
  handleEvent(event: InputEvent): UiControllerResult; // 获胜后的语义按键入口。
};

export type {UiController, UiControllerResult, UiInputController};
