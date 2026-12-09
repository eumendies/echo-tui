## ADDED Requirements

### Requirement: BTW 的 bash 边界由只读沙箱兜底
BTW 的每次 side run SHALL 声明运行级 `read-only` 沙箱收紧。当生效沙箱可用且档位为 `read-only` 时,`run_bash_command` SHALL 在内核沙箱边界内直接执行,SHALL NOT 再经过严格只读文本白名单,也 SHALL NOT 打开 approval surface 或调用自动审批模型。当用户配置为 `off`、当前平台无 provider 或 provider 探测失败时,BTW SHALL 回退到既有严格只读文本白名单且行为与本变更前一致,SHALL NOT 因沙箱不可用而放宽边界。

BTW SHALL NOT 因该收紧改变 system prompt:配置档位基线说明 SHALL 与同配置主会话逐字相同,运行级收紧的真实边界 SHALL 只通过请求末尾的 runtime context suffix 表达。

#### Scenario: 沙箱可用时白名单外命令可执行
- **WHEN** 用户配置档位为 `workspace-write` 且沙箱 provider 可用
- **AND** agent 在 BTW 中请求执行严格只读白名单之外的命令,例如 `npm test`
- **THEN** 系统 SHALL NOT 因该命令不在白名单内而拒绝
- **THEN** 命令 SHALL 在 `read-only` 沙箱边界内执行

#### Scenario: 只读边界阻止工作区写入
- **WHEN** BTW 的生效沙箱为可用的 `read-only` 档
- **AND** agent 在 BTW 中执行会写工作区的命令,例如 `rm` 或 `git commit`
- **THEN** 该写入 SHALL 被内核拒绝
- **THEN** tool result SHALL 按既有 bash 失败语义返回命令输出

#### Scenario: 只读档禁网
- **WHEN** BTW 的生效沙箱为 `read-only` 档,且用户配置 `network` 为 `true`
- **THEN** BTW 中命令的网络访问 SHALL 被拒绝

#### Scenario: 沙箱不可用时回退白名单
- **WHEN** 用户配置档位为 `off`、或当前平台无沙箱 provider、或 provider 探测失败
- **AND** agent 在 BTW 中请求严格只读白名单之外的命令
- **THEN** 系统 SHALL 拒绝该命令且 SHALL NOT 执行
- **THEN** 系统 SHALL NOT 因 side run 声明了只读收紧而启用沙箱包装

#### Scenario: 收紧与 interaction mode 无关
- **WHEN** 用户在 plan 或 normal interaction mode 下打开 BTW
- **THEN** side run 的生效沙箱档位 SHALL 相同

### Requirement: BTW 的 provider 工具目录与主会话逐字一致
BTW side run SHALL 向 provider 暴露与同配置主会话逐字相同的 tool definitions,包括 `run_subagent` 的 schema。BTW SHALL NOT 因 `readonly` 工具策略或 conversation kind 裁剪 provider-visible tool definitions。

BTW 的 `run_subagent` SHALL NOT 具备执行能力:该运行 SHALL 不携带可执行的只读子 Agent 名称集合,任何 `run_subagent` 调用 SHALL 在准入阶段被拒绝且 SHALL NOT 启动子运行。BTW 的第一条 user record 边界文本 SHALL 明确要求不要委派子 Agent。

#### Scenario: 工具 schema 与主会话相同
- **WHEN** 主会话与 BTW side run 使用相同 model、配置、MCP 状态与 Subagent 目录
- **THEN** 两次请求的 tool definitions SHALL 逐字相同
- **THEN** 两次请求的 `toolSchemaHash` SHALL 相同

#### Scenario: 委派调用 fail-closed
- **WHEN** agent 在 BTW 中调用 `run_subagent`
- **THEN** 系统 SHALL 在工具准入阶段拒绝该调用
- **THEN** 系统 SHALL NOT 启动任何子 Agent 运行
- **THEN** tool result SHALL 返回只读策略拒绝说明

#### Scenario: 边界文本劝阻委派
- **WHEN** 用户在新 BTW 会话提交第一条问题
- **THEN** provider-visible user text SHALL 包含不要委派子 Agent 的说明

## MODIFIED Requirements

### Requirement: BTW 不改变 system prompt 与 tools cache 材料
系统 MUST NOT 因 BTW conversation kind 修改 built-in system prompt，也 MUST NOT 因 readonly policy 裁剪 provider-visible tool definitions。在 model、配置、agent instructions、memory、skill catalog 和 MCP 状态相同的前提下，BTW 与主会话 SHALL 使用相同的 system prompt 文本、tool definitions 和 prompt cache key；BTW 语义 SHALL 仅通过 user-message boundary 与本地执行策略表达。

BTW 的运行级只读收紧 SHALL NOT 改变 system prompt 文本。配置档位基线说明 SHALL 由同一 resolver 生成,运行级收紧的差异 SHALL 只进入 runtime context suffix。

#### Scenario: BTW 与主会话 cache key 稳定
- **WHEN** 主 run 与 BTW side run 使用相同 model、运行配置、MCP 状态与 Subagent 目录
- **THEN** 两次请求的 built-in system prompt SHALL 完全相同
- **THEN** 两次请求的 provider-visible tool definitions SHALL 完全相同
- **THEN** `createPromptCacheKey` SHALL 为两次请求生成相同 key

#### Scenario: 沙箱收紧不改变 system prompt
- **WHEN** 主会话生效沙箱为 `workspace-write` 档
- **AND** BTW side run 的运行级收紧生效为 `read-only` 档
- **THEN** 两次请求的 system prompt 文本 SHALL 完全相同
- **THEN** BTW 的只读边界 SHALL 只出现在请求末尾的 runtime context suffix
- **THEN** 系统 SHALL NOT 因 conversation kind 改变 `createPromptCacheKey` 的生成规则

#### Scenario: Conversation kind 不进入 system prompt
- **WHEN** side agent session 标记为 BTW conversation kind
- **THEN** 该标记 SHALL 仅用于本地执行、调试和渲染
- **THEN** system prompt SHALL NOT 添加 BTW 标题、规则或其他模式文本
