import type {RenderMode} from '../../config/app-settings-config';
import type {TuiTheme} from '../../config/theme-config';
import type {CommandSurface, MatchableCommandHandler, SurfaceScrollMetrics, SurfaceViewport} from '../../types/command';
import type {AppRenderer} from '../../types/render';
import type {InputConsumer} from '../active-input-resolver';
import type {NoticeSink} from '../notice-emitter';
import type {PointerHandlerRegistry} from '../pointer/handler-registry';
import type {ViewportScrollPort} from '../render-coordinator';

/** 本次进程的有效 UI 模式；启动时按配置与终端能力决定一次，运行期不再读取配置。 */
type UiModeId = 'inline' | 'fullscreen';

/**
 * 可滚动 surface 的呈现形态与内容区高度。
 *
 * 命令端口计算滚动上界与 renderer 实际排版必须读同一份推导，否则 surface 末行滚不到、
 * resize 之后的上界也会与实际可用行数脱节。
 */
type SurfacePolicy = {
  presentation: (surface: CommandSurface) => 'surface' | 'page'; // footer surface 还是整屏页面。
  bodyHeight: (rows: number, surface: CommandSurface) => number; // 当前终端行数下该 surface 的可用内容行。
  // 后端专属的滚动上界推导；缺省时使用共享 surfaceScrollMetrics。
  scrollMetrics?: (surface: CommandSurface, viewport: SurfaceViewport, options?: {theme?: TuiTheme}) => SurfaceScrollMetrics;
};

/** 终端交还后的收尾显示策略：inline 需要补一行，fullscreen 的 alternate screen 已恢复宿主画面。 */
type UiExitPolicy = {
  writeFinalNewline: boolean; // 清理终端后是否向宿主屏幕补一个换行。
};

/**
 * 一种模式装配出来的全部 UI 能力。
 *
 * 共享装配只按这里提供的窄接口接线，不区分具体后端：renderer、surface 策略、命令表、
 * 退出显示与专属交互都来自同一次模式选择。inline 的专属交互为空实现，因此共享装配
 * 不需要知道哪些对象「被创建但不会被使用」。
 */
type UiMode = {
  id: UiModeId; // 有效模式标识，同时决定终端是否进入 alternate screen。
  renderer: AppRenderer; // 该后端唯一的绘制出口。
  surfacePolicy: SurfacePolicy; // 与 renderer 同源的呈现与预算推导。
  selectCommandHandlers: (defaults: MatchableCommandHandler[]) => MatchableCommandHandler[]; // 命令覆盖；执行、识别与建议共用返回结果。
  exit: UiExitPolicy; // 终端交还后的收尾显示策略。
  noticeSink: NoticeSink | null; // 瞬时通知出口；inline 为 null，通知退化为 transcript 记录。
  inputConsumers: readonly InputConsumer[]; // 插入共享优先级链固定位置的模式专属消费者。
  viewport?: ViewportScrollPort; // 仅 fullscreen 提供的会话视口；滚动帧仍由协调器统一发布。
  registerPointerHandlers: (registry: PointerHandlerRegistry) => void; // 模式专属指针处理；inline 不注册任何 owner。
  tickNotices: (elapsedMs: number) => void; // 推进通知驻留计时；输入被接管时冻结并在到期时请求重绘。
  clearSelection: () => boolean; // 清除会话窗口选区；返回是否真的清掉了可见选区。
  stopInteractions: () => void; // 终端交还前停止模式专属的持续动作（拖选自动滚动等）。
};

/**
 * 选择本次进程的有效模式。
 *
 * fullscreen 需要完整的交互式终端：stdin 或 stdout 任一不是 TTY 都退回 inline，
 * 避免把光标控制序列写进管道，或在没有输入通道时占用 alternate screen。
 */
function selectUiMode(renderMode: RenderMode, input: {isTTY?: boolean}, output: {isTTY?: boolean}): UiModeId {
  return renderMode === 'fullscreen' && Boolean(input.isTTY && output.isTTY) ? 'fullscreen' : 'inline';
}

export {selectUiMode};

export type {SurfacePolicy, UiExitPolicy, UiMode, UiModeId};
