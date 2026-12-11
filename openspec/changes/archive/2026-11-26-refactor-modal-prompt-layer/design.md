## Context

`src/app/` 内部目前按"state 子目录 + 根目录平铺"组织，但同类对象被分到了两个位置：

- `src/app/state/` 有 17 个文件，其中 `tool-approval-context.ts`(504)、`user-question-context.ts`(694)、`file-picker-context.ts`(647) 持有挂起请求、独占键盘、向 footer 投影 `CommandSurface`——与其余只做查询/事务的 context 语义完全不同。
- `src/app/` 根下另有 `auto-update-controller.ts`、`status-line-popover-controller.ts`，能力与上述三个同族（`hasActiveRequest` + `handleEvent`，前者还有 `getSurface`），只是命名与位置都不同。
- `src/app/active-input-resolver.ts` 为 4 个面板各手写约 8 行 `isActive/handleEvent/getSurface` 转发闭包，并为了写 `Pick<...>` 直接 `import` 了 5 个具体类。

约束：

- `openspec/specs/app-module-organization/spec.md` 现有一条规定"tool approval 或 user question SHALL 与其他 app 状态 context 一起位于 state 子目录，SHALL NOT 单独创建 interaction 子目录"。本 change 需要推翻它，因此必须走 MODIFIED delta。
- `openspec/specs/active-input-surface-routing/spec.md` 已把输入优先级定为唯一契约，本次不得改变顺序或语义。
- `AGENTS.md` 要求避免一行转发 wrapper 与无收益抽象；本次新增的工厂只有在消除真实重复时才成立。

## Goals / Non-Goals

**Goals**

- 让"阻塞式提示面板"成为 `src/app/` 里一个可命名的层：有挂起请求、独占键盘、投影 surface，统一放在 `src/app/modal/`。
- 让输入仲裁链与状态层只依赖端口，具体面板类只出现在组合根与测试里。
- 消除 resolver 里 4 段重复 adapter，新增 modal 时只需实现端口 + 注册一行。
- 保持输入优先级、面板内容、键盘/鼠标语义、transcript 与持久化格式逐字节不变。

**Non-Goals**

- 不改 `hasActiveRequest()` 方法名，不给类补 `isActive()` 转发。
- 不让面板类实现 `PointerHandler` 或接收 `FooterMouseTarget`。
- 不动 `SubagentViewController` 与 `BtwConversationController`：它们以 `createRenderState(base)` 参与渲染投影，属于"渲染 owner"，需要单独的 `RenderOwnerPort` 重构。
- 不拆 `ToolApprovalPrompt` 内的会话授权职责，不拆 `FilePickerController` 内的文件系统扫描。
- 不改 `--once` 路径、inline 渲染、command surface 体系。

## Decisions

### D1. 端口沿用 `hasActiveRequest()`，不统一成 `isActive()`

`hasActiveRequest` 有 64 处引用（约 52 处在测试里），改名换不到语义收益；而 `isActive` 在 `InputConsumer` 上表达的是"此刻是否接管输入"，与 modal 的"有挂起请求"同义。命名差异由 `withModal` 一处吸收，比在每个类上加一行转发更符合"避免一行 wrapper"。

备选：把端口方法定为 `isActive()`，四个类各加一行委托——多 4 行、多一处可漂移的重复，否决。

### D2. 端口只含三个方法，指针能力留在组合根

```ts
type ModalPromptPort = {
  hasActiveRequest(): boolean;
  getSurface(): CommandSurface | null;
  handleEvent(event: InputEvent): boolean;
};
```

再加一个映射工厂：

```ts
function withModal(id: string, prompt: ModalPromptPort, extras: Partial<InputConsumer> = {}): InputConsumer {
  return {
    id,
    isActive: () => prompt.hasActiveRequest(),
    getSurface: () => prompt.getSurface(),
    handleEvent: (event) => prompt.handleEvent(event),
    ...extras
  };
}
```

`handlePointer` 的 `FooterMouseTarget`（`choice_option` / `file_picker_entry`）到 `handlePointerOption` / `handlePointerTab` / `handlePointerEntry` 的映射继续写在 `createActiveInputRouting` 里：那是渲染协议到领域方法的翻译，属于组合根职责；下放到类里会让 `src/app/modal/*` 依赖 pointer 类型。

必须显式构造的原因：类的方法在 prototype 上，`{...instance}` 拿不到方法，所以不存在"零 adapter"的写法；能做的只是把 4 段闭包收敛成一个工厂。工厂落在 `active-input-resolver.ts` 而不是 `modal/port.ts`：它需要 `InputConsumer` 类型，放进端口模块会形成 `port ↔ resolver` 的循环依赖，而"接入仲裁链"本来就是仲裁模块的职责。

### D3. `status-line-popover` 不进工厂

它没有 `getSurface()`（不投影 `CommandSurface`），用的是 `isActive()` 而不是 `hasActiveRequest()`。若把端口改成可选 `getSurface` 并在工厂里写 `prompt.getSurface?.()`，会引入只有一种实现会走的防御分支。保留 3 行显式条目，并在 `modal-prompt-contracts` 里明确"无 surface 的浮层不冒充提示面板"。

### D4. 目录用 `src/app/modal/`，不叫 `interaction/`

`modal` 直接对应既有语义（`InputConsumer.isModal`、modal 优先级、`modal` 在输入链上的位置），而 `interaction` 太泛——`command-surface-pointer-interaction`、`fullscreen-status-line-interaction` 两个 capability 已经占用这个词。目录内文件数保持 6 个（含 `port.ts`）。

备选：只改名不移动——`state/` 的定义会继续模糊，否决。备选：按面板再分子目录——文件太少，属于过度拆分。

### D5. 命名规则：`*Prompt` 表阻塞式提问，`*Controller` 表面板/浮层

| 现名 | 新名 | 理由 |
|---|---|---|
| `ToolApprovalContext` | `ToolApprovalPrompt` | 阻塞等待用户批准 |
| `UserQuestionContext` | `UserQuestionPrompt` | 阻塞等待用户回答 |
| `FilePickerContext` | `FilePickerController` | 不阻塞 agent，是 composer 附属选择器 |
| `AutoUpdateController` | 不变 | 已是正确命名 |
| `StatusLinePopoverController` | 不变 | 已是正确命名 |

### D6. 依赖倒置：状态层不再认识具体面板类

- `app-context.ts`：`createRenderState` 的 `toolApproval` 参数收窄为 `{isAllowAllForSession(): boolean}`，删除 `import type {ToolApprovalContext}`。
- `render-coordinator.ts`：`toolApproval` 由整类收窄为同一结构化端口。
- `active-input-resolver.ts`：不再 `import` 任何具体面板类。

改完后 `src/app/modal/*` 只被 `main.ts` 与测试引用；`AppContext` 与 modal 之间原本存在的"类型互引"消失（`AppContext` 只保留 `SessionApprovalsLifecycle` 这个已结构化的生命周期端口）。

### D7. 不保留旧名别名

一次性替换，不留 `export {ToolApprovalPrompt as ToolApprovalContext}` 兼容层：仓库内 116 处引用都能被编译器和 grep 覆盖，别名只会让"哪个是真名"长期不清。

### D8. 三笔提交，逐步验证

1. **端口**：新增 `modal/port.ts`、resolver 用 `withModal`、`app-context`/`render-coordinator` 收窄。断言：零行为变化（全量测试）。
2. **移动 + 改名**：`git mv` 五个文件、改三个类名、批量替换引用。该笔几乎全是机械替换，`git diff -M` 可识别为 rename。
3. **收尾**：新增 `test/app/modal-port.test.js`、更新 `docs/tui-architecture.md` 与 `AGENTS.md`。

## Risks / Trade-offs

- [Risk] 批量改名遗漏导致编译失败或测试引用旧名 → 编译期即报错；收尾用 `grep -rn "ToolApprovalContext\|UserQuestionContext\|FilePickerContext" src/ test/` 断言为零，`docs/` 单独检查。
- [Risk] `AppContext` 与 modal 的类型循环 → D6 收窄后由编译器验证无环。
- [Risk] `add-fullscreen-status-line-popover` 尚未归档，其 tasks/design 写的是旧路径 → 只移动文件不改行为；该 change 归档时按新路径更新，二者无 spec 冲突。
- [Risk] 新增端口被视为"投机抽象" → 它有 4 个现存实现、消除约 40 行重复、并让 resolver 去掉 5 个 import；若将来出现第 5 个面板，收益继续放大。
- [Risk] 测试文件改名丢失历史 → 用 `git mv` 保留 blame。
- [Trade-off] `hasActiveRequest` 与 `isActive` 两个名字长期共存 → 在 `withModal` 上方注明语义等价，避免后人再加第三种叫法。

## Migration Plan

1. 提交 A（端口）→ `npm run typecheck` + `npm test` + `find … node --check`。
2. 提交 B（移动 + 改名）→ 同上，另加旧名 grep 断言。
3. 提交 C（文档 + 新测试）→ 同上 + `git diff --check` + `openspec validate --all --strict`。
4. 回滚：三笔互不依赖业务行为，可单独 revert；若只回滚 B，需同时回滚 C 的文档与新测试。

## Open Questions

- `test/app/mouse-choice-context.test.js` 的内容实际覆盖 modal 的指针语义，是否随本次一起改名为 `modal-pointer.test.js`？倾向是，但可以在提交 C 单独决定。
- `AutoUpdateController` 严格说是"启动更新提示"而非"等待用户决定"，是否也算 modal？当前它满足端口、参与输入链，归入 `modal/` 是位置正确；命名不强行改成 `*Prompt`。
