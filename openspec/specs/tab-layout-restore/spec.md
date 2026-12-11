# tab-layout-restore Specification

## Purpose
TBD - created by archiving change restore-tab-layout-on-startup. Update Purpose after archive.
## Requirements
### Requirement: 标签布局落盘

`fullscreen` 后端 SHALL 把当前标签布局原子写入本次启动目录对应项目分区的 `tabs.json`，写入时机为每次标签结构变化（新建、关闭、激活）之后，以及进程退出收尾时再写一次权威快照。布局 SHALL 包含 schema 版本、启动工作目录、活动标签下标与有序标签条目；每条条目 SHALL 包含该标签自己的工作目录、会话身份与标题快照，空白标签的会话身份 SHALL 为空。

布局 SHALL NOT 包含未读标记、未发送草稿、运行中的 assistant turn 或 shell、等待中的审批与提问、后台任务、context usage、interaction mode、滚动位置与选区。

写盘 SHALL 使用临时文件加原子替换，写失败 SHALL 只丢弃本次快照，SHALL NOT 阻断消息提交、标签切换或进程退出。

`inline` 后端与 `--once` headless 路径 SHALL NOT 读取或写入该文件。

#### Scenario: 标签结构变化后写盘

- **WHEN** 用户在 `fullscreen` 后端新建、关闭或切换标签
- **THEN** 系统 SHALL 在本次变化后写入一份包含全部标签、顺序与活动标签的布局
- **THEN** 该文件 SHALL 位于本次启动目录对应的项目分区

#### Scenario: 退出写权威快照

- **WHEN** 用户通过任意退出路径结束应用
- **THEN** 系统 SHALL 在终端交还前写入一次当前布局
- **THEN** 该快照 SHALL 反映运行期才确定的事实，包括 `/cd` 之后的标签工作目录、首次提交后产生的会话身份与已生成的会话标题

#### Scenario: 写盘失败不影响会话

- **WHEN** 布局文件所在目录不可写或替换失败
- **THEN** 系统 SHALL 静默丢弃本次快照
- **THEN** 消息提交、标签切换、关闭标签与进程退出 SHALL 保持正常

#### Scenario: inline 与 headless 不落盘

- **WHEN** 用户以 `inline` 模式运行 TUI 或运行 `echo-tui --once`
- **THEN** 系统 SHALL NOT 读取布局文件
- **THEN** 系统 SHALL NOT 因本次运行创建或改写布局文件

### Requirement: 启动恢复计划

`fullscreen` 后端启动时 SHALL 读取本次启动目录对应项目分区的布局并折算成恢复计划：有序标签条目、活动标签与每个标签的工作目录。恢复 SHALL NOT 改变标签顺序与活动标签。

下列情形 SHALL 使整份布局作废并退回「单标签全新启动」：文件不存在、JSON 解析失败、schema 版本不符、顶层字段类型非法、启动工作目录与当前目录不符、以及折算后没有任何可恢复条目。

下列情形 SHALL 只丢弃该条目，不影响其他条目：会话身份在磁盘上不存在、条目字段非法或为空、会话身份与前面条目重复、条目数超出上限。重复会话身份 SHALL 保留先出现的那一条。

活动标签下标越界时 SHALL 夹取到有效范围。条目数超出上限时 SHALL 只保留前面的条目。

整份布局作废或全部条目被丢弃时，系统 SHALL 表现为与全新启动一致，SHALL NOT 向用户报告错误。用户 SHALL NOT 在标签栏看到载入不了的空壳标签。

#### Scenario: 复原顺序与活动标签

- **WHEN** 上次退出时有 3 个标签，活动标签为第 2 个，用户在同一目录重新启动
- **THEN** 系统 SHALL 按原顺序创建 3 个标签
- **THEN** 第 2 个标签 SHALL 成为活动标签

#### Scenario: 逐条复原工作目录

- **WHEN** 上次退出时某个标签通过 `/cd` 位于另一个目录
- **THEN** 该标签恢复后的工作目录 SHALL 等于它退出时的工作目录
- **THEN** 该标签的会话 SHALL 从该工作目录对应的分区加载

#### Scenario: 布局损坏退回单标签

- **WHEN** 布局文件内容不是合法 JSON，或 schema 版本与当前实现不符
- **THEN** 系统 SHALL 创建一个标签并正常启动
- **THEN** 系统 SHALL NOT 显示错误提示，SHALL NOT 删除布局文件

#### Scenario: 会话已被删除

- **WHEN** 布局引用的某个会话 journal 已不存在
- **THEN** 系统 SHALL 丢弃该条目
- **THEN** 其余条目 SHALL 照常恢复，SHALL NOT 出现无法载入的标签

#### Scenario: 重复会话身份

- **WHEN** 布局中两个条目引用同一个会话身份
- **THEN** 系统 SHALL 只保留先出现的条目
- **THEN** 系统 SHALL NOT 让两个标签持有同一会话

#### Scenario: 活动标签下标越界

- **WHEN** 布局的活动标签下标超出恢复后的标签数
- **THEN** 系统 SHALL 把活动标签夹取到有效范围
- **THEN** 系统 SHALL NOT 因该越界放弃整份布局

### Requirement: 标签懒加载与标题快照

启动恢复 SHALL 只立即载入活动标签的会话；其余标签 SHALL 在首次被激活时才载入。

未载入的标签 SHALL 用布局中的标题快照展示标签标题，SHALL NOT 显示为「新会话」等空白占位，也 SHALL NOT 被当作空白标签。

标签被激活并完成载入后，标签标题 SHALL 以载入后的会话标题为准。载入失败时该标签 SHALL 降级为空白标签并给出一条一次性提示，SHALL NOT 保留半加载状态，也 SHALL NOT 阻止其他标签工作。

#### Scenario: 只载入活动标签

- **WHEN** 布局包含 3 个已落盘会话，用户重新启动
- **THEN** 系统 SHALL 只重放活动标签的 journal
- **THEN** 标签栏 SHALL 同时显示 3 个标签及其标题

#### Scenario: 首次激活时载入

- **WHEN** 用户激活一个尚未载入的恢复标签
- **THEN** 系统 SHALL 载入该会话并按当前终端宽度重建这一帧
- **THEN** 该标签 SHALL 展示已恢复的历史，SHALL NOT 显示为空白会话

#### Scenario: 标题快照让位给真实标题

- **WHEN** 一个未载入标签带有标题快照，用户激活它并完成载入
- **THEN** 标签标题 SHALL 使用载入后的会话标题
- **THEN** 用户 SHALL NOT 需要额外操作来刷新标签栏

#### Scenario: 载入失败降级

- **WHEN** 一个待加载标签在激活时无法载入其会话
- **THEN** 该标签 SHALL 降级为空白标签并给出一次性提示
- **THEN** 其他标签的会话、草稿与任务 SHALL 不受影响

### Requirement: 待加载标签的会话归属

待加载标签 SHALL 被视为「已持有该会话」。任何会把某个标签切换到该会话的入口（`/resume`、状态栏会话切换浮层）命中它时 SHALL 关闭入口浮层并激活持有它的标签，SHALL NOT 在入口所在标签加载第二份会话，也 SHALL NOT 报告失败。删除入口 SHALL 拒绝删除仍由待加载标签持有的会话。

#### Scenario: 恢复入口命中待加载会话

- **WHEN** 标签 B 存在待加载会话 X，用户在当前标签用 `/resume` 选择 X
- **THEN** 系统 SHALL 激活标签 B，并在那里完成 X 的载入
- **THEN** 当前标签 SHALL 保持原样，SHALL NOT 加载 X

#### Scenario: 删除待加载会话被拒绝

- **WHEN** 某会话仍由待加载标签持有，用户在 `/resume` 中请求删除它
- **THEN** 系统 SHALL 拒绝删除并说明该会话正在使用中
- **THEN** 该会话的 journal SHALL 保持不变

### Requirement: 恢复首帧形态

活动标签成功载入历史时，启动首帧 SHALL 一次性重建 banner、历史与 footer，SHALL NOT 先只画 banner 再等待后续事件补齐历史。

活动标签没有历史（全新启动、空标签或载入失败降级）时，启动首帧 SHALL 沿用只绘制 banner 与 footer 的形态。

非活动标签 SHALL NOT 在恢复过程中写终端、发布指针帧或参与首帧绘制。

#### Scenario: 有历史的活动标签首帧

- **WHEN** 活动标签从布局恢复出非空历史
- **THEN** 首帧 SHALL 同时包含 banner、恢复的历史与 footer
- **THEN** 用户 SHALL NOT 看到只含 banner 的中间帧

#### Scenario: 全部待加载时首帧

- **WHEN** 活动标签是空白标签而其他标签有待加载会话
- **THEN** 首帧 SHALL 为 banner 与 footer
- **THEN** 系统 SHALL NOT 因其他标签而重放任何 journal

### Requirement: 恢复标签的会话事务

恢复标签的会话载入 SHALL 复用既有会话恢复事务，包括 transcript 记录、change history、会话级模型设置与授权 sidecar，并 SHALL 清空 context usage。恢复 SHALL NOT 经由 `/resume` 的 transcript 端口执行，SHALL NOT 在启动装配期绘制终端。

#### Scenario: 恢复后状态一致

- **WHEN** 一个标签从布局恢复出会话
- **THEN** 该标签的 change history、会话模型设置与工具授权 SHALL 与该会话的 sidecar 一致
- **THEN** context usage SHALL 为空，等待下一次请求重新计量

#### Scenario: 装配期不绘制

- **WHEN** 系统正在按恢复计划创建标签
- **THEN** 系统 SHALL NOT 写 stdout 或发布指针帧
- **THEN** 首次终端写入 SHALL 发生在首帧绘制

