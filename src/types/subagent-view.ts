import type {ReasoningEffort, SubagentActivity} from './agent';
import type {SubagentTranscriptRecord} from './transcript';

/** 运行时提供的子 Agent 活动事实，不包含任何窗口布局或格式化文本。 */
export type SubagentRunActivity = {
  agentName: string; // 活动注册表提供的 Agent 名称。
  argumentsText?: string; // 当前工具调用的原始参数，缺省表示没有工具参数。
  draft?: string; // 尚未写入 transcript 的 reasoning 或 assistant 草稿。
  elapsedMs: number; // 读取瞬间距 run 开始的毫秒数。
  model?: string; // 子运行实际模型，缺省时由展示方决定回退。
  phase: SubagentActivity['phase']; // 当前 provider、流式、工具或审批阶段。
  reasoningEffort?: ReasoningEffort; // 子运行实际生效的推理强度。
  task: string; // 当前委派任务原文。
  toolName?: string; // tool 阶段的内部工具名。
};

/** 一个 run 的索引事实；稳定记录仍由窗口缓存持有。 */
export type SubagentViewRun = {
  runId: string; // 运行身份，也是选择与增量缓存的键。
  start: SubagentTranscriptRecord | null; // 已知 start 原始记录；旧历史不完整时可能缺省。
  terminal: SubagentTranscriptRecord | null; // 已知完成、失败或取消记录；未结束或历史不完整时为空。
  activity: SubagentRunActivity | null; // 本次快照读取的瞬时活动；终态或不可确认时为空。
};

/** 一次窗口投影使用的语义快照；记录数组只读复用当前 run 缓存。 */
export type SubagentViewSnapshot = {
  selectedRun: SubagentViewRun; // 当前观看的 run，引用 runs 中的同一个条目。
  runs: SubagentViewRun[]; // 按首次出现顺序排列的 run 事实，不包含其他 run 的正文副本。
  records: SubagentTranscriptRecord[]; // 当前 run 的缓存引用，消费者不得修改或持久保存。
};
