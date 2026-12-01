# user-memory Specification

## Purpose
定义用户级 memory 的持久化存储、provider transient 注入和 `/memory` 管理 command surface 行为。
## Requirements
### Requirement: 用户级 memory JSON 存储
系统 SHALL 将用户显式管理的 memory 存储在 `~/.echo/memories.json`。文件根节点 SHALL 是包含 `version: 1` 和 `memories` 数组的 JSON 对象；每个 memory SHALL 包含稳定的 `id`、非空字符串 `content`、布尔值 `enabled`、`createdAt` 和 `updatedAt`。读取缺失文件 SHALL 返回空 memory 列表；保存 SHALL 创建父目录并采用临时文件 rename 的原子替换。缺少 `enabled` 的既有条目 SHALL 视为启用。

#### Scenario: 首次新增 memory
- **WHEN** 用户在没有 `~/.echo/memories.json` 的环境中确认新增有效 memory
- **THEN** 系统 SHALL 创建父目录和符合版本化格式的 JSON 文件
- **THEN** 保存后的列表 SHALL 包含具有 id、时间戳和 `enabled: true` 的新条目

#### Scenario: 读取缺失的 memory 文件
- **WHEN** 系统读取 memory 且默认文件不存在
- **THEN** 系统 SHALL 返回空列表
- **THEN** 系统 SHALL NOT 将该缺失视为错误

#### Scenario: 无效文件不被覆盖
- **WHEN** memory 文件不是有效 JSON、根节点格式无效或包含无效 memory 条目
- **THEN** 系统 SHALL 返回可展示的读取诊断
- **THEN** `/memory` SHALL NOT 用空列表覆盖原文件

### Requirement: memory 在每次真实 provider 请求中持久携带
系统 SHALL 在每次真实 provider 请求构造时读取全部有效且已启用的用户 memory，并将其格式化为 transient 的 `User-managed memories` 内置 system prompt 区块。该区块 SHALL 说明 memory 是用户提供的持久背景，且不得覆盖内置系统约束或当前用户请求。memory SHALL NOT 被追加为 transcript record、持久化 session record 或 compaction summary 输入。

#### Scenario: 新会话携带已有 memory
- **WHEN** 用户启动新的会话并提交触发真实 provider 请求的消息
- **AND** 用户 memory 存储包含有效条目
- **THEN** provider request SHALL 包含全部有效且启用的 memory 的 transient context
- **THEN** app transcript SHALL NOT 因 memory 注入新增 record

#### Scenario: 管理后下一次请求使用最新 memory
- **WHEN** 用户通过 `/memory` 成功新增、编辑、启停或删除 user memory
- **AND** 随后构造真实 provider request
- **THEN** 该请求 SHALL 基于保存后的 memory 文件构造 context
- **THEN** 系统 SHALL NOT 继续使用进程启动时的旧 memory 快照

### Requirement: `/memory` 管理 command surface
系统 SHALL 提供 `/memory` 本地 slash command，并在同一管理流程中区分 user memory 与 agent memory。`/memory` SHALL 是 user memory 唯一的读取与 mutation 入口。该命令 SHALL NOT 触发 provider 请求或追加 transcript record。

管理面板 SHALL 由一个固定层级组成：类型选择 → user memory 列表或 agent catalog 列表 → user memory 详情或 agent catalog 详情 → agent item 详情。每一层 SHALL 以领域条目集合与领域动作集合表达，而非预先编排的可聚焦行列表；条目 SHALL 声明自身领域角色（记忆条目、catalog、Agent item、只读字段），动作 SHALL 声明启用状态与是否需要二次确认。当前选中项 SHALL 以领域标识表达，SHALL NOT 使用条目在集合中的位置表达。handler 与 renderer SHALL 共用同一份条目与动作投影。Enter 的语义 SHALL 由当前聚焦项的角色决定，管理动作 SHALL NOT 依赖字母快捷键。

Up 与 Down SHALL 只在当前层级的条目与动作之间移动焦点，Enter SHALL 打开选中条目或执行选中动作，Esc SHALL 返回上一层。从详情层返回父列表时，焦点 SHALL 落在进入详情前的同一实体。

user memory 详情层与 agent item 详情层 SHALL 展示完整内容、启停开关、编辑动作和删除动作。agent catalog 详情层 SHALL 展示 catalog 名称、描述、启停状态和 item 列表，并 SHALL 提供新增 item、编辑 catalog、删除 catalog 三个动作。

每个列表层 SHALL 常驻一个新增动作，使空列表也能通过激活该动作进入新建流程。删除 SHALL 只由删除动作触发，并 SHALL 进入包含“取消”和“删除”两个可聚焦选项的确认层，默认焦点 SHALL 落在“取消”。启停 SHALL 同时支持 Enter 与 Space，Space SHALL 作为开关和列表条目的快捷切换保留。disabled 对象 SHALL 保留在管理列表中。新增与编辑 SHALL 在 memory 呈现（inline 卡片或 fullscreen 整屏页面）内使用可见真实终端光标维护草稿；整屏页面的详情层 SHALL 允许通过 `PgUp`/`PgDn` 翻页阅读完整正文，翻页 SHALL NOT 移动当前焦点，进入另一条记忆或返回列表时阅读位置 SHALL 归零。

#### Scenario: 选择 memory 类型
- **WHEN** 用户提交 `/memory`
- **THEN** 系统 SHALL 提供 user memory 与 agent memory 的可识别入口项
- **THEN** 系统 SHALL NOT 将 `/memory` 提交给 agent

#### Scenario: 管理 user memory
- **WHEN** 用户进入 user memory 列表
- **THEN** 系统 SHALL 保留截断预览、导航、启停、新增、编辑和删除确认能力
- **THEN** 每个能力 SHALL 由可见条目或动作 + Enter 触达，SHALL NOT 要求字母快捷键
- **THEN** user memory mutation SHALL 通过 `/memory` 的本地管理流程执行，而不是通过 provider memory tools 执行

#### Scenario: 管理动作以独立动作呈现
- **WHEN** `/memory` 在任一层级提供管理动作
- **THEN** 新增、编辑、删除、返回等动作 SHALL 由该层级的动作集合声明
- **THEN** 动作被激活时 SHALL 执行对应动作
- **THEN** 底部按键提示 SHALL 只包含 Up、Down、Enter、Space、Esc 等导航与确认按键，SHALL NOT 包含 a、e、d 之类的动作字母键

#### Scenario: 空列表仍可进入新建
- **WHEN** user memory、catalog 或 item 列表没有任何条目
- **THEN** 该层级 SHALL 仍然提供新增动作，并 SHALL 允许用户把焦点移动到该动作
- **THEN** 用户激活该动作 SHALL 进入对应的新建编辑流程
- **THEN** 空列表 SHALL NOT 只通过字母快捷键提供新建入口

#### Scenario: 详情层展示完整内容与动作
- **WHEN** 用户在 user memory 列表或 agent item 列表中对某一条目按 Enter
- **THEN** 系统 SHALL 打开该条目的详情层
- **THEN** 详情层 SHALL 展示未截断的完整内容
- **THEN** 详情层 SHALL 提供启停开关、编辑动作和删除动作

#### Scenario: 整屏页面翻页阅读正文
- **WHEN** user memory 或 agent item 的正文行数超过整屏页面详情窗口
- **THEN** 页面 SHALL 显示 `正文` 标签与当前可见行区间
- **THEN** `PgUp`/`PgDn` SHALL 只改变阅读位置，不移动当前焦点
- **THEN** 进入另一条记忆或返回列表后再次进入时，阅读位置 SHALL 从首行开始

#### Scenario: 一级菜单统计全部 item
- **WHEN** `/memory` 显示 global、project agent memory item count
- **THEN** 一级菜单 SHALL 统计包含 disabled 在内的全部条目
- **THEN** 整屏页面 SHALL 以本地化单位呈现该计数，inline 卡片 SHALL 保持既有文案

