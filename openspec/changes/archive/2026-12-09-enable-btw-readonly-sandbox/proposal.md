## Why

`/btw` 是只读旁路会话，但它没有声明运行级只读沙箱收紧，因此 bash 边界只能落在严格文本白名单上。白名单是命令名与参数形态的启发式集合，未知命令一律 fail-closed：`npm test`、`node build.js`、`cargo check`、`go vet` 之外的绝大多数只读操作都会被整体拒绝，哪怕它们只读源码或跑只读检查。实际使用中 BTW 因此几乎无法完成像样的代码核验，而它原本的定位正是"不干扰主任务地追问实现细节"。同一仓库内 `/review` 已经用运行级 `read-only` 沙箱收紧解决了同一问题，`/btw` 缺的只是这一个声明。

排查这条边界时还发现第二个问题：BTW 与主会话的 provider 请求前缀**从未真正对齐过**。BTW 的 side run 不注入委派端口（`conversationKind` 非 `primary`），registry 因此缺少 `run_subagent`；而 OpenAI 与 Anthropic 的前缀缓存顺序都是 `tools → system → messages`，tools 在第 0 个 token 就分叉，system prompt 再一致也无法命中缓存。

给 BTW 加上只读收紧会引入第三处差异：如果沙箱说明仍按生效档位渲染进 system prompt，BTW 的说明就会与主会话的配置档位说明不同。因此本次同时把沙箱说明拆成两层——system prompt 只保留配置档位基线，运行级收紧的差异通过请求末尾的 runtime context suffix 覆盖。这既保住了前导缓存，也避免了给 BTW 单独开一条 prompt 分支。

## What Changes

- BTW 的每次 side run 显式声明运行级 `read-only` 沙箱收紧；生效时严格白名单整体让位，任意 `run_bash_command` 在内核边界内执行，`read-only` 档恒为禁网。与 `/review` 共用同一 resolver、同一执行包装、同一解析结果。
- 沙箱说明拆成基线（system prompt，只反映配置档位与执行模式豁免）与覆盖（runtime context suffix，只在实际档位与基线不同时出现）。正常运行的请求结构与引入该机制前逐字一致；plan 与 normal 切换、主会话与 BTW 往返都不再改变前导 token 前缀。
- BTW 注入 schema-only 委派端口，使 provider-visible tool definitions 与主会话逐字相同，包括 `run_subagent` 的 schema。BTW 的只读子 Agent 名称集合保持缺省，任何 `run_subagent` 调用仍被 fail-closed 拒绝，BTW 不具备实际委派能力。
- BTW 的边界文本补充"不要委派子 Agent"，与上一条的工具拒绝语义一致。
- **BREAKING**（BTW bash 行为）：白名单外命令从"直接拒绝、完全未执行"变为"在只读沙箱内执行、越界副作用由内核拒绝"。网络访问会失败，写工作区会以 `Operation not permitted` 结束，模型看到的是失败的命令输出而非策略拒绝文案。
- **BREAKING**（BTW 工具目录）：BTW 的 provider schema 会多出 `run_subagent`，模型可能尝试调用；调用会立即被策略拒绝，需要在边界文本中预先阻止。

不涉及任何 UI 变更：BTW 的 footer、状态栏与 transcript 渲染保持原样，沙箱边界只通过既有的 provider 上下文表达。

## Capabilities

### New Capabilities

无新增 capability。本次变更是既有只读运行机制与既有 runtime context suffix 在 BTW 上的接入，不引入独立的安全边界或新的 prompt 通道。

### Modified Capabilities

- `bash-sandbox`：运行级只读收紧的来源新增 BTW 旁路会话的显式声明；沙箱边界说明拆分为 system prompt 基线与 runtime context suffix 覆盖两层。
- `btw-side-conversation`：BTW 的 bash 边界改为"沙箱可用时由内核兜底，否则回退严格白名单"；BTW 的 provider 工具目录要求与主会话逐字一致且委派调用 fail-closed；恢复"system prompt 与 prompt cache key 相同"的强要求。

## Impact

- `src/app/btw-conversation-controller.ts`：side run 输入新增 `sandboxModeOverride: 'read-only'`，并把该字段从继承快照中排除（边界由 BTW 自己决定）；边界文本补充禁止委派的措辞。
- `src/agent/loop-runtime/agent-loop-runtime.ts`：`subagentPort` 的注入条件从"仅 primary"扩展为"primary 用可执行端口、btw 用 schema-only 端口"；`readonlySubagentNames` 仍只在 primary 计算，保证 BTW 的委派调用 fail-closed；运行态同时持有基线注记与覆盖注记。
- `src/agent/context/provider-request-prefix.ts`：`resolveRuntimeMaterials` 分别解析基线注记与收紧后的真实边界，只在前者与后者不同时暴露覆盖注记。
- `src/agent/loop-runtime/shared.ts`：`createRuntimeContextSuffixRecords` 接收覆盖注记，与 open todo 合并为同一条后缀记录；基线注记继续经前导进入 system prompt。
- `src/agent/loop-runtime/subagent-loop-runtime.ts`：子运行同样区分基线与覆盖，继承父运行的收紧但不改变 system prompt 基线。
- 测试：`test/agent/agent-loop-runtime.test.js` 中"BTW 缺少 run_subagent"的断言需要反转；`test/agent/provider-request-prefix.test.js` 需要断言两次解析（基线 + 收紧）；`test/agent/prompt-cache.test.js` 补 suffix 不影响缓存键的用例。
- 用户可感知变化：BTW 中 `npm test`、`node`、`tsc --noEmit` 等可以真正执行；`git commit`、`rm`、写工作区的命令以内核拒绝结束；联网命令失败；BTW 首次与主会话共享 prompt cache 前缀；把 `tools.sandbox.mode` 配成 `off` 的用户行为与今天完全一致。
