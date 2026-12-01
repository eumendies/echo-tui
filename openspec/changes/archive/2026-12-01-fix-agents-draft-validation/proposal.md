## Why

在 `/agents` 新建 Agent 时若 `instructions`（或 `description`）留空，界面只会显示：

```
校验失败（invalid_manifest）：Agent manifest draft is invalid.
```

这条提示既没有指出是哪个字段，也无法据此修正。根因是校验被完全下推到受控写入端口：`management-store.validateDraft()` 调用 `serializeCustomSubagentManifest(draft)`，而该函数内部「序列化后立即重新解析」，正文为空时解析失败直接抛异常；`validateDraft` 的 `catch` 把任何抛出都折成同一个 `invalid_manifest` 与固定英文文案。表单层（`agents-command-handler.ts`）此前没有任何前置校验，而它恰恰是唯一知道字段名与界面语言的层。

## What Changes

- **落盘前做字段级校验**：`/agents` 自定义 Agent 表单在调用 `host.agents.validate/create/update` 之前校验草稿，失败时停留在表单、保留草稿，并用「字段名 + 该怎么改」的中文提示说明原因。
- **覆盖字段**：创建时的稳定名称与内置保留名、`description` 必填与长度上限、`instructions` 必填与体积上限、`tools` 是否落在当前 `capability` 上限内。
- **两处入口都拦**：`beginCreateConfirmation()`（进入二次确认前）与 `saveForm()`（真正的写入路径）各校验一次，因此既不会为无效草稿打开确认页，也不会有绕过确认页的写入路径（`edit` 直接走 `saveForm`）。
- **写入端口保持兜底**：`invalid_manifest` 等文件级错误路径、`serializeCustomSubagentManifest` 的抛异常契约、SHA-256 指纹与原子写都不改；正常路径不再触发通用错误。
- **校验上限复用既有常量**：`MAX_SUBAGENT_NAME_CODE_POINTS`、`MAX_CUSTOM_SUBAGENT_DESCRIPTION_CODE_POINTS`、`MAX_CUSTOM_SUBAGENT_BODY_BYTES` 与 `isValidSubagentName` / `isBuiltinSubagentName`，不在 handler 里复写一份数值。
- **inline 与 fullscreen 同时生效**：校验属于 command handler，两套渲染后端共用同一实现。

## Capabilities

### New Capabilities

（none）

### Modified Capabilities

- `agents-command`: 新增「表单草稿在落盘前做字段级校验」要求，明确必填项、保留名、名称格式、长度/体积上限与能力上限的提示必须可定位到字段，且失败时不得写盘、不得丢失草稿。

## Impact

- 修改：`src/commands/agents-command-handler.ts`（新增 `validateCustomDraft()`，`beginCreateConfirmation` 与 `saveForm` 各调用一次）、`test/commands/agents-command-handler.test.js`（新增两条用例，另两条既有创建用例补全草稿）。
- 不修改：`src/agent/subagent/management-store.ts`、`src/agent/subagent/manifest.ts`、`src/agent/subagent/name.ts`、surface 类型、渲染层、`src/app/command/agents-command-port.ts`。
