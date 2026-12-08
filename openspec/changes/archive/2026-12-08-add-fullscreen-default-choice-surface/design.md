## Context

fullscreen 后端的 footer 只有两条 choice 出口：声明 `question-surface` 的问卷走 question 渲染器，声明 `permission-surface` 的审批走 permission 渲染器，其余 choice 一律回落到 inline 的 `renderChoiceSurface`。这条回落路径目前服务两个调用方：启动更新提示和 MCP prompt 参数收集。它们在整屏后端里会渲染成带圆角边框的居中卡片，还会占用 footer 首行「回到底部」槽位——而该槽位对阻塞 modal 没有意义。

两个既有渲染器各自实现了尺寸与内区计算、极小终端降级、标题、提示行、tab 行与点击区域、选项前缀、行内输入视窗、正文投影、焦点窗口化和布局收尾。再写第三个渲染器会把这些重复变成三份。

约束：

- `src/render/` 是冻结的 inline 后端，inline 的可见输出不得改变。
- 呈现方式是渲染后端的决定，surface 数据不携带后端信息；调用方（自动更新、MCP 参数收集）不应为了后端分叉而改造。
- footer 预算来自 `calculateFooterMaxLines(contentRows, MIN_TRANSCRIPT_ROWS)`，已保证 transcript 至少 3 行；surface 用满剩余预算即天然满足保底。
- 渲染层继续只用 ANSI 与主题 token，不引入第三方 TUI 库。

## Goals / Non-Goals

**Goals:**

- fullscreen 下不再出现 inline 圆角 choice card：无变体的 choice 改由全宽贴底 surface 呈现。
- 把两个既有变体与默认 surface 的共同排版收敛到一份内核，消除三份并行维护。
- 默认 surface 覆盖 choice 的全部可见字段：标题与来源、tabs、正文分区（标签、普通文本或 shell、工作目录 meta）、单选/多选选项、description、行内输入、键位提示。
- 预算不足时的裁剪与窗口化有确定优先级，焦点项和光标始终可见。
- 对 `question-surface` / `permission-surface` 是纯重构，可见输出和行为不变。

**Non-Goals:**

- 不改造 inline 后端，也不删除 inline 的 choice card 渲染器。
- 不改变自动更新、MCP prompt 参数收集的控制器、键位语义或门控逻辑。
- 不把审批的整屏阅读页并入默认 surface。
- 不为 fullscreen 引入滚动条；默认 surface 不承担 transcript 或命令历史滚动。

## Decisions

### D1：分派口径按「后端 + 变体」而不是给调用方加标识

在 `renderFullscreenFooterSurface` 中新增默认分支：`kind === 'choice'` 且没有 `question-surface` / `permission-surface` 变体时，走新的默认 surface。阅读模式（`messageExpanded` 的 permission）已经在 `frame-layout` 的整屏分派里被截走，不会落到 footer。

备选方案是给默认调用方加显式 variant（如 `default-surface`）。否决理由：那要求每个调用方知道自己在哪个后端渲染，而项目已有原则是「呈现方式是渲染后端的决定」，surface 数据保持后端中立；inline 后端的同一份 surface 也必须继续渲染 card。

### D2：内核只抽真正一致的部分

新增 `src/render-fullscreen/footer/choice-surface/chrome.ts`，导出：

- 尺寸与内区计算（28 列阈值、gutter 2/1、安全宽度）与最小行数判定；
- 极小终端降级布局（hint 可选，permission 保持原文案）；
- 标题行（加粗标题 + 弱化来源）；
- 提示行（弱化 + 内区裁剪）；
- tab 行与 `choice_tab` 点击区域；
- 选项前缀（焦点条、`●/○`、`[x]/[ ]`、label 着色）；
- 行内输入占位符解析（`displayPlaceholder` 优先，`Type your answer...` 映射中文）；
- 正文投影（普通折行、shell 提示符与悬挂缩进、工作目录 meta 右对齐）；
- 按焦点的选项单元窗口化；
- 布局收尾（统一 `paintSurfaceRow`、光标列 clamp、无光标时的行回退）。

不抽：审批的行内输入同行/堆叠两态与 `n/total` 计数、审批阅读页、问卷的焦点说明区与 tab 状态文案。这些是变体的真实差异，参数化只会把复杂度转移成大量分支。

命名不用 `frame`：项目里 `frame-layout` / `frame-painter` 指整帧，`chrome` 表示 surface 的共同外观骨架，避免层级混淆。

### D3：默认 surface 的排版沿用既有 choice 语义

自上而下：顶部空白 padding（预算允许时）、标题行、tab 条（如有）、正文分区（`messageTitle` 作弱化标签、正文折行、`messageMeta` 右对齐）、选项列表、底部提示行。

选项默认按「label 一行 + description 下一行弱化」呈现，遵循 `interactive-choice-surface` 既有需求；description 的折行数由实际预算决定，不设固定上限。`optionsTitle` 在完整布局中以弱化文本、无分隔线形式显示（MCP 的剩余参数数量依赖它）；预算不足时与正文分区标签一起省略，避免装饰性标题挤掉正文与选项。

行内输入默认与 label 同行；内区不足以同时容纳 label 与输入时换到下一行并加 `› ` 前缀。该「同行/堆叠」判定抽成内核函数，审批与默认 surface 共用同一阈值。

### D4：预算分配顺序固定

提示行（1 行）、标题行与 tab 行是固定行。存在正文时先为正文保留至少一行，再分配选项；完整布局放不下分区标签、正文与全部选项时切紧凑布局：省略两个分区标题，把正文标题并入正文首行。正文被裁剪时末行标注剩余行数，标注宽度在裁剪正文末行之前结清，避免被行绘制再次裁掉。选项围绕焦点窗口化并保持原始顺序。极小终端（宽度 < 28 或预算 < 6）退化为单行尺寸提示 + Esc。

### D5：两步落地，先把重构做成可回滚的独立步骤

第一步只抽内核并改造两个既有变体，验收标准是可见输出逐行等价；第二步新增默认 surface 并接入分派。任一歩出问题都能单独回退，不会把「重构回归」和「新功能缺陷」混在一次提交里。

### D6：交互层零改动

自动更新与 MCP 参数收集继续返回不带 variant 的 choice surface，键位处理、默认焦点、门控、持久化全部不动。唯一变化是 fullscreen 下渲染成什么样子。

## Risks / Trade-offs

- [重构改变既有变体的像素输出] → 以「逐行等价」为验收标准，先做纯重构步骤；重点核对 gutter、光标列、窗口化起点与点击区域。
- [默认 surface 在矮终端丢掉正文或分区标题] → 正文至少保留一行；分区标题属于可省略项，紧凑布局把正文标题并入首行，优先保住正文与选项。
- [description 随预算增长导致窗口化更激进] → 描述完整折行但只在剩余预算内显示；焦点项始终优先，其它选项按预算窗口化。
- [MCP 参数收集的行内输入光标错位] → 光标列统一由内核收尾函数 clamp，并补纯函数测试覆盖窄宽度与长输入尾部省略。
- [自动更新提示难以端到端手验] → 控制器的既有测试覆盖决策与门控；渲染层补纯函数测试（标题、选项、描述、窗口化、光标、极小终端），手工验证用 MCP 参数收集承担真机路径。
- [default surface 与审批在窄屏下的行为分叉] → 只共享判定与阈值函数，不共享布局算法；分叉点显式写在 design 中，避免以后误以为两者等价。

## Migration Plan

1. 抽内核，改造 question / permission，验证无行为变化。
2. 新增默认 surface，接入 footer 分派，验证两个调用方。
3. 全量 `npm run typecheck`、`npm test`、JS 语法检查，配合手工验证。
4. 回滚策略：两步各自独立，分别 revert 即可；inline 后端与交互层不受影响。

## Open Questions

- 极小终端文案是否统一带 hint：目前 permission 保持「窗口太小 · Esc 取消」，question 与默认 surface 带操作提示；统一会改变审批的可见文案，本次不动。
- 默认 surface 是否需要独立滚动条：当前内容规模（更新提示三选项、MCP 单参数）不需要，若未来出现长 option 列表再评估。
