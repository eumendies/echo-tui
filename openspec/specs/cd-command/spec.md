# cd-command Specification

## Purpose
TBD - created by archiving change add-cd-command. Update Purpose after archive.
## Requirements
### Requirement: `/cd` 命令匹配与路径解析
系统 SHALL 提供本地 slash command `/cd <path>`，用于把当前会话迁移到目标目录并把工作目录切换到该目录。该命令 SHALL 由默认 slash command handlers 暴露，并向 slash suggestion 与帮助文案提供名称和说明。

命令匹配 SHALL 只接受 `/cd` 与 `/cd <path>` 两种形态。`/cd` 后必须存在空白或字符串结束，因此 `/cdx`、`/cdfoo` 之类的输入 SHALL NOT 被该 handler 消费。目标路径 SHALL 支持 `~` 展开与基于当前工作目录的相对路径解析。系统 SHALL 要求目标是已存在且为目录的路径；文件路径、不存在的路径与无权限路径 SHALL 返回可读的中文失败原因。

无参数 `/cd` SHALL 展示用法与当前工作目录，并 SHALL NOT 改变任何会话状态。

#### Scenario: 匹配无参数与带参数形态
- **WHEN** 用户提交 `/cd`、`/cd `、`/cd ../other` 或 `/cd ~/code/project`
- **THEN** 默认 slash command runtime SHALL 将其路由到 `/cd` handler
- **WHEN** 用户提交 `/cdx` 或 `/cdfoo`
- **THEN** `/cd` handler SHALL NOT 消费该输入

#### Scenario: 解析相对路径与波浪号
- **GIVEN** 当前工作目录为 `/a/b`
- **WHEN** 用户提交 `/cd ../c`
- **THEN** 目标目录 SHALL 解析为 `/a/c`
- **WHEN** 用户提交 `/cd ~/d`
- **THEN** 目标目录 SHALL 解析为用户 home 下的 `d`

#### Scenario: 无参数显示用法
- **WHEN** 用户提交不带参数的 `/cd`
- **THEN** 系统 SHALL 展示 `/cd <path>` 用法与当前工作目录
- **THEN** 当前会话、工作目录与 transcript SHALL 保持不变

#### Scenario: 目标不是目录
- **WHEN** 目标路径不存在、指向普通文件或不可访问
- **THEN** 系统 SHALL 展示指出该问题的中文失败原因
- **THEN** 系统 SHALL NOT 改变工作目录、会话内容或任何持久化文件

### Requirement: 会话随目录迁移且源分区不再列出
系统 SHALL 在 `/cd` 成功后把当前会话迁移到目标目录的项目分区，并保持 session id、records、compaction、todo state、change history 与标题不变。迁移成功的提交点 SHALL 是源 journal 已从源分区移除且该会话可从目标分区加载；在此之前系统 SHALL NOT 宣称迁移成功。

迁移完成后，源工作目录的会话枚举 SHALL NOT 再返回该会话，`/resume` 与 `/reference` 在源目录 SHALL NOT 列出它；目标工作目录的 `/resume` SHALL 能列出并恢复它。后续对话 SHALL 只写入目标分区。

#### Scenario: 迁移后源目录不可恢复
- **GIVEN** 会话 A 在目录 `/src` 中已持久化
- **WHEN** 用户在 `/src` 中执行 `/cd /dst` 且迁移成功
- **THEN** 在 `/src` 中打开 `/resume` SHALL NOT 列出会话 A
- **THEN** 在 `/dst` 中打开 `/resume` SHALL 列出会话 A
- **THEN** 在 `/dst` 中恢复会话 A SHALL 得到迁移前的 records、compaction、todo state 与 change history

#### Scenario: 迁移后继续写入新分区
- **GIVEN** 会话 A 已从 `/src` 迁移到 `/dst`
- **WHEN** 用户在 `/dst` 中继续提交消息
- **THEN** 新 records SHALL 追加到 `/dst` 分区中的会话 A journal
- **THEN** `/src` 分区 SHALL NOT 因该写入重新出现会话 A

#### Scenario: session id 与内容保持不变
- **WHEN** `/cd` 成功迁移一个已持久化会话
- **THEN** 迁移后的 session id SHALL 等于迁移前的 session id
- **THEN** 迁移本身 SHALL NOT 追加、删除或改写任何 transcript record 之外的内容

### Requirement: 会话 sidecar 随迁移跟随
系统 SHALL 尽力把该会话的 model/effort settings sidecar 与会话级工具授权 sidecar 一并迁移到目标分区。两个 sidecar 的迁移 SHALL NOT 成为 journal 迁移的前置条件：任一 sidecar 迁移失败 SHALL 使结果降级为"目标分区不存在该 sidecar"，并 SHALL NOT 撤销已经提交的 journal 迁移。

迁移成功后，目标目录中该会话的 model/effort 选择与已批准工具 SHALL 继续生效；系统 SHALL NOT 因迁移而把模型回落到全局默认，也 SHALL NOT 要求重新批准已经批准过的工具。

#### Scenario: 迁移后模型与授权继续生效
- **GIVEN** 会话 A 在 `/src` 中选择了非默认 model 与 effort override，并批准过某个工具
- **WHEN** 用户在 `/src` 中执行 `/cd /dst` 且迁移成功
- **THEN** 会话 A 在 `/dst` 中 SHALL 继续使用原 model 与 effort override
- **THEN** 已批准的工具 SHALL 继续免审批
- **THEN** 重启后用 `/resume` 在 `/dst` 恢复会话 A SHALL 保持同样的 model/effort 与工具授权

#### Scenario: sidecar 迁移失败不阻塞会话迁移
- **GIVEN** 会话 A 已成功迁移到 `/dst`
- **WHEN** 某个 sidecar 的迁移失败
- **THEN** `/cd` SHALL 仍然成功
- **THEN** 目标分区 SHALL 视为不存在该 sidecar，模型回落全局默认或工具授权从空集合开始
- **THEN** 源分区 SHALL NOT 遗留该会话的可用 sidecar；目标写入失败时，源 sidecar MAY 保留为不可达文件，供人工恢复，SHALL NOT 先删除源再写目标

### Requirement: 迁移后运行环境跟随新目录
系统 SHALL 在 `/cd` 成功后让当前标签的工作目录对全部按 cwd 派生的运行环境生效，包括本地工具的相对路径解析、bash 工作目录与沙箱可写根、AGENTS.md 指令链与 system prompt 的当前目录、项目 skill 目录、子 Agent 执行目录、usage 账本分区、shell mode 执行目录、`@` 文件选择器根目录、banner 目录段与 `/diff` 的仓库解析。

单次 assistant run SHALL 使用该 run 启动时的工作目录快照，运行途中 SHALL NOT 改变自己的工具根或 system prompt 目录。`/cd` SHALL 只改变当前标签的工作目录；其他标签的工作目录、会话、运行中请求与后台任务 SHALL 保持不变。系统 SHALL NOT 通过进程级 `process.chdir` 表达标签工作目录；启动期诊断上下文与更新流程 MAY 继续使用启动目录。

#### Scenario: 工具与 shell 落在新目录
- **GIVEN** 用户已从 `/src` 迁移到 `/dst`
- **WHEN** 模型调用 `read_files` 传入相对路径，或用户在 shell mode 执行 `pwd`
- **THEN** 相对路径 SHALL 基于 `/dst` 解析
- **THEN** shell 命令 SHALL 在 `/dst` 中执行

#### Scenario: 指令链与 skill 目录跟随
- **GIVEN** `/dst` 及其父目录存在与被迁移会话原目录不同的 AGENTS.md 或项目 skill
- **WHEN** 迁移后在 `/dst` 中发起新的 assistant run
- **THEN** 该 run 的 system prompt SHALL 使用 `/dst` 的目录与 AGENTS.md 指令链
- **THEN** 可用项目 skill 目录 SHALL 来自 `/dst`

#### Scenario: usage 写入新分区
- **WHEN** 迁移后的第一次 assistant run 产生 provider usage
- **THEN** 该 usage 事件 SHALL 记入目标目录对应的项目分区
- **THEN** 系统 SHALL NOT 把历史 usage 事件搬到新分区

#### Scenario: 单次 run 内目录固定
- **GIVEN** 一次 assistant run 已经启动
- **WHEN** 该 run 执行多次工具调用
- **THEN** 每次工具调用的工作目录 SHALL 等于该 run 启动时的目录快照

#### Scenario: 其他标签保持原目录
- **WHEN** 标签 A 从 `/src` 执行 `/cd /dst`，标签 B 仍停留在 `/src`
- **THEN** 标签 B 的后续工具、shell、banner 与 transcript 写入 SHALL 继续使用 `/src`
- **THEN** 标签 B 的运行中请求与后台任务 SHALL NOT 被中断或迁移

#### Scenario: 不依赖进程级工作目录
- **WHEN** 标签 A 成功切换工作目录
- **THEN** 系统 SHALL NOT 依赖 `process.chdir` 使标签 A 的派生消费者读取到新目录
- **THEN** 进程级诊断上下文 MAY 继续报告启动目录

### Requirement: 迁移结果反馈与可追溯 notice
系统 SHALL 在 `/cd` 成功后追加且仅追加一条 `local_notice` transcript record，说明迁移来源目录与目标目录。该 notice SHALL 与被迁移会话一起进入目标分区 journal，使该会话在新目录 `/resume` 后仍能看到迁移事实。该 notice SHALL NOT 作为 user、assistant、tool 或 error record 存在。

系统 SHALL 使用命令行内联面板展示迁移成功或失败结果，包含最终工作目录。

#### Scenario: 成功迁移写入一条 notice
- **WHEN** `/cd` 成功迁移一个已持久化会话
- **THEN** transcript SHALL 追加恰好一条 `local_notice` record
- **THEN** 该 record 文本 SHALL 同时包含迁移来源目录与目标目录
- **THEN** 迁移成功后在该会话中继续对话 SHALL NOT 追加第二条迁移 notice

#### Scenario: notice 随会话迁移
- **WHEN** 会话已在 `/dst` 中重新 `/resume`
- **THEN** 迁移 notice SHALL 出现在恢复后的 transcript 中

#### Scenario: 失败不写 notice
- **WHEN** `/cd` 因路径无效、journal 迁移失败或目标为当前目录而未迁移会话
- **THEN** transcript SHALL NOT 追加迁移 notice

### Requirement: 空会话只切换目录
系统 SHALL 允许在尚无持久化 journal 的会话中执行 `/cd`。此时系统 SHALL 只切换工作目录并重建界面，SHALL NOT 创建 journal、SHALL NOT 创建 sidecar、SHALL NOT 追加迁移 notice。后续首次提交 SHALL 在新分区创建 journal。

#### Scenario: 空会话切换目录
- **GIVEN** 当前会话尚未产生任何持久化 journal
- **WHEN** 用户执行 `/cd /dst`
- **THEN** 当前工作目录 SHALL 变为 `/dst`
- **THEN** 系统 SHALL NOT 在任一项目分区创建 journal 或 sidecar
- **THEN** 该会话首次提交消息 SHALL 在 `/dst` 分区创建 journal

### Requirement: 迁移失败保持原工作目录与会话
系统 SHALL 在 `/cd` 未能完成 journal 迁移时保持当前工作目录、当前会话身份、可见 transcript 与后续写入能力全部不变。迁移前 SHALL NOT 切换工作目录，因此不存在"目录已切换但会话仍在源分区"的状态。

目标目录等于当前工作目录时，系统 SHALL 报告未发生迁移并 SHALL NOT 重放会话或重绘整屏。

#### Scenario: journal 迁移失败
- **GIVEN** 当前会话在 `/src` 中已持久化
- **WHEN** journal 迁移因 I/O 错误失败
- **THEN** 当前工作目录 SHALL 保持 `/src`
- **THEN** 当前会话 SHALL 可继续提交消息并写入 `/src` 分区
- **THEN** 系统 SHALL 展示脱敏的中文失败原因

#### Scenario: 目标等于当前目录
- **WHEN** 用户提交的 `/cd` 目标解析后等于当前工作目录
- **THEN** 系统 SHALL 报告已在目标目录
- **THEN** 系统 SHALL NOT 重放会话、迁移文件或追加 notice

### Requirement: `/cd` 不在响应期启动
系统 SHALL NOT 接受 active assistant turn 期间的 `/cd` 启动。该命令 SHALL NOT 声明响应期可用，由 command runtime 的既有门控拒绝；门控拒绝 SHALL NOT 改变工作目录或会话状态。

#### Scenario: 响应期提交被拒绝
- **GIVEN** 当前 assistant turn 处于 thinking、streaming 或工具执行阶段
- **WHEN** 用户提交 `/cd /dst`
- **THEN** 系统 SHALL NOT 启动 `/cd` handler
- **THEN** 工作目录、会话身份与持久化文件 SHALL 保持不变

#### Scenario: 空闲后可正常执行
- **WHEN** 当前没有 active assistant turn、command surface 或审批面板
- **THEN** 提交 `/cd /dst` SHALL 正常启动 `/cd` handler

