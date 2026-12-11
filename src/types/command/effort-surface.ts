import type {ReasoningEffort} from '../agent';

/** 单个推理档位：value 用于提交，label 用于轨道短标签，description 用于说明行。 */
export type EffortCommandOption = {
  value: ReasoningEffort; // 提交给 selectEffort 的领域值。
  label: string; // 轨道下方的大写短标签。
  description: string; // 当前档位的说明文本。
};

/** fullscreen `/effort` 的全宽面板快照；applied 与 selected 分别表达已应用和预览档位。 */
export type EffortCommandSurface = {
  kind: 'effort'; // 与共享 scale 卡片区分，供 fullscreen footer 分派。
  modelLabel: string; // 标题中的当前模型名。
  appliedIndex: number; // 已应用的档位下标。
  selectedIndex: number; // 当前预览的档位下标。
  options: EffortCommandOption[]; // 固定按 reasoning effort 顺序排列。
};
