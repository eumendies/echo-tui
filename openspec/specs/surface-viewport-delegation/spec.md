# surface-viewport-delegation Specification

## Purpose
TBD - created by archiving change refactor-command-surface-model. Update Purpose after archive.
## Requirements
### Requirement: 内容滚动偏移由视图层持有
可滚动的 command surface 内容偏移 SHALL 由视图层按 surface 身份与 pane 持有。command handler 的 session data 与 surface SHALL NOT 存储偏移量。视图层 SHALL 以 `(commandName, paneId)` 为键隔离不同 session 与不同 pane 的偏移。

#### Scenario: 偏移不在 command 状态中
- **WHEN** 任一 command handler 构造 surface 或更新 session data
- **THEN** 该数据结构 SHALL NOT 包含滚动偏移字段
- **THEN** 偏移 SHALL 由视图层持有并按需传入 renderer

#### Scenario: 不同 pane 的偏移互相隔离
- **WHEN** `/resume`、`/copy`、`/diff` 或 `@` 文件选择器同时存在列表 pane 与内容 pane
- **THEN** 内容 pane 的偏移 SHALL 独立于列表选中标识
- **THEN** 移动列表选中项 SHALL NOT 改变内容 pane 的偏移，除该 surface 明确声明重置的情形

### Requirement: 滚动上界钳制单点执行
滚动偏移的上界计算与钳制 SHALL 只在视图层执行一次。renderer 使用偏移时 SHALL 可以假定其已落在有效范围内。系统 SHALL NOT 在 handler 与 renderer 中分别计算同一上界。

#### Scenario: 有效滚动
- **WHEN** 用户在内容 pane 上按下与滚动绑定的按键或在可滚动区域使用滚轮
- **THEN** 视图层 SHALL 依据当前终端宽度与内容 pane 可用高度计算上界
- **THEN** 视图层 SHALL 把新偏移钳制到该上界
- **THEN** 偏移实际发生变化时系统 SHALL 重绘，未变化时 SHALL NOT 产生多余重绘

#### Scenario: 到达边界
- **WHEN** 用户继续朝已到边界的方向滚动
- **THEN** 偏移 SHALL 保持在边界值
- **THEN** 系统 SHALL NOT 改变焦点、选中项、预览请求或 session 数据
- **THEN** 系统 SHALL NOT 产生多余重绘

### Requirement: 选中项变化重置所属内容偏移
内容 pane 展示的是当前选中实体的内容时，选中项变化 SHALL 把该 pane 偏移重置为起始位置。该重置 SHALL 由视图层按声明执行，command handler SHALL NOT 逐处手写重置。

#### Scenario: 切换选中项后内容从头展示
- **WHEN** 用户在 `/resume`、`/copy`、`/diff` 或 `@` 文件选择器中把焦点移到另一个实体
- **THEN** 内容 pane 偏移 SHALL 重置到起始位置
- **THEN** 用户 SHALL NOT 看到新实体从中段开始的内容

#### Scenario: 新增声明式重置场景不遗漏
- **WHEN** 一个新的 surface 需要在层级切换、删除或重新加载后重置内容偏移
- **THEN** 该重置 SHALL 通过同一视图层机制声明
- **THEN** handler SHALL NOT 直接写入偏移

### Requirement: 视口尺寸变化后偏移重新钳制
终端宽度或可用高度变化时，内容偏移的语义单位（折行后的视觉行）SHALL 由视图层重新解释，并 SHALL 重新钳制到新上界。

#### Scenario: 宽度变化后偏移被重新钳制
- **WHEN** 终端列数变化导致内容 pane 的折行结果改变
- **THEN** 视图层 SHALL 按新宽度重新计算上界
- **THEN** 偏移 SHALL 被钳制到新上界，且 SHALL NOT 指向内容之外

#### Scenario: 高度变化后仍可见
- **WHEN** 可用高度变大或变小
- **THEN** 偏移 SHALL 在新窗口高度下仍然有效
- **THEN** 系统 SHALL NOT 因高度变化把内容永久停留在仅旧高度下有效的位置

### Requirement: command 层通过受控端口表达滚动意图
command handler SHALL 通过 `CommandHost` 的受控视图端口表达「向某 pane 滚动一个步长」「重置偏移」「切换焦点 pane」这类意图。handler SHALL NOT 读取终端行列数、可用高度预算或滚动上界数值。

#### Scenario: handler 表达滚动意图
- **WHEN** command handler 收到与内容 pane 滚动绑定的输入
- **THEN** handler SHALL 调用受控视图端口并传入 pane 与方向
- **THEN** handler SHALL NOT 自行计算滚动上界或读取终端尺寸
- **THEN** 端口 SHALL 返回是否发生有效变化，供 handler 决定是否需要重绘

#### Scenario: handler 不读取布局数值
- **WHEN** 开发者检查任意 command handler 的实现
- **THEN** 该模块 SHALL NOT 读取终端行列数或 surface 可用高度预算
- **THEN** 需要决定「内容是否需要滚动」的场景 SHALL 由视图端口回答

### Requirement: 分页窗口与内容滚动语义分离
以分页方式展示数据集合的 surface（例如 `/usage` 的日期窗口与当日模型窗口）SHALL 保持既有的分页语义：窗口长度与选中项联动，选中项越界时窗口平移。这类窗口 SHALL NOT 被实现为内容滚动偏移。

#### Scenario: 分页窗口保持选中联动
- **WHEN** 用户在分页列表上移动选中项直到越过可见窗口边界
- **THEN** 窗口 SHALL 平移以保持选中项可见
- **THEN** 窗口长度 SHALL 依据可视区域计算，而不是复用内容滚动偏移

#### Scenario: 分页窗口只更换视口来源
- **WHEN** 本次改造调整分页窗口的可用高度来源
- **THEN** 窗口平移、选中项与边界的可见行为 SHALL 保持不变
- **THEN** 分页状态 SHALL 继续由该 command session 的领域状态持有

### Requirement: 单行横向查看改为折行展示
`/hooks` entry detail 的 command 值 SHALL 以按可用宽度折行的多行形式展示，SHALL NOT 提供横向滚动查看。该改造 SHALL 保持编辑态光标移动与文本修改语义不变。

#### Scenario: 长 command 折行展示
- **WHEN** `/hooks` entry detail 展示的 command 超过可用内容宽度
- **THEN** renderer SHALL 按可用宽度折行展示完整 command
- **THEN** 系统 SHALL NOT 提供横向滚动位置
- **THEN** 用户 SHALL 能看到完整 command 内容

#### Scenario: 窄终端逐屏阅读完整 command
- **WHEN** 可用高度不足以一次显示折行后的完整 command
- **THEN** 焦点位于命令行时 Left、Right SHALL 以行为单位调整正文阅读偏移
- **THEN** 折行后的所有行 SHALL 可经该偏移逐屏到达，末尾 SHALL NOT 出现空白或提前停住
- **THEN** 调整阅读偏移 SHALL NOT 改变焦点行
- **THEN** 进入命令编辑态后 Left、Right SHALL 恢复为移动编辑光标
- **THEN** 切换到其他条目 SHALL 将阅读偏移归零

#### Scenario: 编辑长 command 保持既有编辑语义
- **WHEN** 用户编辑超过可用宽度的 command
- **THEN** Left、Right、Home、End SHALL 移动编辑光标
- **THEN** 输入、Backspace 与 Delete SHALL 在当前光标位置修改文本
- **THEN** 系统 SHALL NOT 把方向键解释为横向查看

### Requirement: 呈现布局偏好由视图层持有
command surface 的呈现布局偏好（例如 `/diff` 的 unified / split）SHALL 由视图层持有，与滚动偏移同属会话级视图态。command handler 的 session data 与 surface SHALL NOT 存储该偏好。command handler SHALL 通过受控端口表达切换意图，端口 SHALL 依据当前呈现方式的可用空间决定是否生效，并返回是否发生变化。新 command session SHALL 回到默认偏好；终端宽度不足以容纳偏好布局时渲染 SHALL 回退到可用布局，且 SHALL NOT 丢弃偏好。

#### Scenario: 切换意图不落在 surface
- **WHEN** 用户触发视图布局切换
- **THEN** 系统 SHALL 更新视图层持有的偏好
- **THEN** session data 与 surface SHALL 保持不变
- **THEN** handler SHALL NOT 读取终端行列数或自行判断可用空间

#### Scenario: 可用性门控
- **WHEN** 当前呈现方式没有足够空间容纳偏好布局
- **THEN** 端口 SHALL 拒绝切换并返回未变化
- **THEN** 系统 SHALL NOT 产生多余重绘

#### Scenario: 宽度回退与会话重置
- **WHEN** 终端变窄使偏好布局无法容纳
- **THEN** 渲染 SHALL 使用可用布局，偏好 SHALL 保留
- **WHEN** 新 command session 打开
- **THEN** 视图偏好 SHALL 回到默认值
