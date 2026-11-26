## 1. 端口与依赖倒置（提交 A）

- [x] 1.1 新增 `src/app/modal/port.ts` 定义 `ModalPromptPort`（`hasActiveRequest` / `getSurface` / `handleEvent`）；在 `active-input-resolver.ts` 内新增 `withModal(id, prompt, extras)` 工厂（它需要 `InputConsumer` 类型，放在仲裁模块避免循环依赖），并注释 `hasActiveRequest` 与消费者 `isActive` 的语义等价
- [x] 1.2 在 `src/app/active-input-resolver.ts` 中把 `ActiveInputRoutingOptions` 的四个 modal 字段改为 `ModalPromptPort & Pick<具体类, 该面板指针能力>`，`autoUpdate` 直接使用 `ModalPromptPort`
- [x] 1.3 用 `withModal` 替换 user-question、tool-approval、file-picker、auto-update 四段手写 adapter；保留 `status-line-popover` 显式条目（无 surface、非 modal）
- [x] 1.4 把 `handlePointer` 的 `FooterMouseTarget` 到 `handlePointerOption` / `handlePointerTab` / `handlePointerEntry` 的映射收敛到各条目 `extras`，确认面板类不导入指针类型
- [x] 1.5 收窄 `src/app/state/app-context.ts` 的 `createRenderState` 参数为 `{isAllowAllForSession(): boolean}` 并删除对 `ToolApprovalContext` 的类型导入
- [x] 1.6 收窄 `src/app/render-coordinator.ts` 的 `toolApproval` 选项为同一结构化端口
- [x] 1.7 运行 `npm run typecheck`、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;`，确认零行为变化

## 2. 文件移动与改名（提交 B）

- [x] 2.1 `git mv src/app/state/tool-approval-context.ts src/app/modal/tool-approval-prompt.ts`，类名改为 `ToolApprovalPrompt`，配套导出名同步（`ToolApprovalContextOptions` → `ToolApprovalPromptOptions`，保留 `ToolApprovalPersistence` 这类不含类名的导出）
- [x] 2.2 `git mv src/app/state/user-question-context.ts src/app/modal/user-question-prompt.ts`，类名改为 `UserQuestionPrompt`，配套导出名同步
- [x] 2.3 `git mv src/app/state/file-picker-context.ts src/app/modal/file-picker-controller.ts`，类名改为 `FilePickerController`，`FilePickerContextOptions` → `FilePickerControllerOptions`
- [x] 2.4 `git mv src/app/auto-update-controller.ts src/app/modal/auto-update-controller.ts`，修正下沉一层后的相对 import 路径
- [x] 2.5 `git mv src/app/status-line-popover-controller.ts src/app/modal/status-line-popover-controller.ts`，修正相对 import 路径
- [x] 2.6 批量替换引用：`src/app/main.ts`、`src/app/assistant-turn-runner.ts`、`src/app/tool-approval/resolver.ts`、`src/app/active-input-resolver.ts` 中的旧类名与旧路径
- [x] 2.7 用 `grep -rn "ToolApprovalContext\|UserQuestionContext\|FilePickerContext\|state/tool-approval-context\|state/user-question-context\|state/file-picker-context" src/ test/` 断言无残留
- [x] 2.8 运行三项验证命令，确认全绿

## 3. 测试迁移（跟随提交 B）

- [x] 3.1 更新 8 个测试文件的 `require` 路径与解构类名：`mouse-choice-context`、`user-question-queue`、`tool-approval-persistence`、`file-picker-context`、`app-context`、`subagent-run-context`、`auto-update-controller`、`status-line-popover-controller`，以及 `assistant-turn-test-helpers.js`
- [x] 3.2 把 `test/app/mouse-choice-context.test.js` 改名为 `test/app/modal-pointer.test.js`（内容覆盖的是提示面板指针语义），`test/app/file-picker-context.test.js` 改名为 `file-picker-controller.test.js`
- [x] 3.3 新增 `test/app/modal-port.test.js`：验证 `withModal` 的 `isActive` 映射到 `hasActiveRequest`、`getSurface` 透传、`handleEvent` 透传、`extras` 覆盖 id/isModal/handlePointer

## 4. 文档与收尾（提交 C）

- [x] 4.1 更新 `docs/tui-architecture.md` 的 app 层段落：新类名、`src/app/modal/` 目录、`ModalPromptPort` 端口与依赖方向
- [x] 4.2 更新 `AGENTS.md` 的 `src/app/` 结构说明，补 `modal/` 一行
- [x] 4.3 运行 `npm run typecheck`、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;`、`git diff --check`、`openspec validate --all --strict`
- [x] 4.4 手工回归：工具审批（允许一次 / 会话内允许 / 拒绝 + 反馈）、`ask_user_questions`（选项与 inline input）、`@` 文件选择（含滚轮）、启动更新提示、status line 浮层，确认输入优先级与 Esc 行为不变
