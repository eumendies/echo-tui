## Why

fullscreen 后端的工具审批仍复用 inline 的圆角 choice card：边框、`── command` / `── action` 分区线和窄卡片把待审批命令压成一小块，长命令与「拒绝并告诉模型怎么做」的反馈输入挤在一起，与 fullscreen 已有的全宽 status / context / question 表面不一致。`permission-fullscreen-demo.js` 已验证更适合全屏的形态：贴底全宽、无边框、命令单独成区、选项整行高亮、反馈输入按宽度自适应同行或换行。

本轮只迁移视觉呈现，不改变任何审批交互：选项集合与顺序、默认焦点、键位、单击决议语义、反馈输入、会话授权缓存与 tool result 生成全部保持现状。

## What Changes

- **fullscreen 新增 permission-surface 变体**：tool approval 的 choice surface 声明 `permission-surface` 变体，fullscreen 后端将其投影为全宽贴底 footer surface；不绘制 choice card 边框与分区标题，不渲染 composer、status line 或 footer 首行槽位。
- **面板视觉对齐 demo**：`PERMISSION · <来源>` 标题分层着色、`命令` 分区头与右对齐工作目录、shell 命令首行 `$ ` 与续行悬挂缩进、焦点选项整行 `selectionBackground`、`▌` + `●/○` 焦点语言、反馈输入在宽屏同行展示、窄屏换到下一行并显示 `› ` 前缀、选项窗口化时在焦点行显示 `n/total`。
- **正文按剩余预算展开**：面板先给标题、命令分区头、选项与提示留位，剩余行全部交给命令正文；只有真正放不下时才在末行截断，并标注剩余行数。取消固定 4 行上限——旧 choice card 在同样尺寸下能显示的长命令，新面板不得反而变少。
- **新增 `i` 全文阅读模式**：审批面板按 `i` 进入只读阅读模式，`i` / Esc 返回面板且**不决议**；↑/↓、PgUp/PgDn 与滚轮滚动正文，位置行显示可见区间与总行数。fullscreen 使用整屏阅读页（标题、上下分隔线、正文窗口、键位/位置行），inline 使用占满 footer 预算的圆角卡片并保留 `── command` 分区；两边各自沿用本后端风格。滚动偏移存放在 `SurfaceViewStore` 的独立域，surface 只携带一个模式标记。
- **审批工作目录改为实际执行目录**：审批 surface 展示的工作目录 SHALL 来自该调用的实际执行目录；受管子 Agent 的审批请求携带 `origin.cwd`（worktree 内可能是执行子目录），未携带时省略展示，避免把父会话目录当成审批依据。主 Agent 继续使用当前会话目录。
- **交互语义保持现状**：完整保留 Allow once、会话级 allow、Allow all for this session、Deny、Tell model what to do 五项及其顺序，默认焦点仍为 Allow once；↑/↓、Enter、Esc、鼠标单击决议与反馈输入语义不变，`ToolApprovalPrompt` 除新增展示字段外不改任何决策路径。
- **不采纳 demo 的其余差异**：不新增底部状态栏行，不把默认焦点改为拒绝，不删除 Allow all，不提供 Tab 重开后审批。
- **共享渲染原语下沉**：把全宽 surface 的单行底色绘制与行内输入光标视窗抽到 `render-fullscreen/footer/`，供 question 与 permission 两个变体复用，避免第三份拷贝。
- **inline 完全不变**：inline 后端与非审批 choice 调用方继续渲染现有 choice card，新增展示字段在选择卡片中被忽略；`question-surface`、auto update、MCP prompt-input 的呈现不受影响。

## Capabilities

### New Capabilities

- `fullscreen-permission-surface`: fullscreen 工具审批的 permission surface —— 变体分派与边框/整屏边界、面板视觉投影（标题、命令区、选项、反馈输入、提示）、高度预算与极小终端降级，以及「视觉迁移不改变审批交互语义」的约束。

### Modified Capabilities

- `interactive-choice-surface`: 允许 choice surface 在 fullscreen 声明 `permission-surface` 变体，并新增可选展示字段（正文次要信息、正文语法）与只读阅读模式标记；同时明确无边框变体在裁剪对齐与内联输入排布上的要求。

## Impact

- 新增：`src/render-fullscreen/footer/choice-surface/permission.ts`、`src/render-fullscreen/footer/choice-surface/row.ts`、`src/render-fullscreen/footer/choice-surface/inline-input.ts`、`src/render/footer/choice-surface/{reader,text,renderer}.ts`、`test/render-fullscreen/permission-{surface,reader}.test.js`、`test/app/tool-approval-{reader,surface-projection}.test.js`。
- 修改：`src/types/command/surface.ts`（变体联合、展示字段与阅读模式标记）、`src/types/tool.ts`（`origin.cwd`）、`src/agent/loop-runtime/subagent-loop-runtime.ts`（携带执行目录）、`src/app/modal/tool-approval-prompt.ts`（展示字段、阅读模式状态与滚动意图）、`src/app/create-app.ts`（注入视图端口）、`src/render/footer/surface-metrics.ts`（阅读模式滚动域与上界）、`src/render/footer/surface-hints.ts`（阅读提示）、`src/render/footer.ts`（inline 阅读卡片分派）、`src/render-fullscreen/footer/surface.ts`（分派）、`src/render-fullscreen/frame-layout.ts`（整屏阅读页）、`src/app/ui/fullscreen.ts`、`src/app/ui/inline.ts`（阅读模式呈现与正文预算）、`src/render-fullscreen/footer/choice-surface/question.ts`（改用共享原语）、`docs/tui-architecture.md`。
- 不修改：审批选项生成与默认焦点、`tool-risk-classifier`、审批会话缓存与 sidecar、`assistant-turn-runner`、输入消费者优先级、tool result 生成、transcript、provider 请求。
