# prompts-command Specification

## Purpose
定义 `/prompts` 这一本地管理命令的交互语义：列表 / 表单 / 删除确认三层结构、焦点与行内编辑、名称与正文的校验顺序及错误反馈位置、保存与删除的结果与提示、以及面板键位提示的来源边界。
## Requirements
### Requirement: `/prompts` 本地管理命令
系统 SHALL 提供 `/prompts` slash command 用于查看、新建、编辑与删除预设提示词。该命令 SHALL NOT 触发 provider 请求，SHALL NOT 追加 transcript record，SHALL NOT 修改 composer 历史。`/prompts` SHALL 只匹配命令名本身（允许尾随空白），带参数时 SHALL NOT 命中。

管理流程 SHALL 由三个层级组成：列表、表单、删除确认。Up 与 Down SHALL 只在当前层级可选行之间移动焦点；Enter SHALL 打开选中条目、应用字段编辑或激活动作；Esc SHALL 取消字段编辑、返回上一层或关闭面板。该命令 SHALL NOT 引入字母快捷键。

#### Scenario: 打开管理面板
- **WHEN** 用户提交 `/prompts`
- **THEN** 系统 SHALL 打开预设列表面板
- **THEN** 系统 SHALL NOT 向 provider 发送请求或写入 transcript record

#### Scenario: 逐层返回
- **WHEN** 用户在表单层按 Esc
- **THEN** 系统 SHALL 返回列表并丢弃未保存草稿
- **WHEN** 用户在列表层按 Esc
- **THEN** 系统 SHALL 关闭面板

#### Scenario: 带参数不命中
- **WHEN** 用户提交 `/prompts foo`
- **THEN** 该输入 SHALL NOT 打开管理面板

### Requirement: 列表层
列表层 SHALL 按文件顺序显示每条预设的 `/<name>` 与描述，并在末尾常驻一个新增入口，使空列表也能进入新建流程。选中项 SHALL 以领域名称而不是位置表达，保存或删除后焦点 SHALL 落在受影响条目或它的邻居上。列表超出可见窗口时 SHALL 只在窗口内滚动并给出被隐藏的方向与数量。空列表 SHALL 显示空态说明与新增入口。

#### Scenario: 列表行与新增入口
- **WHEN** 面板显示两条预设
- **THEN** 列表 SHALL 依次显示两条 `/<name>` 行
- **THEN** 末尾 SHALL 显示新增入口

#### Scenario: 空列表
- **WHEN** 尚未保存任何预设
- **THEN** 列表 SHALL 显示「还没有预设」之类的空态说明
- **THEN** 新增入口 SHALL 可聚焦且按 Enter 可进入新建

#### Scenario: 焦点窗口
- **WHEN** 预设数量超过可见行数且用户持续向下移动
- **THEN** 列表 SHALL 保持选中项可见
- **THEN** 被隐藏的一侧 SHALL 给出方向与剩余数量

### Requirement: 表单层与行内编辑
表单层 SHALL 提供三个字段：调用命令（必填）、描述（选填）、正文（必填，多行）。字段与动作 SHALL 组成单一可聚焦列表：编辑既有条目时末尾给出「保存更改」与「删除预设」，新建时只给出「保存预设」。激活字段 SHALL 进入行内编辑，此时 composer 编辑键与 Ctrl+J 换行 SHALL 作用于该字段；Enter SHALL 应用字段并退出编辑，Esc SHALL 丢弃该字段的本次编辑且不清空其它字段。正文多行编辑 SHALL 显示真实终端光标。名称字段 SHALL 以 `name` 语义保存：用户输入 `release-notes` 与 `/release-notes` 都 SHALL 归一为同一名称。

#### Scenario: 新建流程
- **WHEN** 用户在列表层激活新增入口并依次填写名称、描述、正文
- **THEN** 三个字段 SHALL 都能保存并显示在表单中
- **THEN** 正文编辑时 SHALL 显示真实光标

#### Scenario: 正文换行
- **WHEN** 正文处于行内编辑且用户按 Ctrl+J
- **THEN** 正文 SHALL 插入一个换行
- **THEN** 单行字段按 Ctrl+J SHALL NOT 插入换行

#### Scenario: 取消字段编辑
- **WHEN** 用户在字段编辑中按 Esc 后再保存
- **THEN** 该字段 SHALL 保留编辑前的值
- **THEN** 其它已填写字段 SHALL 保持不变

### Requirement: 校验错误反馈
保存时校验失败 SHALL 在面板内显示一次中文说明，焦点 SHALL 落在出错字段，SHALL NOT 清空已填写的草稿，SHALL NOT 写入文件。字段级错误 SHALL 只出现在该字段旁，SHALL NOT 在面板底部重复。校验顺序 SHALL 先给出名称格式错误，再检查与保留名称的冲突，最后给出描述与正文错误。

#### Scenario: 名称必填
- **WHEN** 名称留空且用户激活保存
- **THEN** 面板 SHALL 提示需要填写调用命令
- **THEN** 焦点 SHALL 落在名称字段

#### Scenario: 名称冲突
- **WHEN** 用户把名称改成与另一条已有预设相同的值并保存
- **THEN** 面板 SHALL 提示该命令名已被占用
- **THEN** 文件 SHALL 保持不变

#### Scenario: 保存失败回显
- **WHEN** 存储层写盘失败
- **THEN** 面板 SHALL 显示存储层返回的中文原因
- **THEN** 用户已填写的草稿 SHALL 保留在表单中

### Requirement: 保存与删除的结果反馈
保存成功 SHALL 返回列表层并把焦点定位到该条目，同时给出「输入 `/<name>` 调用」之类的提示。改名保存 SHALL 额外说明旧名称不再可用。删除 SHALL 进入二次确认层，默认焦点 SHALL 落在「取消」，确认后 SHALL 从文件移除该条目、返回列表并说明被删除的名称。删除最后一条后列表 SHALL 回到空态。

#### Scenario: 保存后焦点
- **WHEN** 用户保存一条新预设
- **THEN** 面板 SHALL 返回列表层
- **THEN** 焦点 SHALL 落在该预设行上

#### Scenario: 改名提示
- **WHEN** 用户把 `release-notes` 改名为 `changelog` 并保存
- **THEN** 面板 SHALL 说明 `changelog` 已保存且 `release-notes` 不再可用

#### Scenario: 删除确认
- **WHEN** 用户在表单层激活删除
- **THEN** 面板 SHALL 显示该预设删除后无法通过原命令调用的说明
- **THEN** 默认焦点 SHALL 落在「取消」

#### Scenario: 默认焦点上按 Enter 等价于取消
- **WHEN** 删除确认层焦点停在「取消」且用户按 Enter
- **THEN** 面板 SHALL 返回表单层并保留草稿
- **THEN** 该预设 SHALL NOT 被删除

#### Scenario: 确认删除
- **WHEN** 用户在删除确认层把焦点移到「确认删除」并按 Enter
- **THEN** 该条目 SHALL 从文件移除
- **THEN** 面板 SHALL 返回列表层并说明被删除的名称

#### Scenario: 删除唯一一条
- **WHEN** 用户删除列表中唯一一条预设
- **THEN** 列表 SHALL 只剩空态说明与新增入口

### Requirement: 面板键位提示
面板 SHALL 在固定位置显示当前层级的键位提示，内容来自渲染层的统一提示来源，并按可用宽度逐级收起次要动作。提示 SHALL 至少覆盖选择、激活与退出三类键。surface 数据与 handler SHALL NOT 携带提示文案。

#### Scenario: 分层提示
- **WHEN** 面板处于列表层
- **THEN** 提示 SHALL 包含选择、打开与关闭键
- **WHEN** 面板处于字段编辑中
- **THEN** 提示 SHALL 包含应用、取消编辑，且正文字段 SHALL 包含换行键

#### Scenario: 窄终端降级
- **WHEN** 终端宽度不足以放下完整提示
- **THEN** 提示 SHALL 依次收起说明与次要动作
- **THEN** 退出键 SHALL 始终保留

