## 1. BTW side run 声明运行级收紧

- [x] 1.1 把 `sandboxModeOverride` 加入 `BtwConversationState['agentOptions']` 的 `Omit` 列表，明确 BTW 的沙箱边界不从父级继承
- [x] 1.2 在 `runTurn` 的 side run 输入上显式声明 `sandboxModeOverride: 'read-only'`，与 `toolPolicy`、`conversationKind` 放在同一处
- [x] 1.3 确认 `open()` 解构父快照时对 `sandboxModeOverride` 的处理不会把父级值带进 `agentOptions`

## 2. 沙箱说明拆分为基线与覆盖

- [x] 2.1 `resolveRuntimeMaterials` 先解析不带 `modeOverride` 的基线注记，再解析带收紧的真实边界；仅当两者不同时暴露覆盖注记
- [x] 2.2 `RuntimeMaterials` 与 `ProviderRequestPrefixOptions` 同时携带 `sandboxNote`（基线，进 system prompt）与 `sandboxOverrideNote`（覆盖，进 suffix）
- [x] 2.3 `AgentLoopRunState` 与 `SubagentLoopRunState` 分别保存基线注记与覆盖注记，引导应用边界同步重算两者
- [x] 2.4 `createRuntimeContextSuffixRecords` 只在覆盖注记存在时追加 `## Bash sandbox override` 段，与 open todo 合并为同一条记录
- [x] 2.5 覆盖说明显式声明"system prompt 描述的是配置默认值，不是本次运行"
- [x] 2.6 确认生效档位与基线相同时不注入 suffix，normal 运行的请求结构与改动前逐字一致

## 3. BTW provider 工具目录对齐

- [x] 3.1 把 `agent-loop-runtime` 的 `subagentPort` 注入条件改为：primary 使用可执行端口，btw 使用 `createSubagentSchemaPort`，其他 conversation kind 不注入
- [x] 3.2 把 `readonlySubagentNames` 的派生限制在 `conversationKind === 'primary'`，保证 BTW 的 `run_subagent` 在准入阶段一律 fail-closed
- [x] 3.3 确认 schema port 与可执行 port 的 `listDefinitions()` 返回同一份 descriptors，使 `run_subagent` schema 与主会话逐字相同
- [x] 3.4 在 BTW 边界文本 `BTW_BOUNDARY` 中补充"不要委派子 Agent"的说明

## 4. 自动化测试

- [x] 4.1 `test/agent/provider-request-prefix.test.js` 断言两次解析（基线 + 收紧）与覆盖注记的差异判定
- [x] 4.2 `test/agent/agent-loop-runtime.test.js` 覆盖基线进入 system prompt、覆盖进入 suffix 两条路径
- [x] 4.3 反转同一文件中 BTW 的 `toolSchemaHash` 断言：从 `notEqual` 改为 `equal`，并断言 `run_subagent` 出现在 BTW toolNames 中
- [x] 4.4 补 BTW 委派 fail-closed 用例：断言 `run_subagent` 在准入阶段被拒绝、未启动子运行
- [x] 4.5 `test/agent/active-turn-runtime.test.js` 断言 plan 运行的前导保留配置基线、suffix 承载收紧覆盖
- [x] 4.6 `test/agent/prompt-cache.test.js` 补用例：runtime context suffix 不影响缓存键
- [x] 4.7 `test/app/btw-conversation-controller.test.js` 断言 side run 的 `sandboxModeOverride` 为 `'read-only'`
- [x] 4.8 确认 BTW 的 footer、状态栏与 transcript 渲染无新增断言，UI 保持原样

## 5. 文档与验证

- [x] 5.1 更新 `docs/tui-architecture.md`：写明 BTW 显式声明收紧、沙箱说明的基线与覆盖分层、BTW 工具目录与主会话逐字一致
- [x] 5.2 运行 `npm run typecheck`
- [x] 5.3 运行 `npm test`
- [x] 5.4 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.5 手动验证：`npm start` 后在主会话 normal 模式下打开 `/btw`，确认 UI 与改动前完全一致
- [x] 5.6 手动验证：在 BTW 中执行 `npm test` 或 `node -e` 等白名单外命令，确认实际执行而非被策略拒绝
- [x] 5.7 手动验证：在 BTW 中执行写工作区的命令（如 `touch newfile`）与联网命令，确认失败信息来自内核沙箱而非策略层，且工作区文件未被创建
- [x] 5.8 手动验证：在 BTW 中尝试 `run_subagent`，确认在准入阶段被拒而非执行期失败
- [x] 5.9 手动验证：在 plan 模式下打开 `/btw`，确认生效档位与 normal 模式一致
- [x] 5.10 手动验证：临时把 `tools.sandbox.mode` 改为 `off` 后打开 `/btw`，确认白名单外命令重新被拒绝且无新增 UI 提示
- [x] 5.11 手动验证：用同一 session 连续观察主会话与 BTW 的 `provider_usage` 调试事件，确认 `cacheReadInputTokens` 在 BTW 请求上首次出现非零值
