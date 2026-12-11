## MODIFIED Requirements

### Requirement: 标签栏鼠标交互
fullscreen 后端 SHALL 为可见标签、活动标签关闭按钮、新建入口与溢出列表入口发布屏幕绝对坐标的可点区域，并声明 hover 高亮语义。标签栏是 fullscreen 的核心交互，SHALL NOT 受 `ui.mouseInteractionEnabled` 关闭影响；即使活动标签正在等待工具审批或用户提问，点击其他标签 SHALL 仍然有效。点击标签 SHALL 激活该标签；点击活动标签关闭按钮 SHALL 请求关闭该标签；点击新建入口 SHALL 新建标签；点击溢出列表入口 SHALL 打开列表；点击标签栏空白区域 SHALL NOT 改变活动标签、草稿或任何焦点。hover SHALL 只改变视觉并请求一次重绘，SHALL NOT 改变活动标签、草稿或滚动位置。标签栏的可见标签、关闭按钮、新建入口和溢出入口 SHALL 均可通过鼠标操作；标签的新建、切换与关闭 SHALL 另由「标签键盘快捷键与动作语义」提供等价键盘入口，关闭确认内部的取消与关闭 SHALL 按「标签关闭确认」具备键盘操作。

#### Scenario: 点击非活动标签
- **WHEN** 用户点击一个非活动标签的可见区域
- **THEN** 该标签 SHALL 成为活动标签
- **THEN** 原活动标签的草稿与滚动位置 SHALL 完整保留

#### Scenario: 点击关闭按钮
- **WHEN** 用户点击活动标签的关闭按钮
- **THEN** 系统 SHALL 按关闭确认规则处理，SHALL NOT 立即丢弃草稿或中断请求

#### Scenario: hover 只改视觉
- **WHEN** 指针移入或移出标签栏槽位
- **THEN** 系统 SHALL 只更新悬停标签的背景并重绘一次
- **THEN** 系统 SHALL NOT 改变活动标签

#### Scenario: 审批期间仍可切换
- **WHEN** 活动标签显示工具审批或用户提问，用户用鼠标点击另一个标签
- **THEN** 该标签 SHALL 成为活动标签
- **THEN** 原审批或提问 SHALL 保持挂起

#### Scenario: 关闭鼠标交互仍可切换
- **WHEN** `ui.mouseInteractionEnabled` 为 false 且用户用鼠标点击标签
- **THEN** 标签栏区域 SHALL 照常发布并可命中
- **THEN** 活动标签 SHALL 切换；会话窗口滚轮与拖选 SHALL 继续可用

### Requirement: 标签键盘快捷键与动作语义
`fullscreen` 后端 SHALL 提供以下标签键盘快捷键：`Ctrl+T` 新建标签；`Ctrl+W` 关闭当前标签；`Ctrl+P` 激活上一个标签；`Ctrl+N` 激活下一个标签；`Alt+1`…`Alt+9` 激活第 N 个标签。新建 SHALL 等同于点击新建入口：新标签追加到集合末尾、继承触发时活动标签的工作目录并立即成为活动标签。`Ctrl+P` 与 `Ctrl+N` SHALL 在标签集合内首尾环绕；集合只有一个标签时 SHALL 保持当前活动标签与帧内容不变，SHALL NOT 触发重绘。`Alt+数字` SHALL 在目标序号超出标签集合时无操作，SHALL NOT 回退为其它动作。

`Ctrl+W` SHALL 等同于点击活动标签的关闭按钮：SHALL 走同一条风险判定，标签空闲时 SHALL 直接关闭，存在风险时 SHALL 投影关闭确认卡片并 SHALL NOT 立即关闭；确认卡片的焦点、按键与取消语义见「标签关闭确认」。关闭后的焦点规则 SHALL 与关闭按钮相同；集合只有一个空闲标签时，关闭 SHALL 复刻「新建空标签承载焦点」的既有规则，SHALL NOT 退出应用。

键盘动作 SHALL 复用与鼠标同名动作相同的标签生命周期事务：激活 SHALL 清除目标标签的未读标记、摘挂会话指针并在激活后按当前终端宽度重建帧；新建 SHALL 走同一创建路径。系统 SHALL NOT 为键盘入口引入独立的标签状态、独立的未读判定或第二份标签动作实现。

`Alt+数字` SHALL 只匹配带 ESC 前缀的完整序列；裸数字键 SHALL 继续作为普通文本输入，SHALL NOT 因该绑定改变既有文本语义。`Alt+数字` SHALL 复用既有孤立 `Esc` 的判别窗口：窗口内到达的数字 SHALL 与前置 `Esc` 合并为一次标签直跳，SHALL NOT 额外产生 `Esc` 事件，因此该次 `Esc` SHALL NOT 触发 assistant turn 或 shell 的中断；窗口结束后到达的数字 SHALL 按普通文本处理。系统 SHALL NOT 探测终端是否启用 Option-as-Meta，也 SHALL NOT 因该键位不可用而改变其它键位或给出额外提示。

本组快捷键 SHALL 只在 `fullscreen` 后端生效；`inline` 后端与 headless `--once` 路径 SHALL NOT 获得标签动作。

#### Scenario: Ctrl+T 新建并激活
- **WHEN** 用户在活动标签中按下 `Ctrl+T`
- **THEN** 系统 SHALL 追加一个空白标签并使其成为活动标签
- **THEN** 新标签的 composer、session 指针与工作目录 SHALL 与点击新建入口的结果一致
- **THEN** 原标签的草稿、滚动位置与运行中请求 SHALL 保持不变

#### Scenario: Ctrl+P 与 Ctrl+N 环绕切换
- **WHEN** 标签集合有 3 个标签且活动标签为第一个，用户按下 `Ctrl+P`
- **THEN** 系统 SHALL 激活最后一个标签
- **WHEN** 活动标签为最后一个时用户按下 `Ctrl+N`
- **THEN** 系统 SHALL 激活第一个标签
- **THEN** 两次切换 SHALL NOT 改变任何标签的草稿或滚动位置

#### Scenario: 单标签时顺序切换无操作
- **WHEN** 标签集合只有一个标签，用户按下 `Ctrl+P` 或 `Ctrl+N`
- **THEN** 系统 SHALL 保持当前活动标签与帧内容不变
- **THEN** 系统 SHALL NOT 触发重绘

#### Scenario: Ctrl+W 关闭空闲标签
- **WHEN** 活动标签没有草稿、运行中请求、等待中的提示或后台任务，用户按下 `Ctrl+W`
- **THEN** 该标签 SHALL 被关闭
- **THEN** 焦点 SHALL 按既有规则落到「原下标与剩余末位中的较小者」
- **THEN** 剩余标签的草稿与滚动位置 SHALL 保持不变

#### Scenario: Ctrl+W 在风险标签上先确认
- **WHEN** 活动标签存在未发送草稿，用户按下 `Ctrl+W`
- **THEN** 系统 SHALL 投影关闭确认卡片并 SHALL NOT 立即关闭该标签
- **THEN** 卡片默认焦点 SHALL 位于「取消」
- **WHEN** 用户此时直接按下 `Enter`
- **THEN** 系统 SHALL 取消关闭并保持标签与草稿原样
- **WHEN** 用户先把焦点移到「关闭」再按下 `Enter`
- **THEN** 系统 SHALL 执行关闭事务

#### Scenario: Ctrl+W 关闭最后一个标签
- **WHEN** 标签集合只有一个空闲标签，用户按下 `Ctrl+W`
- **THEN** 系统 SHALL 关闭该标签并创建一个新的空白标签承载焦点
- **THEN** 应用 SHALL NOT 退出

#### Scenario: Alt+数字直跳与越界
- **WHEN** 标签集合有 4 个标签，用户按下 `Alt+3`
- **THEN** 系统 SHALL 激活第 3 个标签
- **WHEN** 用户按下 `Alt+7`
- **THEN** 系统 SHALL 保持当前活动标签不变

#### Scenario: 裸数字仍是文本
- **WHEN** 普通输入态下用户按下 `1`
- **THEN** composer SHALL 插入字符 `1`
- **THEN** 系统 SHALL NOT 把该按键解释为标签切换

#### Scenario: Esc 判别窗口内的数字
- **WHEN** 用户按下 `Esc`，并在窗口结束前按下 `3`
- **THEN** 系统 SHALL 把这两次输入合并为第 3 个标签的直跳
- **THEN** 系统 SHALL NOT 用该次 `Esc` 中断 assistant turn 或 shell
- **WHEN** 用户在窗口结束后才按下 `3`
- **THEN** 系统 SHALL 先交付 `Esc` 的既有语义，再把 `3` 作为普通文本输入

#### Scenario: 键盘新建与鼠标新建同形
- **WHEN** 用户用 `Ctrl+T` 新建标签
- **THEN** 新标签 SHALL 与鼠标新建得到同一形态的空标签
- **THEN** 标签标题投影、未读清除与指针挂载规则 SHALL NOT 因键盘入口而不同

### Requirement: 标签快捷键的输入边界
标签键盘快捷键 SHALL 属于应用外壳级输入边界，与应用级标签浮层共用同一处理顺序：在会话输入链之前被消费。被消费的快捷键 SHALL NOT 进入当前会话的输入链——SHALL NOT 写入 composer、SHALL NOT 改变 interaction mode、SHALL NOT 触发 assistant turn 或 shell 的中断路径、SHALL NOT 被命令面板或整屏页面解释为自身按键。

该边界 SHALL 与鼠标标签交互保持同一可用范围：`Ctrl+T`、`Ctrl+W`、`Ctrl+P`、`Ctrl+N` 与 `Alt+数字` SHALL NOT 受 `ui.mouseInteractionEnabled` 影响，SHALL NOT 被活动标签正在等待的工具审批或用户提问拦截，SHALL NOT 因该标签打开了 command session 或整屏页面而失效。

标签关闭确认处于打开状态时，标签快捷键 SHALL NOT 生效；这些按键 SHALL 被关闭确认消费但 SHALL NOT 被解释为任何动作，关闭确认与目标标签 SHALL 保持原样，包括 `Ctrl+W` SHALL NOT 重复请求关闭。这与鼠标在该状态下点击其它标签无效保持一致。

#### Scenario: 审批期间仍可切换
- **WHEN** 活动标签正在等待工具审批，用户按下 `Ctrl+N`
- **THEN** 系统 SHALL 激活下一个标签
- **THEN** 原审批 SHALL 保持挂起，SHALL NOT 被取消、批准或拒绝

#### Scenario: 整屏页面期间仍可切换
- **WHEN** 活动标签打开了 `/config` 等整屏页面，用户按下 `Alt+2`
- **THEN** 系统 SHALL 激活第 2 个标签
- **THEN** 原标签的页面与编辑草稿 SHALL 完整保留

#### Scenario: 快捷键不进入 composer
- **WHEN** 用户按下 `Ctrl+T`、`Ctrl+W`、`Ctrl+P`、`Ctrl+N` 或 `Alt+数字`
- **THEN** 活动标签的 composer 文本、光标与 input history SHALL 保持不变
- **THEN** `Tab`、`Shift+Tab` 与其它既有快捷键语义 SHALL 不受影响

#### Scenario: 关闭确认期间不响应
- **WHEN** 标签关闭确认打开且用户按下 `Ctrl+T`、`Ctrl+W` 或 `Ctrl+P`
- **THEN** 系统 SHALL NOT 新建、关闭或切换标签
- **THEN** 关闭确认与待关闭标签 SHALL 保持原样

#### Scenario: inline 后端不响应
- **WHEN** 当前后端为 `inline`
- **THEN** 上述按键 SHALL NOT 改变会话、插入文本或改写 interaction mode
- **THEN** inline 的会话切换 SHALL 继续只通过 `/resume` 完成
