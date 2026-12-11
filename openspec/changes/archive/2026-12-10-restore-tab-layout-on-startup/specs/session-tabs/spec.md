## MODIFIED Requirements

### Requirement: 标签集合与活动标签
fullscreen 会话 SHALL 维护有序标签集合与唯一活动标签。新建标签 SHALL 追加到集合末尾，创建空白会话，并继承新建时活动标签的工作目录；空白标签 SHALL NOT 立即创建 session journal。激活标签 SHALL 把该标签设为活动标签，并把它标记为已读。关闭活动标签后，新活动标签 SHALL 为原下标与剩余标签数减一中的较小者；关闭最后一个标签时系统 SHALL 创建一个新的空标签，SHALL NOT 退出应用。系统 SHALL 在启动时按上次退出时落盘的标签布局恢复标签集合、顺序、活动标签与每个标签的工作目录，恢复规则与失效降级见 `tab-layout-restore`；没有可用布局时 SHALL 只创建一个标签。

#### Scenario: 新建标签
- **WHEN** 用户在活动标签中触发新建
- **THEN** 新标签 SHALL 出现在标签集合末尾并成为活动标签
- **THEN** 新标签的 composer SHALL 为空，session 指针 SHALL 为空
- **THEN** 新标签的工作目录 SHALL 等于触发时活动标签的工作目录

#### Scenario: 关闭活动标签后的焦点
- **WHEN** 标签集合有 4 个标签，活动标签下标为 2，用户关闭该标签
- **THEN** 新活动标签下标 SHALL 为 2（原下标与剩余标签数减一中的较小者）
- **THEN** 被关闭标签的会话记录 SHALL 保留在磁盘上

#### Scenario: 关闭最后一个标签
- **WHEN** 标签集合只有一个标签且用户确认关闭
- **THEN** 系统 SHALL 创建一个新的空白标签并使其成为活动标签
- **THEN** 应用 SHALL NOT 退出

#### Scenario: 启动恢复标签集合
- **WHEN** 用户重新启动 echo-tui，且上次退出时存在可用的标签布局
- **THEN** 系统 SHALL 按原顺序与原活动标签恢复标签集合
- **THEN** 关闭过的标签 SHALL NOT 因恢复而重新出现

#### Scenario: 没有可用布局时单标签启动
- **WHEN** 用户首次启动，或上次布局缺失、损坏、版本不符
- **THEN** 系统 SHALL 只创建一个标签
- **THEN** 系统 SHALL NOT 报告错误

### Requirement: 标签标题与运行状态
标签标题 SHALL 优先使用当前会话标题；会话标题尚未生成或为空时 SHALL 显示派生标题或未命名占位。从布局恢复但尚未载入会话的标签 SHALL 使用布局中的标题快照，SHALL NOT 显示为空白标签或「新会话」占位；该标签完成载入后标题 SHALL 改用会话标题。会话标题在后台生成完成后 SHALL 更新标签栏，SHALL NOT 改变活动标签或滚动位置。标签运行状态 SHALL 从该标签自己的 turn/shell 状态派生，未读状态 SHALL 在用户激活该标签时清除，等待审批或提问 SHALL 作为独立于运行和未读的状态。等待确认、未读与运行中 SHALL 只由标签标题的前景色表达，SHALL NOT 占用槽位列或追加字形。

#### Scenario: 标题生成后更新
- **WHEN** 非活动标签的会话标题在后台生成完成
- **THEN** 该标签的可见标题 SHALL 更新
- **THEN** 系统 SHALL NOT 自动切换到该标签

#### Scenario: 待加载标签使用标题快照
- **WHEN** 一个从布局恢复的标签尚未载入会话
- **THEN** 标签栏 SHALL 显示布局中的标题快照
- **THEN** 该标签 SHALL NOT 被显示为新会话

#### Scenario: 载入后改用会话标题
- **WHEN** 待加载标签被激活并完成载入
- **THEN** 标签标题 SHALL 使用载入后的会话标题

#### Scenario: 激活清除未读
- **WHEN** 用户激活一个有未读结果的标签
- **THEN** 该标签的未读标记 SHALL 被清除
- **THEN** 其他标签的未读标记 SHALL 不受影响

#### Scenario: 状态只用前景色区分
- **WHEN** 一个标签既有未读结果又正在运行新的请求
- **THEN** 标签栏 SHALL 按固定优先级（活动 > 等待确认 > 运行中 > 未读 > 悬停 > 空闲）只展示最高的一档
- **THEN** 标签栏 SHALL NOT 为此追加字形或占用槽位列
- **THEN** 状态的判定事实 SHALL NOT 因展示优先级而被清除

### Requirement: 已打开会话的标签去重
系统 SHALL 保证同一已落盘 session 至多由一个标签持有。任何会把标签切换到某个 session 的入口，包括新建标签后恢复、`/resume` 和状态栏会话切换浮层，SHALL 先判定该 session 是否已由某个标签持有；若是，系统 SHALL 关闭入口浮层并激活该标签，SHALL NOT 重复加载 session，也 SHALL NOT 停止当前标签的任务，且 SHALL NOT 向用户报告失败。若目标 session 已由当前标签持有，入口 SHALL 关闭且不改变任何会话状态。由标签布局恢复但尚未载入的 session SHALL 同样计入持有判定：入口命中它时 SHALL 只激活持有它的标签并在那里完成载入，删除入口 SHALL 拒绝删除该 session。空白标签没有 session 身份，SHALL 允许同时存在多个。

#### Scenario: 新标签恢复已打开会话
- **WHEN** 用户在标签 B 中通过恢复入口选择已由标签 A 打开的 session
- **THEN** 系统 SHALL 激活标签 A
- **THEN** 标签 B SHALL 保持原样，SHALL NOT 加载第二份 session

#### Scenario: 恢复入口命中待加载会话
- **WHEN** 标签 A 从布局恢复出的 session 尚未载入，用户在标签 B 中通过恢复入口选择它
- **THEN** 系统 SHALL 激活标签 A 并在那里完成载入
- **THEN** 标签 B SHALL 保持原样，SHALL NOT 加载第二份 session

#### Scenario: 删除待加载会话被拒绝
- **WHEN** 某 session 仍由待加载标签持有，用户请求在 `/resume` 中删除它
- **THEN** 系统 SHALL 拒绝删除并说明该会话正在使用中

#### Scenario: 当前标签重复恢复
- **WHEN** 当前标签选择它已经打开的 session
- **THEN** 入口 SHALL 关闭
- **THEN** 当前会话、草稿与任务 SHALL 保持不变

#### Scenario: 空白标签可以并存
- **WHEN** 用户连续新建多个尚未发送消息的标签
- **THEN** 系统 SHALL 允许多个空白标签同时存在
- **THEN** 系统 SHALL NOT 因缺少 session id 而拒绝新建
