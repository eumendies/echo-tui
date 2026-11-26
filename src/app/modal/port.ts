import type {CommandSurface} from '../../types/command';
import type {InputEvent} from '../../types/input';

/**
 * 阻塞式提示面板的输入端口：挂起期间独占键盘，并向 footer 投影一个 surface。
 *
 * 只表达领域能力，不含渲染层类型（鼠标 target、指针区域）与仲裁链位置（消费者 id、modal 标记）；
 * 这些由组合根在接入时补齐，面板本身不感知自己在链路中的位置。
 */
type ModalPromptPort = {
  hasActiveRequest(): boolean; // 是否有挂起的用户决定；与消费者 isActive 同义。
  getSurface(): CommandSurface | null; // 投影到 footer 的面板数据；无面板时返回 null。
  handleEvent(event: InputEvent): boolean | void; // 独占期间的键盘语义；返回 false 表示交回下层。
};

export type {
  ModalPromptPort
};
