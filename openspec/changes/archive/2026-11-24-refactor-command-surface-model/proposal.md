## Why

`echo-tui` 计划引入全屏呈现（alternate screen、可滚动正文、块级折叠、整屏鼠标、多标签页）。这次演进会重写整个视图层，但当前 `src/commands/` 与 `src/render/` 之间存在**双向依赖的布局假设**，任何视图形态变化都会反向要求修改全部 21 个 command handler，使视图改造的成本按 handler 数量放大。

三处实证：

- 7 个 command/app 模块直接 `import` render 内部的几何计算函数（`calculateDiffDetailMaxScroll`、`calculateStatusNavigation`、`calculateUsageNavigation` 等），因为 handler 必须自己算出滚动上界才能钳制偏移。
- `CommandSurface` 中混入了三类异质数据：领域事实（会话列表、diff 文件、usage 聚合）、布局产物（`MemoryCommandRow` / `AgentsCommandRow` / `McpCommandRow` 行投影，其中 `AgentsCommandRow` 有 18 个字段）、以及视觉文案（75 处硬编码 `dismissHint`）。
- `selectedIndex`（391 处 / 51 文件）是布局下标而非领域标识。`test/commands/memory-command-handler.test.js` 的测试辅助函数已经在用 `focusRow(handler, host, 'entry:memory-1')` 和 `rowIds(session)` 按语义 id 导航，只有生产代码还在用 index 模拟。

结论：视图层必须能独立重做，command 层不能跟着改。这件事不解决，全屏改造会同时承担「改 UI」和「改数据结构」双重风险与二次返工。

## What Changes

**BREAKING（内部 API）**：`CommandSurface` 的字段模型调整，21 个 surface 类型、15 个 handler、对应 renderer 与约 160 处测试断言同步迁移。终端可见行为、键盘语义、transcript 记录和持久化格式保持不变。

- **新增 W0 回归护栏**：为 21 个 surface 建立 `48 / 80 / 120` 三档宽度的渲染行 golden 快照，作为后续所有改造的行为不变证明。当前 `test/render/` 虽有 31 个文件 14,667 行，但没有任何覆盖全部 surface 的渲染快照；`test/commands/slash-command.test.js` 3,970 行全是 surface 结构断言，无法承担这一职责。
- **视口与滚动下沉**：`previewScroll`、`detailScroll`、`readScroll`、`compactionScroll`、`todoScroll` 从 command 层移除，连同 `focus: 'list' | 'preview'` 的 pane 焦点一起交给 render/view 层持有与钳制。command 层改为通过受控端口表达「右栏滚一格」这类语义。
- **键位提示下沉**：75 处 `dismissHint` 从 handler 删除，改由 render 按 surface 种类与当前状态生成。
- **选中标识改为领域 id**：有分组、动态过滤或多层 section 的 surface（`memory`、`agents`、`mcp`、`hooks`、`tasks`）与双栏实体列表（`resume`、`copy`、`diff`、`file_picker`）从 `selectedIndex` 迁移到 `selectedId`。简单稳定列表（`select`、`scale`、`skills`、`model`、`mode`、`effort`）保留 index，不做无收益改动。
- **行投影改为结构化条目**：`MemoryCommandRow`、`AgentsCommandRow`、`McpCommandRow` 的 `label / value / detail` 三列语义替换为中性的「条目 + 动作」模型，由 renderer 决定列表、卡片还是分栏。
- **移除 `/hooks` 长命令横向查看**：`commandScroll` 及 19 处重置改为按宽度折行显示。
- **引导而不是收编导航**：单列列表的「移动 + 钳制」样板（约 40 处）收敛到一个共享导航辅助；`/config` 的 Tab 与层级导航、`/tasks` 的三态、`/memory` 的 section 层级保留各自语义，不强行抽象。

**Non-Goals**

- 不实现全屏呈现本身，不新增 alternate screen、整屏合成、正文滚动、块折叠或标签页。
- 不改变任何用户可见文案、键位、行为或 transcript 语义。
- 不重构 transcript 渲染（`src/render/transcript-renderer.ts`、`src/render/blocks/`）与流式提交机制。
- 不改造 `ConfigFormRow`、`SystemPromptMenuRow` 这类「表单控件」模型，它们已是语义化结构。
- 不结构化 `InfoCommandSurface.lines`、`ConfirmCommandSurface.bodyLines`，它们本质是受控自由文本块。

## Capabilities

### New Capabilities

- `command-surface-view-model`: 定义布局无关的 command surface 视图模型——条目、动作、选中标识、状态反馈、pane 声明，以及「新增一种视图布局时不需要修改任何 command handler」的可验证约束。
- `surface-viewport-delegation`: 定义内容滚动与视口归属——偏移量、上界钳制、选中变化后的重置、宽度变化后的失效全部由 render/view 层承担，command 层只表达滚动意图。

### Modified Capabilities

- `command-host-runtime`: 新增受控 `view` 领域端口，替代 `status` / `usage` / `diff` 三个域各自的 `getViewport()`；明确 handler 不得读取布局数值。
- `command-surface-ui-language`: 键位提示改由 render 依据 surface 种类与当前状态生成，command 层不再携带提示文案。
- `user-memory`: 可聚焦行投影改为条目 + 动作模型，层级仍由 section 表达。
- `mcp-config-panel`: 多层视图的行集合改为条目 + 动作模型，密钥掩码与「未改动」语义不变。
- `agents-command`: 列表与详情的往返投影改为条目 + 动作模型，分栏/堆叠布局由 renderer 自行决定。
- `hooks-command`: 移除长 command 横向查看能力，改为按可用宽度折行。
- `command-surface-pointer-interaction`: hit region 的 target 对已迁移的 surface 改用领域标识，避免实体刷新后命中错位。
- `resume-session-browser-performance`: 预览滚动偏移不再由 surface 携带，上界钳制与重置所有权移至 view 层。
- `terminal-tui-prototype`: 移除「renderer SHALL 显示 surface 自身的 dismissHint」以及 checkbox/command surface 条目中的行投影表述，改为由 render 生成提示与投影。

## Impact

**类型与协议**

- `src/types/command/`: `surface.ts`、`management-surface.ts`、`agents-surface.ts`、`mcp-surface.ts`、`config-surface.ts`、`host.ts`、`runtime.ts`，新增 `view.ts`（约 1,446 行整体调整）。

**command 层**

- `src/commands/`: `memory-command-handler.ts`(1,227)、`agents-command-handler.ts`(1,050)、`mcp-command-handler.ts`(734)、`hooks-command-handler.ts`(627) 为主要改造对象；`diff`、`copy`、`resume`、`status`、`usage`、`config`、`tasks`、`skills`、`model`、`mode`、`effort` 为滚动/选中/提示迁移对象。合计 7,548 行整体受影响。
- 迁移完成后 `src/commands/` 不得再 `import` 任何 `src/render/` 模块。

**render 层**

- `src/render/footer/`: `memory-surface.ts`、`mcp-surface.ts`、`agents-surface.ts`、`hooks-surface.ts` 重写投影；新增 `surface-hints.ts`、`surface-scroll.ts`（约 8,236 行区域内的结构调整）。
- `src/render/footer/window.ts` 的窗口化与裁剪能力保持不变。

**app 层**

- `src/app/command/command-viewport.ts` 删除，由统一 view 端口替代；`src/app/command/` 下各 port 的 `getViewport()` 收口。
- `src/app/state/file-picker-context.ts` 不再自行计算预览滚动上界。

**测试**

- 新增 21 × 3 的 surface 渲染 golden（约 500 行）。
- 迁移约 160 处 `surface.` 结构断言；`test/commands/slash-command.test.js`、`memory-command-handler.test.js`、`agents-command-handler.test.js`、`config-command-handler.test.js` 受影响。

**规范**

- 更新上述 9 个 capability 的 spec；`docs/tui-architecture.md` 中「重要函数」与「command surface kinds」两节同步。

**不受影响**

- transcript 记录格式、journal、provider 输入、持久化、`--once` 路径、tool approval / user question 的交互语义。
