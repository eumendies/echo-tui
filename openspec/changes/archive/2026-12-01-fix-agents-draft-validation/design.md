## Context

`/agents` 的写入路径是：`AgentsCommandHandler.saveForm()` → `CommandHost.agents.{create,update}` → `management-store` 的 `validateDraft()` → `serializeCustomSubagentManifest()` → 重新 `parseCustomSubagentManifest()` 校验 → 原子写。

最后一步是文件级校验，面向的是「磁盘上的 manifest 是否合法」，不是「用户正在编辑的表单缺了什么」。因此它只有 manifest 解析码（`missing_body`、`description_too_large` 等英文码），而序列化阶段的失败连码都没有——`serializeCustomSubagentManifest` 在重新解析失败时抛 `Error`，`validateDraft` 只能 `catch` 后返回 `invalid_manifest`。

## Goals / Non-Goals

**Goals:**

- 必填项缺失、名称不合法、名称撞内置保留名、工具超出能力上限这几类「用户能立刻改掉」的问题，在写入前用中文指出字段与改法。
- 失败时停在表单、保留草稿与焦点，不写盘、不产生部分状态；正常路径行为与提示不变。

**Non-Goals:**

- 不改变 `management-store` 的 mutation 结果契约，也不让 `serializeCustomSubagentManifest` 改为返回错误对象（其余调用方依赖当前语义）。
- 不把文件级诊断（外部修改、符号链接、非普通文件、容量上限）搬进表单校验——那些是存储层事实。
- 不引入新的 surface 字段或视觉：错误继续走既有 `error` 行。

## Decisions

### 1. 校验放在 handler，而不是存储层

存储层不知道字段在界面上的名字，也不该输出界面语言；它的产物是稳定错误码，供程序判断与诊断展示。反过来，handler 已经持有 `AgentsCustomForm`（含 `kind`、`scope` 与草稿），是唯一能区分「创建时 name 可编辑、编辑时 name 只读」的层。让 handler 给出「`instructions` 必填」这类提示，同时保留存储层的 `invalid_manifest` 兜底，职责最清晰。

反方案是把 store 的 `catch` 分支改成解析错误文本——那需要让 `serializeCustomSubagentManifest` 不再抛异常，会波及所有依赖它 fail-fast 的调用方，收益只是少一处分支。

### 2. 两个入口各校验一次

`beginCreateConfirmation()` 是创建流程进入二次确认页的入口，`saveForm()` 是真正写入的入口（创建在确认后再次进入，编辑则直接进入）。两处都调用 `validateCustomDraft()`：前者避免为一个根本存不下的草稿打开确认页，后者保证没有绕过确认页的写入路径。校验是纯函数，重复调用没有副作用。

### 3. 上限常量复用，不在 handler 复写数值

名称上限、description 码点上限与 instructions 字节上限分别是 `MAX_SUBAGENT_NAME_CODE_POINTS`、`MAX_CUSTOM_SUBAGENT_DESCRIPTION_CODE_POINTS`、`MAX_CUSTOM_SUBAGENT_BODY_BYTES`，名称合法性用 `isValidSubagentName()`、保留名用 `isBuiltinSubagentName()`。若在 handler 里另写一份 `/^[a-z][a-z0-9-]{0,47}$/`（历史上样例代码里出现过），两处规则迟早分叉。

### 4. 工具上限按 capability ceiling 判定

切到 `general` 勾上 `file_edit` 再切回 `readonly` 时，草稿里会留下超出只读上限的工具；存储层会以英文 `tool_not_allowed` 拒绝。表单里已经用 `detail: '当前 capability 不允许…'` 标出这类行，因此前置校验用同一份 `getToolCeiling()` 判定，提示「只读能力不允许这些工具：file_edit；请先在 Tools 取消勾选」。

## Risks / Trade-offs

- **两处校验规则漂移**：handler 的字段规则与 manifest 解析规则是两套实现 → 通过共享上限常量与「只拦能定位到字段的问题」的边界收敛，其余一律交给存储层。
- **提示文案与既有诊断并存**：同一份无效定义从磁盘读进来时仍显示存储层诊断（`missing_body` 等英文码），只有「本次表单保存」走中文提示 → 这是有意的分层，避免把文件诊断本地化成界面语言。
- **`description` 会 trim 后判空**：只含空白的 description 现在会被拦下，而过去会写成一个仅含空格的字段值 → 属于修正而非回退。

## Migration Plan

纯行为修正，无数据迁移。回滚只需让 `saveForm` / `beginCreateConfirmation` 不再调用 `validateCustomDraft()`，写入端口与错误契约保持不变。
