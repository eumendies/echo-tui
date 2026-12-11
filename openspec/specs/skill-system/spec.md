# skill-system Specification

## Purpose
定义 `echo_tui` skill 系统的外部行为，包括 skill 文件发现、元数据解析、短 catalog 常驻注入、完整内容按需加载、使用记录识别、skill 启用管理、按 skill 的模型策略，以及 slash command 边界。
## Requirements
### Requirement: Built-in skill 资源随应用版本发布
系统 SHALL 将 built-in skill 的 `SKILL.md`、`reference/`（如有）和 `scripts/` 资源复制到编译产物并包含在 npm 发布包中。Built-in skill 的 source path SHALL 基于当前安装包位置解析，不得依赖固定 npm 前缀、当前工作目录或复制到用户目录的陈旧副本。

#### Scenario: 构建产物包含 agent-memory skill
- **WHEN** 项目完成生产构建或生成 npm 发布包
- **THEN** `dist/src` SHALL 包含具有完整操作协议的 `agent-memory/SKILL.md` 和 CommonJS 脚本
- **THEN** npm 包文件清单 SHALL 包含这些资源

#### Scenario: 从 npm 安装目录加载资源
- **WHEN** echo-tui 通过局部、全局或链接式 npm 安装运行
- **THEN** skill registry SHALL 从实际包目录发现 built-in `agent-memory`
- **THEN** `use_skill` SHALL 返回该安装目录下的 source path 和稳定相对资源清单

### Requirement: skill 文件发现和元数据解析
系统 SHALL 从应用包内 built-in skill root、用户级 `~/.echo/skills/<skill-name>/SKILL.md` 和项目级 `.echo/skills/<skill-name>/SKILL.md` 发现 skill。每个有效 skill SHALL 至少提供名称和描述，供系统生成可注入 provider 的短 catalog。发现优先级 SHALL 为 project 高于 user、user 高于 builtin；同名高优先级 skill SHALL 完整覆盖低优先级 skill 的元数据、正文和资源。

#### Scenario: 发现 built-in skill
- **WHEN** 当前安装包包含有效的 built-in `agent-memory/SKILL.md`
- **THEN** 系统 SHALL 把 `agent-memory` 识别为可用 skill
- **THEN** catalog SHALL 包含该 skill 的名称和描述

#### Scenario: 发现项目级 skill
- **WHEN** 当前工作区存在 `.echo/skills/code-review/SKILL.md`
- **THEN** 系统 SHALL 把 `code-review` 识别为可用 skill
- **THEN** catalog SHALL 包含该 skill 的名称和描述

#### Scenario: 发现用户级 skill
- **WHEN** 用户目录存在 `~/.echo/skills/unit-test/SKILL.md`
- **THEN** 系统 SHALL 把 `unit-test` 识别为可用 skill
- **THEN** 该 skill SHALL 可被 `use_skill` 工具按名称加载

#### Scenario: 高优先级 skill 覆盖同名低优先级 skill
- **WHEN** built-in、用户级或项目级目录存在同名 skill
- **THEN** 系统 SHALL 使用优先级最高来源的元数据、内容和资源
- **THEN** catalog SHALL 只包含该名称的一条 skill 记录

#### Scenario: 解析 SKILL.md frontmatter
- **WHEN** `SKILL.md` 以包含 `name` 和 `description` 的 frontmatter 开头
- **THEN** 系统 SHALL 使用 frontmatter 中的字段作为 skill 元数据
- **THEN** 系统 SHALL 把 frontmatter 后的 markdown 正文作为可加载的 skill 内容

#### Scenario: 无效 skill 不阻断主流程
- **WHEN** 某个 `SKILL.md` 缺少必要元数据或内容无法读取
- **THEN** 系统 SHALL 不因该文件阻止 TUI 启动或普通 agent 请求
- **THEN** 对该 skill 的显式加载 SHALL 返回明确失败信息

### Requirement: skill catalog 常驻注入
系统 SHALL 仅在当前运行 registry 已注册 `use_skill` 时，在 provider system prompt 中自动注入短 skill catalog，使模型知道当前可用 skill 及其适用场景。下述目录预算与投影场景 SHALL 以该工具在当前运行可用为前提；未注册时 SHALL 不自动注入目录，不改变 enabled Skill snapshot、用户显式 Skill 命令或子运行独立 scope。catalog SHALL 只使用 skill 名称和 description 投影，不得包含完整 `SKILL.md` 正文。系统 SHALL 按当前模型 context window 和归一化配置比例限制 catalog 的估算 token 占用，并 SHALL 在一次 agent run 的全部 provider continuation 中复用同一 catalog 投影。

#### Scenario: 存在 skill 且完整 catalog 未超过预算
- **WHEN** 发起 provider 请求且 registry 中存在可用 skill
- **AND** 完整 skill catalog 的估算 token 未超过当前 context window 的配置比例预算
- **THEN** system prompt SHALL 包含全部可用 skill 的原始名称和完整 description
- **THEN** system prompt SHALL 指示模型在任务匹配时调用 `use_skill`
- **THEN** catalog 文本 SHALL 与未启用预算截断时的既有格式保持一致

#### Scenario: catalog 超过预算时公平截断长 description
- **WHEN** 完整 skill catalog 的估算 token 超过当前 context window 的配置比例预算
- **AND** 固定 header、格式和全部 skill 名称能够放入该预算
- **THEN** 系统 SHALL 保留全部可用 skill 名称
- **THEN** 系统 SHALL 使用统一动态 description 上限保持短 description 完整并截断超出上限的长 description
- **THEN** 投影后的完整 catalog 估算 token SHALL 不超过该预算

#### Scenario: 截断 description 保留首尾语义
- **WHEN** 某个 skill description 因 catalog 预算被截断
- **THEN** 投影 SHALL 保留该 description 的头部和尾部内容
- **THEN** 投影 SHALL 使用显式的 `[…description truncated…]` 标记表示中间内容被移除
- **THEN** 投影 SHALL NOT 产生被切断的 Unicode surrogate pair

#### Scenario: 固定开销超过预算时退化为 names-only
- **WHEN** skill catalog 的固定 header、格式和全部 skill 名称已经超过配置预算
- **THEN** system prompt SHALL 仍保留全部可用 skill 名称
- **THEN** system prompt SHALL 省略 skill description 并使用 names-only 投影
- **THEN** 系统 SHALL NOT 为满足预算而删除、重命名或截断 skill 名称

#### Scenario: 一次 agent run 内 catalog 投影稳定
- **WHEN** 一次 agent run 因 tool call 产生一个或多个 provider continuation
- **THEN** 所有 continuation SHALL 使用 run 初始化时创建的同一 skill catalog 投影
- **THEN** 系统 SHALL NOT 因 conversation token 增长或运行中配置变化重新截断 catalog

#### Scenario: provider 投影不修改原始 skill metadata
- **WHEN** provider-facing catalog 使用 truncated 或 names-only 投影
- **THEN** `/skills`、slash suggestion、显式 skill 调用和 `use_skill` 加载路径 SHALL 继续使用原始 skill metadata
- **THEN** 系统 SHALL NOT 将截断后的 description 写回 `SKILL.md` 或 skill 状态文件

#### Scenario: 无 skill 时不注入空 catalog
- **WHEN** 发起 provider 请求且 registry 中没有可用 skill
- **THEN** system prompt SHALL 不包含空的 skill catalog 区块

#### Scenario: catalog 不包含完整正文
- **WHEN** skill 的 `SKILL.md` 正文包含长工作流说明
- **THEN** system prompt 中的 catalog SHALL NOT 包含该长正文
- **THEN** 该正文 SHALL 只能通过 `use_skill` 工具加载

#### Scenario: 禁用主 Agent Skill 工具不丢弃父快照
- **WHEN** 主 Agent 禁用 `use_skill`，且仍允许委派具有该工具的子 Agent
- **THEN** 主运行 SHALL 不自动注入 Skill catalog
- **THEN** 父 enabled Skill snapshot SHALL 保留，子运行 SHALL 按自身 registry 与 allowlist 生成目录并加载 Skill
- **THEN** `/skills` 管理与用户显式 Skill 命令 SHALL 保持既有语义且不得重新授予主运行的禁用工具

### Requirement: skill 内容按需加载
系统 SHALL 通过 `use_skill` 工具按名称加载完整 skill 内容。加载结果 SHALL 包含 skill 名称、来源、可选参数和正文，并 SHALL 作为普通 tool result 进入 transcript。

#### Scenario: 加载存在的 skill
- **WHEN** `use_skill` 收到 `{ "name": "code-review" }`
- **THEN** 系统 SHALL 读取匹配的 `SKILL.md`
- **THEN** tool result SHALL 标记成功并包含 skill 正文

#### Scenario: 加载时携带参数
- **WHEN** `use_skill` 收到 `{ "name": "code-review", "arguments": "src/foo.ts" }`
- **THEN** tool result SHALL 包含该 arguments 文本
- **THEN** tool result SHALL 保留完整 skill 正文供模型继续执行

#### Scenario: 加载不存在的 skill
- **WHEN** `use_skill` 收到未知 skill 名称
- **THEN** tool result SHALL 标记失败
- **THEN** result 文本 SHALL 包含可用 skill 名称或提示用户查看 catalog

### Requirement: Subagent catalog 与 Skill 加载共享运行作用域
系统 SHALL 在每次 primary assistant run 初始化时从同一个 SkillManager 捕获不可变 enabled Skill snapshot，该 snapshot SHALL 包含按既有来源优先级胜出的原始 catalog、正文和资源加载结果。Primary catalog、Primary `use_skill` 以及该父运行创建的所有 Subagent scoped registries SHALL 从同一 snapshot 派生；运行中的 Skill 文件、资源或 enabled 状态变化 SHALL 只影响后续 primary run。每个 Subagent scoped registry SHALL 用同一允许名称集合实现 `listCatalog()` 与 `loadSkill()`，失败结果中列出的 available Skills SHALL 也限制在该 scope 内。

#### Scenario: Prompt 与加载使用同一 scope
- **WHEN** Subagent 的 effective Skill 集合只包含 `code-review`
- **THEN** system prompt catalog SHALL 只公布 `code-review`
- **THEN** `use_skill` SHALL 能加载 `code-review`，并 SHALL 拒绝同一父 snapshot 中其他 Skill 名称

#### Scenario: 未授权加载不泄露隐藏目录
- **WHEN** Subagent 调用 `use_skill` 请求不在自身 effective 集合中的名称
- **THEN** tool result SHALL 标记失败且不包含目标 Skill 正文、资源或来源路径
- **THEN** 失败结果的 available Skills SHALL 只包含该 Subagent scope 中允许的名称

#### Scenario: 父运行期间修改 Skill 状态
- **WHEN** primary run 已捕获 snapshot 后，用户禁用 Skill、修改 `SKILL.md` 或替换资源
- **THEN** 当前 primary continuation 与后续 Subagent 委派 SHALL 继续使用原 snapshot
- **THEN** 下一 primary run SHALL 捕获届时生效的新状态和内容

#### Scenario: 同名 Skill 使用冻结时的有效来源
- **WHEN** allowlist 包含一个同时存在 project、user 或 builtin 定义的 Skill 名称
- **THEN** scoped registry SHALL 使用父 snapshot 中按既有优先级胜出的单个定义
- **THEN** allowlist SHALL NOT 跨来源合并元数据、正文或资源

### Requirement: Subagent 按自身模型预算 Skill catalog
每个 Subagent runtime SHALL 在最终模型配置和 effective Skill scope 已解析后，使用自身 context window 与当前 run 冻结的 catalog context ratio 创建一次 provider-facing Skill catalog 投影。该投影 SHALL 在该子运行的全部 continuation 中复用，并 SHALL NOT 复用父模型已经 truncated 或 names-only 的投影。Primary run SHALL 继续独立使用自己的模型窗口生成投影。

#### Scenario: 父子模型窗口不同
- **WHEN** Subagent 使用与父 Agent 不同 context window 的模型
- **THEN** 子 catalog SHALL 从 scoped 原始 metadata 按子模型窗口重新计算预算和截断模式
- **THEN** 父 catalog 的 description 截断结果 SHALL NOT 成为子投影的输入

#### Scenario: 子运行 continuation 保持稳定
- **WHEN** Subagent 因一次或多次工具调用产生 provider continuation
- **THEN** 每次 continuation SHALL 使用该子运行初始化时创建的同一 catalog 投影
- **THEN** system context SHALL NOT 因运行中配置或上下文增长重新计算 Skill 集合

### Requirement: skill 附加资源发现
系统 SHALL 在加载有效 skill 时发现该 skill root 下的附加资源文件，并在加载结果中提供稳定的扁平相对路径清单。资源清单 SHALL 只作为发现索引，不自动读取文件内容、不自动执行脚本、不改变工具审批或执行权限。

#### Scenario: 加载 skill 时包含资源清单
- **WHEN** skill root 下存在 `reference/checklist.md` 和 `scripts/collect-diff.sh`
- **AND** 用户或模型加载该 skill
- **THEN** 加载结果 SHALL 包含 `[Skill Resources]` 区块
- **THEN** 该区块 SHALL 包含 `- reference/checklist.md` 和 `- scripts/collect-diff.sh` 形式的扁平相对路径条目

#### Scenario: 没有资源时不输出空区块
- **WHEN** skill root 下不存在可发现的附加资源文件
- **AND** 用户或模型加载该 skill
- **THEN** 加载结果 SHALL 包含 skill 正文
- **THEN** 加载结果 SHALL NOT 包含空的 `[Skill Resources]` 区块

#### Scenario: catalog 不包含资源清单
- **WHEN** provider system prompt 注入 skill catalog
- **THEN** catalog SHALL 仍只包含 skill 名称和描述
- **THEN** catalog SHALL NOT 包含该 skill 的附加资源路径

#### Scenario: direct slash 调用包含同样资源清单
- **WHEN** 用户通过 `/<skill-name> [arguments...]` 直接调用带有附加资源的 enabled skill
- **THEN** 追加的 user transcript record SHALL 包含 skill 正文
- **THEN** 该 user transcript record SHALL 包含与 `use_skill` 加载结果等价的扁平资源路径清单

#### Scenario: 资源发现失败不影响 skill 加载
- **WHEN** 某个资源目录不可读或包含不可列出的条目
- **AND** `SKILL.md` 本身有效且可读取
- **THEN** 系统 SHALL 仍允许该 skill 出现在 catalog 并被加载
- **THEN** 系统 SHALL 跳过无法发现的资源，而不是让 skill 加载失败

### Requirement: skill 使用记录
系统 SHALL 能从 transcript 中识别 skill 使用记录。第一版 skill 使用记录 SHALL 来自模型调用 `use_skill` 后产生的 tool_call/tool_result 记录。

#### Scenario: 模型自动调用产生使用记录
- **WHEN** 模型调用 `use_skill` 并得到 tool result
- **THEN** agent loop SHALL 追加对应 `tool_call` record
- **THEN** agent loop SHALL 追加对应 `tool_result` record
- **THEN** 系统 SHALL 能从 transcript 中识别该次 skill 使用

#### Scenario: 非 use_skill 工具调用不计为 skill 使用
- **WHEN** transcript 包含其他工具的 tool_call/tool_result 记录
- **THEN** 系统 SHALL NOT 把这些记录识别为 skill 使用记录

### Requirement: 第一版不提供 slash skill command
系统 SHALL NOT 在本 change 中新增 `/skill` slash command。未来若引入 slash 方式加载 skill，该 slash 调用产生的 skill 内容 SHALL 以 user message 形式进入上下文，而不是伪造为模型发起的 `use_skill` tool_call/tool_result。

#### Scenario: 默认 slash command 不包含 /skill
- **WHEN** 系统创建默认 slash command handlers 或 suggestion descriptors
- **THEN** 默认命令集合 SHALL NOT 包含 `/skill`

#### Scenario: slash skill 调用不伪造工具调用
- **WHEN** 后续 change 设计 slash skill 调用
- **THEN** 该设计 SHALL NOT 要求把用户 slash 调用表达为模型 `use_skill` tool_call
- **THEN** 加载出的 skill 内容 SHALL 以 user message 语义注入后续上下文

### Requirement: skill 启用状态持久化
系统 SHALL 支持持久化 discovered skill 的启用状态。每个 discovered skill 默认 enabled；被禁用的 skill SHALL 记录在其当前生效来源对应的 JSON 状态文件中。Project 和 user 来源 SHALL 继续写入各自 skill root；builtin 来源 SHALL 把状态写入用户级 `~/.echo/skills/skills.json`，不得修改 npm 安装目录。

#### Scenario: 默认 skill 为 enabled
- **WHEN** built-in、项目级或用户级 skill root 中存在有效 `SKILL.md` 且没有对应状态
- **THEN** 系统 SHALL 将该 skill 视为 enabled
- **THEN** 该 skill SHALL 可进入 enabled catalog、slash suggestion 和 `use_skill` 加载路径

#### Scenario: 从项目级状态文件读取 disabled skill
- **WHEN** `.echo/skills/skills.json` 包含有效 disabled 状态
- **THEN** 对应项目级 skill SHALL 被视为 disabled
- **THEN** 其他未列入 disabled 的项目级 skill SHALL 仍被视为 enabled

#### Scenario: 从用户级状态文件读取 disabled user skill
- **WHEN** `~/.echo/skills/skills.json` 将某个当前生效的用户级 skill 标记为 disabled
- **THEN** 该用户级 skill SHALL 被视为 disabled
- **THEN** 其他未列入 disabled 的用户级 skill SHALL 仍被视为 enabled

#### Scenario: 用户级状态控制当前生效的 builtin skill
- **WHEN** `agent-memory` 的当前生效来源为 builtin，且用户级 skill 状态将其标记为 disabled
- **THEN** `agent-memory` SHALL 不进入 enabled catalog 或 `use_skill` 加载路径
- **THEN** `/skills` 重新启用时 SHALL 更新用户级状态文件而不是包内目录

#### Scenario: 状态跟当前生效 skill source 绑定
- **WHEN** 高优先级 skill 覆盖同名低优先级 skill
- **THEN** 系统 SHALL 使用当前生效来源对应的状态决定该 skill 是否 enabled
- **THEN** `/skills` 保存时 SHALL 写入该来源规定的状态位置

#### Scenario: 状态文件损坏时安全降级
- **WHEN** skill 状态文件不可读、不是合法 JSON 或 disabled 字段无效
- **THEN** 系统 SHALL NOT 阻止 TUI 启动或普通 agent 请求
- **THEN** 系统 SHALL 对对应来源的 discovered skills 使用默认 enabled 状态

### Requirement: skills 命令
系统 SHALL 提供单一 `/skills` slash command 作为 skill 管理入口。`/skills` SHALL 展示所有有效 discovered skills 及其 enabled/disabled 状态、来源和描述，并 SHALL 允许用户在 command surface 中批量切换 skill 启用状态并保存。在 fullscreen 后端，`/skills` SHALL 以整屏页面呈现同一份 surface：宽终端 SHALL 以「表格 + 焦点 skill 预览」分栏展示启停、名称、来源、模型与 effort 以及显式的模型/effort 策略，窄终端 SHALL 退回单栏表格并在列表下方给出焦点 skill 的预览；呈现方式 SHALL NOT 改变 surface 字段、启用草稿语义或按键语义，inline 后端的可见输出 SHALL 保持不变。

#### Scenario: /skills 打开管理面板
- **WHEN** 用户提交纯 `/skills`
- **THEN** 系统 SHALL 打开包含所有有效 discovered skills 的 skills command surface
- **THEN** 每个 skill 的初始开关状态 SHALL 反映当前持久化 enabled 状态
- **THEN** disabled skill SHALL 仍出现在 surface 中以便重新启用
- **THEN** 系统 SHALL NOT 触发 agent 请求

#### Scenario: /skills 展示 list 信息
- **WHEN** `/skills` surface 处于活跃状态且存在 discovered skills
- **THEN** 每个 skill SHALL 显示名称、来源、描述和 enabled/disabled 状态
- **THEN** surface SHALL 显示当前 enabled skill 数量和总 skill 数量

#### Scenario: /skills 空状态
- **WHEN** 用户提交纯 `/skills` 且当前没有有效 discovered skills
- **THEN** 系统 SHALL 打开可关闭的本地 command surface
- **THEN** surface SHALL 告知当前没有发现可用 skill
- **THEN** surface SHALL 提示项目级和用户级 skill 目录位置

#### Scenario: /skills 中切换草稿状态
- **WHEN** `/skills` surface 处于活跃状态且用户按 Space
- **THEN** 系统 SHALL 切换当前选中 skill 的草稿 enabled 状态
- **THEN** 系统 SHALL 只更新 command session surface/data
- **THEN** 系统 SHALL NOT 立即写入 skill 状态文件

#### Scenario: /skills 中确认保存状态
- **WHEN** `/skills` surface 处于活跃状态且用户切换若干 skill 后按 Enter
- **THEN** 系统 SHALL 将草稿状态保存到对应 skill root 的 `skills.json`
- **THEN** 系统 SHALL 关闭 command session 并清空 composer
- **THEN** 系统 SHALL NOT 触发 agent 请求

#### Scenario: /skills 中取消不保存
- **WHEN** `/skills` surface 处于活跃状态且用户切换若干 skill 后按 Esc
- **THEN** 系统 SHALL 放弃草稿状态
- **THEN** 系统 SHALL NOT 修改任何 skill 状态文件
- **THEN** 系统 SHALL 关闭 command session 并清空 composer

#### Scenario: /skills 子命令不再命中本地命令
- **WHEN** 用户提交以 `/skills` 开头但不精确等于 `/skills` 的输入，例如 `/skills list` 或 `/skills manage`
- **THEN** `SkillsCommandHandler` SHALL NOT 命中该输入
- **THEN** 该输入 SHALL 按通用 slash 解析后续规则处理，而不是打开 skills command surface

#### Scenario: /skills 整屏页面呈现
- **WHEN** fullscreen 后端打开 `/skills` 且存在 discovered skills
- **THEN** 页面 SHALL 占满终端全部行数，并给出标题、启用计数、策略说明、表格栏头与键位提示
- **THEN** 表格 SHALL 逐列展示启停、名称、来源、模型与 effort，活动字段的列头 SHALL 与其它列可区分
- **THEN** 宽终端 SHALL 在右侧给出焦点 skill 的名称、来源与启停、折行描述以及显式的模型与 effort 策略
- **THEN** 页面 SHALL NOT 推断未覆盖策略的有效值，SHALL NOT 新增按键语义，SHALL NOT 改写 surface 数据

### Requirement: slash 直接调用 skill
系统 SHALL 支持用户通过 `/<skill-name> [arguments...]` 直接调用 enabled skill。该调用 SHALL 读取 skill 完整正文，并将 skill 内容与 arguments 作为一条 user message 追加到 transcript，然后沿用普通用户提交路径触发 agent。

#### Scenario: 调用 enabled skill
- **WHEN** 用户提交 `/<skill-name> [arguments...]` 且该名称匹配 enabled skill
- **THEN** 系统 SHALL 读取该 skill 的完整 `SKILL.md` 正文
- **THEN** 系统 SHALL 追加一条 `role: user` 的 transcript record，内容包含 skill 名称、来源、arguments 和正文
- **THEN** 系统 SHALL 使用包含该 user record 的 transcript 触发普通 agent 请求

#### Scenario: slash skill 调用不伪造工具调用
- **WHEN** 用户通过 slash 直接调用 skill
- **THEN** 系统 SHALL NOT 追加 `use_skill` tool_call record
- **THEN** 系统 SHALL NOT 追加 `use_skill` tool_result record
- **THEN** 加载出的 skill 内容 SHALL 以 user message 语义进入后续上下文

#### Scenario: 调用 disabled skill 时提示
- **WHEN** 用户提交 `/<skill-name> [arguments...]` 且该名称匹配 disabled skill
- **THEN** 系统 SHALL 不执行 skill 注入
- **THEN** 系统 SHALL 展示该 skill 已禁用并可通过 `/skills` 启用的提示
- **THEN** 系统 SHALL NOT 将该 slash 文本作为普通 user message 发送给 agent

#### Scenario: 输入历史保留原始 slash 文本
- **WHEN** 用户通过 slash 直接调用 skill 并触发 agent
- **THEN** transcript 中的 user record SHALL 包含加载后的 skill 内容
- **THEN** composer 历史 SHALL 记录用户输入的原始 slash 文本，而不是完整 skill 正文

### Requirement: slash skill suggestion 只显示 enabled skills
系统 SHALL 在 slash suggestion 中显示内置 slash commands 和当前 enabled skills 对应的 direct invocation entries。disabled skills SHALL NOT 出现在 slash suggestion 中，但仍 SHALL 出现在 `/skills` 管理面板中。

#### Scenario: disabled skill 不提示
- **WHEN** 某个 discovered skill 被状态文件标记为 disabled
- **THEN** slash suggestion SHALL NOT 包含 `/<skill-name>` entry
- **THEN** `/skills` SHALL 仍展示该 skill 及 disabled 状态
- **THEN** `/skills` SHALL 允许用户重新启用该 skill

#### Scenario: manage 保存后 suggestion 立即刷新
- **WHEN** 用户在 `/skills` 中禁用某个 skill 并按 Enter 保存
- **THEN** 后续 slash suggestion SHALL 不再显示该 skill
- **THEN** 系统 SHALL NOT 要求重启 TUI 才刷新 suggestion

#### Scenario: enabled skill 作为 direct slash suggestion
- **WHEN** 某个 discovered skill 处于 enabled 状态且名称不与内置 slash command 冲突
- **THEN** slash suggestion SHALL 包含 `/<skill-name>` entry
- **THEN** 该 entry 的描述 SHALL 来自 skill description 或等价短描述

### Requirement: skill 使用记录包含 slash 来源
系统 SHALL 能从 transcript 中识别 slash 直接调用产生的 skill 使用记录。slash 来源的使用记录 SHALL 来自带有 skill invocation metadata 的 user record，并 SHALL 与模型自动调用 `use_skill` 的记录区分来源。

#### Scenario: slash 调用产生使用记录
- **WHEN** transcript 包含由 slash skill invocation 追加的 user record
- **THEN** 系统 SHALL 能识别该次 skill 使用的 skill 名称、arguments 和 createdAt
- **THEN** 该使用记录的 source SHALL 标识为 slash 或等价来源

#### Scenario: tool 和 slash 使用记录可共存
- **WHEN** transcript 同时包含 `use_skill` tool_call 和 slash skill invocation user record
- **THEN** 系统 SHALL 分别识别两类 skill 使用记录
- **THEN** 系统 SHALL NOT 将普通 user record 误识别为 skill 使用记录

### Requirement: 默认 setup skill 作为用户级 skill 发现
系统 SHALL 将 bootstrap 创建的 `echo-tui-setup` 作为普通用户级 skill 发现、展示、启用/禁用和加载。系统 SHALL NOT 为该 skill 新增 builtin source kind 或绕过现有 skill registry。

#### Scenario: 默认 setup skill 出现在 catalog
- **WHEN** bootstrap 已创建 `~/.echo/skills/echo-tui-setup/SKILL.md`
- **AND** 该 skill 未被用户级 `skills.json` 禁用
- **THEN** skill catalog SHALL 包含 `echo-tui-setup`
- **THEN** 该 catalog entry 的 `sourceKind` SHALL 为 `user`

#### Scenario: use_skill 加载默认 setup skill
- **WHEN** `use_skill` 收到 `{ "name": "echo-tui-setup" }`
- **THEN** 系统 SHALL 按用户级 skill 读取 `~/.echo/skills/echo-tui-setup/SKILL.md`
- **THEN** tool result SHALL 包含该 skill 的正文内容

#### Scenario: 项目级同名 skill 仍然覆盖用户级默认 skill
- **WHEN** 当前工作区存在 `.echo/skills/echo-tui-setup/SKILL.md`
- **AND** 用户目录也存在 bootstrap 创建的 `~/.echo/skills/echo-tui-setup/SKILL.md`
- **THEN** 系统 SHALL 使用项目级 skill 的元数据和内容
- **THEN** catalog SHALL 只包含一条 `echo-tui-setup` 记录

#### Scenario: /skills 可管理默认 setup skill
- **WHEN** 用户提交纯 `/skills`
- **AND** 默认 setup skill 是当前生效的用户级 skill
- **THEN** `/skills` surface SHALL 展示 `echo-tui-setup` 及其 enabled/disabled 状态
- **THEN** 用户保存状态时 SHALL 使用用户级 skill root 的 `skills.json`

### Requirement: skill 模型策略持久化
系统 SHALL 支持在当前生效 skill source root 的 `skills.json` 中持久化按 skill 名称配置的可选 model profile override。未配置 override 的 skill SHALL 在每次显式调用时动态使用全局当前模型；固定 override SHALL 引用 LLM model profile ID，且 SHALL NOT 包含 provider 凭据或改写 `llm.selectedModel`。

#### Scenario: 未配置模型时跟随当前模型
- **WHEN** discovered skill 没有持久化 model profile override
- **THEN** 系统 SHALL 将该 skill 的模型策略显示为“当前模型”或等价动态状态
- **THEN** 用户显式调用该 skill 时 SHALL 使用调用开始时的全局当前 model profile

#### Scenario: 按生效 source root 读取固定模型
- **WHEN** 当前生效 skill 所属 root 的 `skills.json` 为该 skill 保存了有效 model profile ID
- **THEN** 系统 SHALL 将该 profile 作为该 skill 的固定模型策略
- **THEN** 同名但未生效的另一 source root 状态 SHALL NOT 覆盖该策略

#### Scenario: 旧状态文件保持兼容
- **WHEN** skill root 包含只有 `schemaVersion` 和 `disabled` 的旧状态文件
- **THEN** 系统 SHALL 保留该文件表达的 enabled/disabled 状态
- **THEN** 系统 SHALL 将所有未记录模型策略的 skill 视为使用当前模型

#### Scenario: 无效模型状态独立降级
- **WHEN** `skills.json` 的 disabled 字段有效但 model override 字段缺失或格式无效
- **THEN** 系统 SHALL 保留有效的 enabled/disabled 状态
- **THEN** 系统 SHALL 将该 root 的无效模型配置降级为空 override

### Requirement: /skills 行内管理模型策略
系统 SHALL 在现有 `/skills` 单层 surface 中展示每个 skill 的模型和 effort 策略，并 SHALL 提供字段焦点以在同一行内调整两类草稿。系统 SHALL NOT 为模型或 effort 选择打开下拉列表或二级菜单。

#### Scenario: 打开 surface 时展示两类策略
- **WHEN** 用户提交纯 `/skills` 且存在 discovered skills
- **THEN** 每个 skill 行 SHALL 展示其 enabled 状态、名称、当前模型策略和当前 effort 策略
- **THEN** 未配置 model override 的 skill SHALL 展示动态“当前模型”状态
- **THEN** 未配置 effort override 的 skill SHALL 展示动态“模型默认”状态
- **THEN** surface 的初始活动字段 SHALL 为模型

#### Scenario: Tab 切换活动字段
- **WHEN** `/skills` surface 处于活跃状态且用户按 Tab 或 Shift+Tab
- **THEN** 系统 SHALL 在模型和 effort 字段之间切换焦点
- **THEN** 系统 SHALL 只更新 command session surface/data，不写入状态文件或触发 agent 请求

#### Scenario: Left 和 Right 循环切换活动策略
- **WHEN** `/skills` surface 处于活跃状态且用户按 Left 或 Right
- **THEN** 系统 SHALL 按对应方向循环更新当前选中 skill 的活动字段草稿
- **THEN** 模型候选集合 SHALL 包含动态当前模型和全部有效 model profiles
- **THEN** effort 候选集合 SHALL 包含动态模型默认值和全部受支持 `ReasoningEffort` 值
- **THEN** 系统 SHALL NOT 立即写入 `skills.json` 或触发 agent 请求

#### Scenario: 当前 profile 可被固定选择
- **WHEN** 全局当前 profile 也出现在可选 model profiles 中
- **THEN** surface SHALL 同时提供动态“当前模型”和固定到该 profile 的两个不同策略
- **THEN** 用户后续修改全局模型时，只有动态策略 SHALL 跟随变化

#### Scenario: 切换模型不重置 effort
- **WHEN** 用户已为当前 skill 选择 effort 草稿并切换其模型策略
- **THEN** 系统 SHALL 保留该 skill 的 effort 草稿
- **THEN** 切换 effort 策略也 SHALL 保留当前模型草稿

#### Scenario: 保存 enabled、模型和 effort 草稿
- **WHEN** 用户在 `/skills` 中修改 enabled 状态、模型策略或 effort 策略后按 Enter
- **THEN** 系统 SHALL 将三类草稿统一保存到各 skill 当前生效 source root 的 `skills.json`
- **THEN** 没有固定 model 或 effort override 的 skill SHALL 不写入对应映射项
- **THEN** 系统 SHALL 关闭 surface 且不触发 agent 请求

#### Scenario: 取消全部草稿
- **WHEN** 用户修改 enabled 状态、模型策略或 effort 策略后按 Esc
- **THEN** 系统 SHALL 放弃全部草稿并关闭 surface
- **THEN** 系统 SHALL NOT 修改任何 skill state 文件

#### Scenario: 模型配置不可用时仍可管理 skill
- **WHEN** `/skills` 无法读取有效 model profile 列表
- **THEN** 系统 SHALL 继续展示并允许保存 enabled/disabled 和 effort 状态
- **THEN** 模型策略 SHALL 只提供动态当前模型选项

#### Scenario: 窄终端优先展示可操作字段
- **WHEN** `/skills` surface 的终端宽度不足以完整展示 enabled 状态、两类策略、名称、来源和描述
- **THEN** renderer SHALL 先裁剪描述和非活动策略字段
- **THEN** 当前 skill 的 enabled 状态、名称和活动策略字段 SHALL 保持可识别

### Requirement: 显式 slash skill invocation 使用单 turn 模型覆盖
系统 SHALL 仅在用户通过 `/<skill-name> [arguments...]` 显式调用 enabled skill 时应用该 skill 的有效 model profile override。覆盖 SHALL 在当前 agent 调用初始化时选择完整 provider 配置，并与可选 effort override 合并；系统 SHALL NOT 修改全局模型选择或影响后续普通 turn。

#### Scenario: 固定模型执行显式 slash skill
- **WHEN** 用户显式调用配置了有效固定 model profile 的 enabled skill
- **THEN** 当前 agent turn SHALL 使用该 profile 对应的 provider、model、reasoning 配置和 context window
- **THEN** 如果 skill 还配置了 effort override，最终 reasoning effort SHALL 使用该 override
- **THEN** 当前 turn 的 tool continuation SHALL 继续使用同一模型配置

#### Scenario: 动态策略执行显式 slash skill
- **WHEN** 用户显式调用模型策略为“当前模型”的 enabled skill
- **THEN** 当前 agent turn SHALL 按普通配置规则使用调用开始时的全局当前 model profile
- **THEN** 可选 skill effort override SHALL 在该 profile 解析后独立应用

#### Scenario: 覆盖不改变全局选择
- **WHEN** 固定模型的显式 slash skill turn 完成、失败或被中断
- **THEN** `llm.selectedModel` SHALL 保持不变
- **THEN** 后续普通 user turn SHALL 使用届时的全局当前模型

#### Scenario: status line 标记当前固定覆盖
- **WHEN** 显式 slash skill turn 应用了有效固定 model profile 或 effort override
- **THEN** 系统 SHALL 在 user record 后追加一条仅本地可见的本轮 override notice
- **THEN** status line SHALL 将模型显示为 `<model> (SKILL override)` 并展示最终有效 effort
- **THEN** turn 完成、失败或被中断后 status line SHALL 恢复全局当前模型和 effort 显示

#### Scenario: 已删除 profile 回退当前模型
- **WHEN** skill state 引用的 model profile ID 在调用开始时已不存在
- **THEN** 系统 SHALL 使用全局当前 model profile 执行该 slash skill
- **THEN** 系统 SHALL NOT 因陈旧 model override 阻止 skill 加载或自动改写 skill state
- **THEN** 如果 skill 仍有有效 effort override，系统 SHALL 应用该 effort 并保留 `SKILL override` 标记
- **THEN** 如果没有其他有效 override，status line SHALL NOT 显示 `SKILL override` 标记且系统 SHALL NOT 追加 override notice

### Requirement: 自主 use_skill 不触发模型切换
模型自主发起的 `use_skill` tool call SHALL 只加载 skill instructions 和 resources，且 SHALL NOT 读取或应用该 skill 的 model profile override。

#### Scenario: 普通 turn 自主加载配置了固定模型的 skill
- **WHEN** 普通 agent turn 中模型调用 `use_skill` 加载一个配置了固定 override 的 skill
- **THEN** agent turn SHALL 继续使用初始化时的当前模型
- **THEN** 系统 SHALL NOT 重建 provider 或切换到该 skill 的固定模型

#### Scenario: slash skill turn 中自主加载另一个 skill
- **WHEN** 显式 slash skill turn 已使用单 turn 模型覆盖
- **AND** 模型随后通过 `use_skill` 加载另一个具有不同 override 的 skill
- **THEN** 当前 turn SHALL 继续使用显式 slash invocation 初始化时选择的模型
- **THEN** 另一个 skill 的 override SHALL NOT 在 tool continuation 中生效

### Requirement: skill effort 策略持久化
系统 SHALL 支持在当前生效 skill source root 的 `skills.json` 中持久化按 skill 名称配置的可选 reasoning effort override。未配置 override 的 skill SHALL 使用最终选中 model profile 的默认 effort；显式 override SHALL 是受支持的 `ReasoningEffort` 值，并 SHALL NOT 修改全局 model profile 配置。

#### Scenario: 未配置 effort 时使用模型默认值
- **WHEN** discovered skill 没有持久化 effort override
- **THEN** 系统 SHALL 将该 skill 的 effort 策略显示为“模型默认”或等价动态状态
- **THEN** direct slash invocation SHALL 使用调用开始时最终选中 model profile 的 reasoning effort

#### Scenario: 按生效 source root 读取固定 effort
- **WHEN** 当前生效 skill 所属 root 的 `skills.json` 为该 skill 保存了有效 reasoning effort
- **THEN** 系统 SHALL 将该值作为该 skill 的固定 effort 策略
- **THEN** 同名但未生效的另一 source root 状态 SHALL NOT 覆盖该策略

#### Scenario: 显式 none 与模型默认保持区分
- **WHEN** skill effort override 被显式设置为 `none`
- **THEN** 系统 SHALL 将 `none` 保留为有效固定策略
- **THEN** 系统 SHALL NOT 将其解释为缺少 override 或“模型默认”

#### Scenario: 旧状态文件保持兼容
- **WHEN** skill root 的旧 `skills.json` 不包含 effort override 字段
- **THEN** 系统 SHALL 保留该文件表达的 enabled 和 model override 状态
- **THEN** 系统 SHALL 将所有未记录 effort 策略的 skill 视为使用模型默认值

#### Scenario: 无效 effort 状态独立降级
- **WHEN** `skills.json` 的 enabled 或 model override 字段有效但 effort override 字段缺失、格式无效或包含未知值
- **THEN** 系统 SHALL 保留其他有效状态
- **THEN** 系统 SHALL 丢弃无效 effort 条目并将对应 skill 降级为模型默认值

### Requirement: 显式 slash skill invocation 使用单 turn effort 覆盖
系统 SHALL 仅在用户通过 `/<skill-name> [arguments...]` 显式调用 enabled skill 时应用该 skill 的有效 reasoning effort override。系统 SHALL 在解析最终 model profile 后合并 effort override，并 SHALL 在当前 agent turn 及其 tool continuation 中保持最终配置不变。

#### Scenario: 固定 effort 覆盖 profile 默认值
- **WHEN** 用户显式调用配置了固定 effort override 的 enabled skill
- **THEN** 当前 agent turn SHALL 使用该 override 取代最终选中 model profile 的默认 reasoning effort
- **THEN** 当前 turn 的 tool continuation SHALL 继续使用同一 effort

#### Scenario: 模型默认 effort 跟随最终 profile
- **WHEN** 用户显式调用 effort 策略为“模型默认”的 enabled skill
- **THEN** 系统 SHALL 先按普通规则或 skill model override 选出最终 model profile
- **THEN** 当前 turn SHALL 使用该 profile 自带的 reasoning effort

#### Scenario: model 与 effort override 独立生效
- **WHEN** skill 同时配置了 model profile 和 reasoning effort override
- **THEN** 系统 SHALL 使用指定 profile 的 provider、model 和 context window
- **THEN** 系统 SHALL 使用显式 effort override 取代该 profile 自带的 reasoning effort

#### Scenario: 已删除 model profile 不丢弃有效 effort
- **WHEN** skill 引用的 model profile ID 已不存在但仍包含有效 effort override
- **THEN** 系统 SHALL 回退全局当前 model profile
- **THEN** 系统 SHALL 继续把有效 effort override 应用于当前 slash skill turn

#### Scenario: effort 覆盖不改变全局配置
- **WHEN** 固定 effort 的显式 slash skill turn 完成、失败或被中断
- **THEN** 全局 model profile 的 reasoning 配置 SHALL 保持不变
- **THEN** 后续普通 user turn SHALL 使用届时的全局模型配置

#### Scenario: status line 展示最终 effort
- **WHEN** 显式 slash skill turn 应用了有效 model 或 effort override
- **THEN** status line SHALL 标记当前模型为 `SKILL override` 并展示最终有效 effort
- **THEN** 系统 SHALL 追加一条仅本地可见的本轮 override notice
- **THEN** model 与 effort 同时覆盖时系统 SHALL NOT 为同一 turn 追加重复 notice

#### Scenario: 自主 use_skill 不应用 effort 策略
- **WHEN** 进行中的 agent turn 通过 `use_skill` 加载配置了固定 effort 的 skill
- **THEN** 当前 turn SHALL 继续使用初始化时的 reasoning effort
- **THEN** 系统 SHALL NOT 因该 tool call 重建 provider 或修改后续普通 turn 配置

