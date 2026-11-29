## Context

`UserQuestionPrompt` 已负责多题草稿、tab、单选/多选、Other 输入、提交校验和取消语义，并通过 `ChoiceCommandSurface` 投影到 footer。fullscreen 当前把该 surface 交给通用 `renderChoiceSurface`，因此显示为带边框的 choice card；demo 则把同一组信息排成全宽底部面板，并在上方保留可滚动的会话。

这次改动只处理呈现与鼠标滚轮路由，不重写问答状态机。关键限制：

- fullscreen 已有 `MIN_TRANSCRIPT_ROWS`、footer 预算和视口滚轮区域，不能把提问改成整屏页面或遮挡型 overlay。
- inline 由终端自身维护历史，不能复用 fullscreen 的 transcript 窗口高度和滚动逻辑。
- 第一版不支持 PgUp/PgDn；键盘事件仍由现有 user-question modal 消费。

## Goals / Non-Goals

**Goals:**

- fullscreen 的 `ask_user_questions` 题目页/提交页使用全宽底部 question panel。
- 面板高度按内容自适应，受 fullscreen footer 预算约束，并始终给 transcript 保留至少 `MIN_TRANSCRIPT_ROWS`；焦点说明只保留单行预览，超出部分不展示。
- 面板活跃时鼠标滚轮仍可滚动 transcript；面板选项区不因滚轮改变选择。
- inline 和其他 choice 使用方保持现状。

**Non-Goals:**

- 不支持 PgUp/PgDn 回看，不改变现有键盘事件与 question modal 的按键语义。
- 不改变问题参数、答案结构、队列、取消、tool result 或子 Agent 等待逻辑。
- 不把提问做成真正覆盖 transcript 的浮层，也不新增全屏 page surface。
- 不重做 tool approval、auto update、MCP prompt-input 的 choice 布局。

## Decisions

### D1. 用 choice surface 的可选 variant 表达 fullscreen 面板

`ChoiceCommandSurface` 增加可选 `variant: 'question-panel'`；`UserQuestionPrompt` 在题目页和提交页声明该 variant。fullscreen `renderFullscreenFooterSurface`（`footer/surface.ts`）检测该 variant 后调用新 renderer；其他 command surface 仍委托 `renderCommandSurface`，inline 和其他 choice 继续调用 `renderChoiceSurface`。

**为什么不新增 surface kind**：现有问答状态机、输入和 tool result 都以 choice 为边界；新增 kind 会扩散到 modal port、pointer target、inline 渲染和测试。variant 只影响 fullscreen 呈现，保持领域协议稳定。

### D2. 全宽底部面板，内容驱动高度

面板行由内容生成：空白顶部 padding、tab、问题正文、选项、Other、焦点说明预览、校验/提示。面板使用 `codeBackground` 全宽底色；左右 gutter 保持面板底色，焦点项只在内区使用 `selectionBackground` 与 `▌`。tab 使用无方括号文本，完成态加后缀 `✓`；选项列表只显示 label，焦点说明在列表下方显示一行预览，不提供独立详情视图。默认 choice card 的边框和分区标题不再出现在该 variant。

面板高度由内容决定并受 fullscreen footer 预算约束；`windowRows = rows - panelLines`，且不得小于 `MIN_TRANSCRIPT_ROWS`。列表只保留 label，说明预览占用一行；超出预览行的说明直接截为一行的预览，不再进入独立详情。极小终端退化为单行尺寸提示，`Esc` 仍可取消。

### D3. 只替换呈现，不复制问答状态机

题目进度、tab 状态、单选/多选 marker、选项顺序、description、Other 光标和提交页摘要都由现有 `ChoiceCommandSurface` 投影。新 renderer 只负责排版、宽度裁剪、焦点光标和点击候选，不读取 `UserQuestionPrompt` 内部字段。

### D4. 鼠标滚轮保留 transcript 能力

question panel 仍是 footer surface，不遮挡 transcript 的视口滚轮区域。pointer 路由在 wheel 事件上允许 active user-question consumer 未声明的滚轮目标继续落到 fullscreen viewport；面板内的选项/tab/提示行不发布滚轮区域。

- 滚轮在 transcript：按现有 `fullscreen-transcript-viewport` 的步长、钳制和回看态处理。
- 滚轮在面板：不改变 focus、选中、草稿、tab 或提交状态。
- 第一版不注册 PgUp/PgDn；这些按键仍由现有 modal 消费且不产生回看。

### D5. 保持默认 choice 与 inline 的契约

默认 choice card 的边框、focus 语言、option 顺序、description 换行和高度裁剪保持原样。question-panel 是 fullscreen 专用例外；inline 即使收到 variant 也继续使用现有 card 布局，不改变现有 golden 输出。

## Risks / Trade-offs

- [风险] question-panel 与通用 choice card 的 spec 冲突 → 在 `interactive-choice-surface` 明确 variant 例外，默认 card 规则保持不变。
- [风险] 面板高度挤掉 transcript 或 Other 光标越界 → 使用内容高度 + 上限 + `MIN_TRANSCRIPT_ROWS`，并测试 120×24、80×24 和窄屏。
- [风险] active modal 阻断滚轮 → 单测/场景测试验证 wheel 落在 transcript 时仍发布并命中视口区域。
- [风险] 复制 demo 的临时输入/会话逻辑造成漂移 → 只移植布局计算；状态和答案仍由 `UserQuestionPrompt` 提供。
- [权衡] 第一版不支持 PgUp/PgDn → 先完成鼠标回看，键盘回看留给后续独立 change。

## Migration Plan

- 无数据迁移。
- 顺序：surface variant 与 renderer → frame-layout 分派 → 视口滚轮路由 → 测试 → 文档与完整验证。
- 回滚：移除 question-panel 分派即回到现有 choice card；variant 字段可保留但不再消费。

## Open Questions

- 面板是否需要在后续版本恢复 demo 的 PgUp/PgDn 阅读锚点；本次明确不做。
