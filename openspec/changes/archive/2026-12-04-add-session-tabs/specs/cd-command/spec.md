## MODIFIED Requirements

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
