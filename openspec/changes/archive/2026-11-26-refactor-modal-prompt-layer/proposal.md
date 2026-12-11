## Why

`src/app/` 里混着两类语义完全不同的对象，但命名和目录把它们的差别遮住了：

- **渲染快照 context**：`RenderContext`、`ModelContext`、`TurnContext`、`TranscriptContext` 等，只提供查询与事务，不接收输入。
- **阻塞式交互控制器**：`ToolApprovalContext`、`UserQuestionContext`、`FilePickerContext`，它们持有挂起请求、独占键盘、向 footer 投影 `CommandSurface`；`AutoUpdateController` 与 `StatusLinePopoverController` 同类，却一个在 app 根、一个在 app 根且不在 `state/`。

三处实证：

- `src/app/state/` 下 17 个文件里有 3 个是阻塞式交互控制器；`active-input-resolver.ts` 为它们各手写约 8 行 `isActive/handleEvent/getSurface` adapter，5 个条目合计约 40 行重复样板，并且该文件为了写 `Pick<...>` 直接 `import` 了 5 个具体类。
- 新增一个 modal 必须同时改三处：`ActiveInputRoutingOptions`、resolver 条目、`main.ts` 装配；而 `docs/tui-architecture.md:127` 已经要专门用一句话解释"这三个由 `main.ts` 直接持有"，说明文档本身也认为它们不属于 context 家族。
- 现有 `app-module-organization` 规格明确要求"tool approval 与 user question SHALL 与其他 app 状态 context 一起位于 state 子目录，SHALL NOT 单独创建 interaction 子目录"。该决策在只有两个 modal 时成立；现在同类对象已有五个，且 status line 浮层这类新面板还要继续增加，继续沿用会让 `state/` 的定义彻底失效。

## What Changes

**BREAKING（内部 API）**：3 个类改名、5 个文件移动，测试与文档同步。终端可见行为、输入优先级、surface 内容、transcript 与持久化格式均不变。

- **新增端口 `ModalPromptPort`**：`hasActiveRequest()` / `getSurface()` / `handleEvent()`。`AutoUpdateController`、`ToolApprovalPrompt`、`UserQuestionPrompt`、`FilePickerController` 结构上已满足；`active-input-resolver` 用单个 `withModal(id, prompt, extras)` 工厂把它们映射成 `InputConsumer`，替代 4 段手写 adapter。
- **`ActiveInputRoutingOptions` 端口化**：四个 modal 字段改为 `ModalPromptPort & Pick<具体类, 该 modal 的指针能力>`，`handlePointer` 的 `FooterMouseTarget` → 领域方法的映射继续留在组合根，不下放进类。
- **目录归位**：新建 `src/app/modal/`，迁入 `tool-approval-context.ts`、`user-question-context.ts`、`file-picker-context.ts`、`auto-update-controller.ts`、`status-line-popover-controller.ts`。
- **改名**：`ToolApprovalContext → ToolApprovalPrompt`、`UserQuestionContext → UserQuestionPrompt`、`FilePickerContext → FilePickerController`；`AutoUpdateController` 与 `StatusLinePopoverController` 名字不变，只移动。
- **依赖倒置**：`app-context.ts` 与 `render-coordinator.ts` 不再 `import` 具体 modal 类，改为结构化参数 `{isAllowAllForSession(): boolean}`。改完后只有 `main.ts`（组合根）与测试引用 `src/app/modal/*`。
- **文档**：`docs/tui-architecture.md` 的 app 层段落、`AGENTS.md` 的 `src/app/` 结构说明同步到新目录与新类名。

**Non-Goals**

- 不把 `hasActiveRequest()` 改名为 `isActive()`：64 处引用（含约 52 处测试）换不来语义收益，命名差异由 `withModal` 一处吸收。
- 不让 modal 类实现 `PointerHandler` 或接收 `FooterMouseTarget`：那会把渲染层协议渗进 app 领域对象。
- 不动 `SubagentViewController` 与 `BtwConversationController`：它们不接指针、以 `createRenderState(base)` 参与渲染投影，属于"渲染 owner"，需要单独的 `RenderOwnerPort` 重构。
- 不拆 `ToolApprovalPrompt` 内的会话授权职责，也不拆 `FilePickerController` 内的文件系统扫描：这两件是比改名更实质的重构，另行提案。

## Capabilities

### New Capabilities

- `modal-prompt-contracts`: 定义阻塞式提示面板的统一输入端口、组合根映射与依赖方向约束——resolver 与状态层只依赖端口，具体控制器只在组合根与测试中出现。

### Modified Capabilities

- `app-module-organization`: "App 内部文件按少量职责子目录归类"中的 tool/user surface state 归类场景由"必须留在 state 子目录、禁止 interaction 子目录"改为"阻塞式交互控制器位于 `modal/`，`state/` 只放渲染快照与跨 context 事务"。
- `app-context-state-container`: "实例级 AppContext 状态容器"的模块路径场景更新为新类名（`ToolApprovalPrompt`、`UserQuestionPrompt`、`FilePickerController`）与新目录（`modal/`）。
- `active-input-surface-routing`: 新增一条要求——modal 消费者通过 `ModalPromptPort` 接入，主题面（user question、tool approval、file picker、auto update）的 adapter 收敛为单一映射工厂，resolver 与 `main.ts` 的优先级顺序保持不变。

## Impact

**新增**

- `src/app/modal/port.ts`：端口类型。

**移动与改名**

| 现在 | 之后 |
|---|---|
| `src/app/state/tool-approval-context.ts` · `ToolApprovalContext` | `src/app/modal/tool-approval-prompt.ts` · `ToolApprovalPrompt` |
| `src/app/state/user-question-context.ts` · `UserQuestionContext` | `src/app/modal/user-question-prompt.ts` · `UserQuestionPrompt` |
| `src/app/state/file-picker-context.ts` · `FilePickerContext` | `src/app/modal/file-picker-controller.ts` · `FilePickerController` |
| `src/app/auto-update-controller.ts` | `src/app/modal/auto-update-controller.ts` |
| `src/app/status-line-popover-controller.ts` | `src/app/modal/status-line-popover-controller.ts` |

**修改**

- `src/app/active-input-resolver.ts`：端口化 options、`withModal` 工厂、去掉 5 个具体类 import。
- `src/app/state/app-context.ts`：`createRenderState` 的 `toolApproval` 参数收窄为 `{isAllowAllForSession(): boolean}`，删除对 `ToolApprovalContext` 的类型 import。
- `src/app/render-coordinator.ts`：`toolApproval` 由整类收窄为同一结构化端口。
- `src/app/main.ts`：更新 import 路径与构造名，其余装配顺序不变。
- `src/app/assistant-turn-runner.ts`、`src/app/tool-approval/resolver.ts`：类型引用改名。

**测试**

- 8 个测试文件改 `require` 路径与解构类名；`test/app/mouse-choice-context.test.js` 建议改名 `modal-pointer.test.js`（现名与内容不符）。
- 新增 `test/app/modal-port.test.js`：验证 `withModal` 的活跃判定映射、surface 透传、`extras` 覆盖，以及缺少 `getSurface` 的消费者不会被凭空补上面板。

**文档**

- `docs/tui-architecture.md`：app 层段落与目录说明。
- `AGENTS.md`：`src/app/` 结构列表中补 `modal/`。

**不受影响**

- 输入优先级与 Esc/Enter 语义、surface 投影内容、tool approval / user question 的交互细节、transcript、持久化、`--once` 路径。

**与其他 change 的关系**

- 未归档的 `add-fullscreen-status-line-popover` 引入了 `status-line-popover-controller.ts`；本 change 只移动其文件位置、不改行为。该 change 归档时按新路径更新文档即可，两者没有 spec 级冲突。
