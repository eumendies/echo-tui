# btw-side-conversation Specification

## Purpose
TBD - created by archiving change add-btw-command. Update Purpose after archive.
## Requirements
### Requirement: BTW 命令进入临时多轮旁路会话
系统 SHALL 注册 `/btw [问题]` 命令，并允许用户在主会话空闲或 active assistant turn 期间打开至多一个 BTW 会话。带参数的命令 SHALL 将参数作为首条 BTW 问题立即提交；不带参数的命令 SHALL 打开空 BTW composer。BTW 输入 SHALL 使用独立 composer，并 SHALL 支持多轮 side user/assistant 交互和至多一条 side pending message。

#### Scenario: 带问题进入 BTW
- **WHEN** 用户提交 `/btw 为什么需要单独的 turn identity？`
- **THEN** 系统 SHALL 打开 BTW 会话并立即提交“为什么需要单独的 turn identity？”作为首条 side user message
- **THEN** 主 transcript SHALL NOT 追加 `/btw` 命令或该 side user message

#### Scenario: 空参数进入 BTW
- **WHEN** 用户提交 `/btw`
- **THEN** 系统 SHALL 打开空 BTW composer 并等待用户输入
- **THEN** 系统 SHALL NOT 在用户提交问题前启动 side agent turn

#### Scenario: BTW 内继续追问
- **WHEN** 一个 side turn 已完成且 BTW 仍活跃
- **AND** 用户在 BTW composer 提交追问
- **THEN** 系统 SHALL 使用同一 BTW 会话的冻结父上下文和既有 side records 启动下一次 side turn

#### Scenario: Side turn 期间暂存下一条消息
- **WHEN** side assistant turn 正在运行
- **AND** 用户提交另一条 BTW 消息
- **THEN** 系统 SHALL 至多保存一条 BTW pending message
- **THEN** 当前 side turn 完成后系统 SHALL 原子 claim 该消息并启动下一次 side turn

#### Scenario: BTW 内 slash 前缀不启动嵌套命令
- **WHEN** BTW 活跃期间用户提交以 `/` 开头的文本
- **THEN** BTW command session SHALL 将该文本作为 side user message 处理
- **THEN** 全局 command runtime SHALL NOT 启动另一个 slash command session

### Requirement: BTW provider 上下文冻结且边界明确
系统 SHALL 在打开 BTW 时冻结主 transcript records 和适用的 compaction 状态，并 SHALL 在每次 side run 中使用该冻结父上下文与已累积 side records。系统 SHALL NOT 把打开后新增的主 records、主 todo state、主 change history 或持续变化的主 session journal 注入 BTW。第一条 BTW user record 的 provider-facing 文本 SHALL 明确声明此前主会话仅为冻结参考，且模型不得继续主任务、未完成计划、todo 或预期工具调用；其可见文本 SHALL 保持用户原始问题。

#### Scenario: 后台主记录不改变 BTW 上下文
- **WHEN** BTW 已打开
- **AND** 后台主 turn 追加新的 assistant 或 tool records
- **AND** 用户随后提交 BTW 追问
- **THEN** 新的 side provider 请求 SHALL NOT 包含 BTW 打开后新增的主 records
- **THEN** 请求 SHALL 继续包含 BTW 打开时的父快照和此前 side records

#### Scenario: 第一条问题建立 provider 边界
- **WHEN** 用户在新 BTW 会话提交第一条问题
- **THEN** provider-visible user text SHALL 包含 BTW 临时旁路、冻结参考和禁止继续主任务的边界说明
- **THEN** TUI user block SHALL 仅显示用户原始问题

#### Scenario: 主 todo 不进入 BTW runtime suffix
- **WHEN** 主会话在打开 BTW 时存在未完成 todo
- **THEN** side agent session SHALL 从独立空 todo state 开始
- **THEN** provider context SHALL NOT 因 BTW session input 自动追加主 todo 状态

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

### Requirement: BTW 状态完全临时且与主状态隔离
系统 SHALL 在内存中维护 BTW records、composer、pending、working、todo、compaction 和 turn identity。BTW user、assistant、reasoning、tool、notice、todo 和 compaction 变化 SHALL NOT 写入主 transcript、主 session journal、主 todo、主 change history 或主 compaction；BTW SHALL NOT 创建 change checkpoint。

#### Scenario: BTW 工具与回答不持久化
- **WHEN** BTW side turn 产生 reasoning、tool call/result 和 assistant answer
- **THEN** 这些 records SHALL 仅存在于当前 BTW 内存状态和可见投影
- **THEN** 主 transcript store 与 session journal SHALL 不包含这些 records

#### Scenario: BTW todo 与 compaction 独立演进
- **WHEN** side agent 更新 todo 或触发自动 compaction
- **THEN** 系统 SHALL 只更新 BTW 临时 todo 或 compaction
- **THEN** 主会话对应状态 SHALL 保持不变

#### Scenario: 关闭后不参与恢复
- **WHEN** 用户关闭 BTW 后打开 `/resume`、`/fork` 或重新启动 echo-tui
- **THEN** 系统 SHALL NOT 列出或恢复已丢弃的 BTW records 和状态

### Requirement: BTW 替换当前可见 transcript 投影
系统 SHALL 在进入 BTW 时 destructive repaint 为紧凑 BTW banner、side-only records 和 BTW footer，在退出时 destructive repaint 为最新主 banner、主 records、主 in-flight streaming projection 和主 footer。BTW 活跃期间 terminal projection owner SHALL 为 BTW；side 正文与 reasoning SHALL 使用与主会话相同的 Markdown/纯文本边界、per-segment cursor 和 activity drain 语义。系统 SHALL NOT 为每个 token destructive repaint，也 SHALL NOT 切换 alternate screen。

#### Scenario: 进入 BTW 切换全视图
- **WHEN** `/btw` 成功打开
- **THEN** renderer SHALL destructive repaint BTW 投影
- **THEN** 当前可见 transcript SHALL 不包含主 records 或主 in-flight streaming 行
- **THEN** BTW banner 或状态栏 SHALL 表明会话临时、readonly 且 Esc 返回主会话

#### Scenario: BTW 内稳定记录使用 append
- **WHEN** 活跃 BTW side turn 产生稳定 user、assistant、reasoning 或 tool record
- **THEN** renderer SHALL 清理 footer、append 对应现有 transcript block 并重绘 BTW footer
- **THEN** renderer SHALL NOT 因该稳定 record 清除全部 scrollback

#### Scenario: BTW streaming 增量确定并只在 footer 保留尾部
- **WHEN** 活跃 side turn 产生满足 Markdown 或 reasoning 视觉行边界的 source 前缀
- **THEN** 系统 SHALL 在 activity drain 时把新增投影 append 到 BTW scrollback
- **THEN** footer SHALL 从 side visible cursor 开始展示尚未成功 drain 的尾部
- **THEN** 系统 SHALL NOT 把未确定尾部提前提交为稳定 record

#### Scenario: BTW resize 恢复当前投影
- **WHEN** BTW 活跃期间终端列宽变化或行数缩小
- **THEN** renderer SHALL destructive replay BTW banner、全部 side records、当前 side in-flight source 至选定 replay boundary 的投影和最新 BTW footer
- **THEN** renderer SHALL 按新宽度重新投影 source
- **THEN** renderer SHALL NOT 错误重放主 transcript 或主 in-flight streaming 行

#### Scenario: BTW 活跃时后台主 streaming 不污染 side 投影
- **WHEN** BTW 活跃且后台主 turn 跨越新的稳定边界
- **THEN** 主 turn MAY 更新自身 in-flight state
- **THEN** renderer SHALL NOT 把主 turn 增量写入 BTW scrollback
- **WHEN** BTW 随后关闭
- **THEN** renderer SHALL destructive replay 最新主 records、主 in-flight source 至选定 replay boundary 的投影和主 pending tail

### Requirement: 主 turn 在 BTW 后台继续且记录不丢失
BTW 活跃期间，主 assistant thinking、streaming、tool continuation、稳定 record 提交、journal 持久化和普通 pending message claim SHALL 继续运行。主稳定 records SHALL 更新主状态但 SHALL NOT append 到 BTW transcript；BTW footer SHALL 提供有界 MAIN activity 摘要。退出 BTW 后，主投影 SHALL 包含 BTW 期间产生的全部最新主 records 和 pending 状态。

#### Scenario: 后台主 tool continuation 不污染 BTW 视图
- **WHEN** BTW 可见时后台主 turn 完成 tool call/result 并继续回答
- **THEN** 主 transcript 和 journal SHALL 正常追加对应 records
- **THEN** 当前 BTW transcript SHALL NOT 显示这些主 records
- **THEN** BTW footer SHALL 更新 MAIN tool 或 streaming activity 摘要

#### Scenario: 返回后补回后台内容
- **WHEN** BTW 打开期间主 turn 追加了稳定 records
- **AND** 用户关闭 BTW
- **THEN** renderer SHALL 从最新主状态完整重放主 transcript
- **THEN** 所有 BTW 期间隐藏的主 records SHALL 可见且顺序不变

### Requirement: Esc 原子丢弃 BTW 并隔离迟到 callback
BTW command session 接收 Esc 时 SHALL 立即使当前 BTW conversation 和 side turn identity 失效，abort 仍运行的 side turn，丢弃全部 BTW records、draft、queued commit 与 committed source state，关闭 command session并恢复主投影。迟到的 side callback、activity tick、catch 或 finally SHALL NOT 追加 records、推进 cursor、重绘 BTW 或修改主状态；关闭 BTW SHALL NOT abort 后台主 turn。

#### Scenario: Side streaming 时 Esc
- **WHEN** side assistant 正在 streaming
- **AND** 用户按下 Esc且没有更高优先级 surface
- **THEN** 系统 SHALL abort side run并关闭整个 BTW 会话
- **THEN** 系统 SHALL 丢弃 partial side draft、queued commit、committed source state 和全部 BTW records
- **THEN** destructive repaint SHALL 移除已经写入 BTW scrollback 的 side 行并恢复主投影
- **THEN** 后台主 turn SHALL 继续运行

#### Scenario: 退出后的迟到 token 或 tick 被忽略
- **WHEN** BTW 已关闭并恢复主视图
- **AND** 旧 side provider callback 或 activity tick 随后到达
- **THEN** callback SHALL 因 conversation 或 turn identity 不匹配而被忽略
- **THEN** 主 transcript、主 cursor、主 footer 和 terminal 输出 SHALL 不包含该 callback 内容

### Requirement: 高优先级主交互暂时覆盖 BTW
主 turn 在 BTW 活跃期间发起 tool approval 或 user question 等既有高优先级交互时，对应 modal SHALL 暂时接管显示和输入。Modal 结束后，若 BTW 仍活跃，系统 SHALL 恢复 BTW 投影；modal 活跃时的 Esc SHALL 先遵循 modal 语义，不得直接关闭 BTW 或中断主 turn。

#### Scenario: 主 approval 覆盖 BTW
- **WHEN** BTW 活跃且后台主 turn 请求 tool approval
- **THEN** approval surface SHALL 接管显示和输入
- **THEN** 用户作出决定后系统 SHALL 恢复仍活跃的 BTW 视图

#### Scenario: Modal 活跃时 Esc
- **WHEN** 主 user question 或 approval surface 覆盖 BTW
- **AND** 用户按下 Esc
- **THEN** 当前 modal SHALL 先处理该按键
- **THEN** BTW SHALL 保持活跃，除非用户在 modal 关闭后再次按 Esc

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

