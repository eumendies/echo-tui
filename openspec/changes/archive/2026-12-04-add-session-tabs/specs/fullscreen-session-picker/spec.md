## MODIFIED Requirements

### Requirement: 会话切换事务
提交切换时系统 SHALL 先加载目标会话，只有在加载成功后才停止离开会话的后台任务；加载失败时 SHALL 保持原会话与会话任务不变，并通过既有本地提示通道报告失败。切换成功时系统 SHALL 一并清空排队消息与历史会话引用、刷新 context usage 并按新的会话重建整屏投影。切换 SHALL NOT 修改会话 journal、索引、settings sidecar 或 provider 请求内容。fullscreen 多标签下，提交切换前系统 SHALL 先查询已打开 session 的标签映射：若目标 session 已由其他标签持有，系统 SHALL 关闭浮层、激活该标签并停止处理，SHALL NOT 重复加载、复制会话或停止当前标签的任务；若目标 session 已由当前标签持有，系统 SHALL 只关闭浮层，SHALL NOT 改变会话、草稿或任务。

#### Scenario: 切换成功
- **WHEN** 用户确认切换到一个可加载的历史会话
- **THEN** 系统 SHALL 用该会话的 records、change history、模型与授权状态替换当前会话
- **THEN** 系统 SHALL 停止离开会话的后台任务
- **THEN** 整屏 SHALL 按新会话重建，状态行标题 SHALL 显示新会话标题

#### Scenario: 加载失败
- **WHEN** 目标会话无法加载
- **THEN** 系统 SHALL 保持原会话、原任务与原 status line
- **THEN** 系统 SHALL 通过既有本地提示通道报告失败原因

#### Scenario: 切换清空排队消息
- **WHEN** 切换发生且存在尚未派发的排队消息
- **THEN** 该排队消息 SHALL 被清空，SHALL NOT 被发送到切换后的会话
- **THEN** 系统 SHALL NOT 因切换自动开始新的助手回合

#### Scenario: 会话已由其他标签打开
- **WHEN** 标签 B 通过切换浮层选择一个已由标签 A 打开的 session
- **THEN** 系统 SHALL 关闭浮层并激活标签 A
- **THEN** 标签 B 的会话、草稿、任务与标签集合 SHALL 保持不变
- **THEN** 系统 SHALL NOT 为标签 B 加载第二份 session

#### Scenario: 当前标签重复选择
- **WHEN** 当前标签通过切换浮层选择它已经打开的 session
- **THEN** 系统 SHALL 只关闭浮层
- **THEN** 当前会话、草稿、后台任务与 status line SHALL 保持不变

### Requirement: 新建会话事务
提交「新建会话」动作行时，系统 SHALL 先关闭浮层，再以离开会话的身份复用 `/clear` 的会话切换事务：先读取离开会话的 session 身份，再清空驻留 records、压缩状态、排队消息与历史会话引用，把模型与推理强度回退到当前全局默认，清空内存工具授权，并按空白会话重建整屏投影；离开会话的后台任务 SHALL 在被解绑前按该身份定位并停止。新建会话 SHALL NOT 修改任何已持久化会话的 journal、索引或 settings sidecar，SHALL NOT 自动开始助手回合，也 SHALL NOT 要求二次确认。fullscreen 多标签下，该动作 SHALL 只作用于当前活动标签，SHALL NOT 新建标签，也 SHALL NOT 改变其他标签的会话、草稿、任务或视图。

#### Scenario: 新建成功
- **WHEN** 用户在浮层中提交「新建会话」动作行
- **THEN** 系统 SHALL 关闭浮层并清空当前标签的视图与排队消息
- **THEN** status line 的会话标题 SHALL 显示未命名对话，`ctx` 段 SHALL 因 usage 被清空而消失
- **THEN** 离开会话的后台任务 SHALL 被停止，且其终态通知 SHALL NOT 写入新会话

#### Scenario: 空会话重复新建
- **WHEN** 当前标签的会话尚未落盘且用户再次提交「新建会话」
- **THEN** 系统 SHALL 正常关闭浮层并保持空白会话状态
- **THEN** 系统 SHALL NOT 报错或给出拒绝提示

#### Scenario: 新会话继续写入
- **WHEN** 新建会话后用户发送第一条消息
- **THEN** 系统 SHALL 为该消息创建新的 session journal
- **THEN** 先前的会话 SHALL 仍可通过同一浮层恢复

#### Scenario: 不中断进行中的回合
- **WHEN** 助手回合正在生成
- **THEN** 会话标题段 SHALL NOT 打开浮层，因此提交「新建会话」的入口不可达
- **THEN** 系统 SHALL NOT 因新建动作中断或取消该回合

#### Scenario: 其他标签不受影响
- **WHEN** 标签 A 提交「新建会话」且标签 B 正在运行
- **THEN** 标签 B 的会话、草稿、后台任务与视图 SHALL 保持不变
- **THEN** 标签集合 SHALL 保持不变，系统 SHALL NOT 自动激活新标签
