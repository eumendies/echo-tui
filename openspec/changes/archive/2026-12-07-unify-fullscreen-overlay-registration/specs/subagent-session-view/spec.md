## ADDED Requirements

### Requirement: 子 Agent 窗口直接提供共同控制器视图
子 Agent 会话窗口 SHALL 由两种模式共享的会话级控制器管理，并 SHALL 直接满足 `UiInputController`：控制器本身提供稳定身份、活跃判定、按键处理及真实的结构化窗口快照。窗口打开时，快照 SHALL 表达当前选中 run、运行列表、任务、活动或终态事实、当前 run 的稳定记录，以及存在时的实时 draft；窗口关闭时 SHALL NOT 投影窗口快照。系统 SHALL NOT 为满足共同协议伪造空视图、modal 或没有实际行为的鼠标能力。

#### Scenario: 窗口快照来自现有状态
- **WHEN** 用户在任一渲染模式打开有子 Agent 记录的窗口
- **THEN** 同一个窗口控制器 SHALL 提供选中 run 和该窗口的结构化视图，并直接参与键盘仲裁
- **THEN** 快照 SHALL 表达真实运行状态，SHALL NOT 作为 footer `CommandSurface` 或 fullscreen popover 使用

#### Scenario: 结束的 run 不伪造活动草稿
- **WHEN** 当前选中的 run 已结束且没有活动 draft
- **THEN** 窗口快照 SHALL 表达该 run 的真实终态及稳定记录
- **THEN** 系统 SHALL NOT 为统一数据形态伪造活动状态或 draft

### Requirement: 窗口语义视图与呈现职责分离
窗口控制器 SHALL 负责 run 选择、窗口交互、活动事实和记录缓存，SHALL NOT 依赖具体 renderer 或根据终端宽度、主题生成带样式的窗口索引、状态栏或 ANSI。会话投影 SHALL 将窗口语义视图与基础会话状态及当前输入 surface 组合；渲染侧 SHALL 按后端规则负责索引布局、状态文案、单行折叠、宽度裁剪、主题和最终文本。renderer SHALL 只接收视图数据，SHALL NOT 持有窗口控制器或业务回调；控制器 MAY 通过注入的窄回调请求重绘。

同一次窗口状态投影及其正文恢复 SHALL 采用同一份窗口快照：索引和状态栏读取该快照，当前 run 的稳定记录由快照映射到既有 renderer 正文 `records` 输入，活动 draft 由快照映射到既有 `pending` 路径。系统 SHALL NOT 独立重读控制器以生成第二份正文或 draft，SHALL NOT 通过两个绘制路径重复展示同一 draft。

#### Scenario: 两种模式使用同一窗口事实
- **WHEN** inline 和 fullscreen 分别展示相同的子 Agent 运行事实
- **THEN** 两种模式 SHALL 使用同一共享控制器语义，按各自渲染路径保留窗口正文、索引、状态栏与实时 draft 的既有呈现
- **THEN** 改变窗口尺寸或主题 SHALL 由渲染路径更新布局与样式，SHALL NOT 要求控制器输出预渲染的索引行

#### Scenario: 窗口与高优先级面板同时活跃
- **WHEN** 子 Agent 窗口打开且工具审批或用户问题成为输入赢家
- **THEN** 会话投影 SHALL 保留子 Agent 窗口为正文 owner，并显示和路由该高优先级面板
- **THEN** 窗口索引和状态栏 SHALL 按既有规则让位，面板结束后 SHALL 恢复仍打开的窗口与输入语义

#### Scenario: 运行摘要作为文本安全呈现
- **WHEN** 任务、运行名称或 transcript 数据包含换行或终端控制字符
- **THEN** 渲染侧 SHALL 保持单行摘要并遵循既有终端文本净化规则
- **THEN** 语义快照 SHALL NOT 因呈现需要改写或丢失原有历史记录

#### Scenario: 快照保持完整运行内容与工作区归属
- **WHEN** 窗口显示带工作区元数据的 Worker 记录，或在 resume、fork 后回看历史 run
- **THEN** 正文 SHALL 仍显示完整 loop 内容、工作区及成果归属事实，并按既有规则区分缺失或未确认的状态
- **THEN** 窗口快照和渲染投影 SHALL NOT 截去历史事实、重新启动任务或改变其归属

### Requirement: 窗口重构保持历史缓存与生命周期
窗口 SHALL 继续在打开时读取完整主 transcript 一次，打开期间仅从主 transcript 追加批次增量维护全部 run 的缓存，关闭时释放缓存；BTW 记录 SHALL NOT 混入该缓存。窗口快照、footer、activity tick、resize 和普通重绘 SHALL NOT 重读完整历史或每帧复制整份历史；系统 MAY 以只读方式复用现有缓存，SHALL NOT 另存第二份可变业务状态。同一帧的选中 run、索引和正文 SHALL 基于一致的窗口状态。窗口的键盘优先级、只读输入、`Ctrl+O`、Esc、↑/↓、退出、`/btw` 互斥及两种模式的重绘和恢复行为 SHALL 保持不变。

#### Scenario: 视图与 resize 不重复读取历史
- **WHEN** 窗口已打开，随后发生多次快照读取、计时刷新、footer 重绘或 resize
- **THEN** 系统 SHALL 复用打开时建立的缓存并按既有窗口投影绘制
- **THEN** 系统 SHALL NOT 因这些操作再次读取完整主历史或逐帧复制整份历史

#### Scenario: 主会话新记录增量进入窗口
- **WHEN** 窗口打开时主 transcript 追加子 Agent 记录
- **THEN** 窗口 SHALL 增量更新相应 run 的缓存及视图，当前 run 的正文变化 SHALL 触发原有重绘路径
- **THEN** 非主 transcript 的 BTW 批次 SHALL NOT 被纳入窗口记录

#### Scenario: 窗口与 BTW 互斥
- **WHEN** 窗口打开后用户进入 `/btw`
- **THEN** 窗口 SHALL 按既有路径关闭并释放缓存，BTW SHALL 成为当前会话投影
- **THEN** 系统 SHALL NOT 仅依靠正文 owner 的优先级掩盖两个同时活跃的窗口状态

#### Scenario: Esc 只关闭窗口
- **WHEN** 窗口获得输入且用户按 Esc
- **THEN** 窗口 SHALL 关闭并恢复主会话投影，父 turn 和子 Agent SHALL 继续运行
- **THEN** 窗口关闭后其记录缓存 SHALL 被释放，下次打开 SHALL 按现有路径读取最新历史
