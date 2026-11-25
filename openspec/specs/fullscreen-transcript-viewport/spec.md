# fullscreen-transcript-viewport Specification

## Purpose
定义全屏会话窗口的行缓冲上限与丢弃策略、跟随/回看语义、滚轮区域与命中优先级、
鼠标报告模式，以及投影重建与 owner 切换后的视口状态。
## Requirements
### Requirement: 行缓冲上限与丢弃策略
fullscreen 后端 SHALL 为行缓冲设置实现定义的有限上限，并 SHALL NOT 让缓冲随会话长度无界增长。上限 SHALL 不小于当前 destructive 重建的投影行数，且 SHALL 在配置为「不限历史重绘预算」时仍生效。超过上限时系统 SHALL 从缓冲头部丢弃最早的行，并 SHALL NOT 修改 transcript records、驻留边界、compaction、provider 输入或完整历史操作。可回看范围 SHALL 等于「当前行缓冲行数」，且 SHALL NOT 被描述为完整历史。

#### Scenario: 长会话缓冲受上限约束
- **WHEN** 会话持续输出使行缓冲超过上限
- **THEN** 系统 SHALL 丢弃最早的行并保持缓冲大小在上限内
- **THEN** 系统 SHALL NOT 因此追加 transcript record、触发 compaction 或影响下一轮 provider 输入

#### Scenario: 不限预算仍受上限约束
- **WHEN** `ui.historyRenderLineLimit` 为 `0`（不限）且 fullscreen 会话输出极长
- **THEN** 行缓冲 SHALL 仍受实现定义的有限上限约束
- **THEN** 可达回看范围 SHALL NOT 被描述为完整历史

### Requirement: 视口高度与跟随
会话窗口高度 SHALL 等于 `rows` 减去当前 footer 行数，并 SHALL NOT 超过行缓冲行数。视口 SHALL 使用距底部偏移表达位置：偏移为 `0` 时跟随尾部，窗口显示最新已提交行；偏移大于 `0` 时显示较早内容。新内容到达且偏移为 `0` 时，窗口 SHALL 自动推进以保持跟随；偏移收缩到 `0` 时系统 SHALL 恢复跟随状态。

#### Scenario: 空闲时窗口贴尾
- **WHEN** 会话没有新增内容且视口偏移为 0
- **THEN** 窗口最后一行 SHALL 是行缓冲最后一行
- **THEN** 窗口 SHALL NOT 留出空白尾行

#### Scenario: 跟随状态下内容推进
- **WHEN** 视口偏移为 0 且行缓冲新增已提交行
- **THEN** 窗口 SHALL 自动显示新的尾部内容
- **THEN** 系统 SHALL NOT 需要用户操作才能看到新内容

#### Scenario: 内容不足一屏
- **WHEN** 行缓冲行数小于窗口高度
- **THEN** 窗口 SHALL 从缓冲首行开始显示
- **THEN** 余下区域 SHALL 保持为空且 SHALL NOT 重复显示内容

### Requirement: 回看不打断输出
视口偏移大于 `0` 时，新到达的已提交内容与 pending 变化 SHALL NOT 改变当前窗口内容；footer 区域 SHALL 照常刷新以反映运行状态。回看期间系统 SHALL NOT 丢弃尚未显示的新内容，且 SHALL NOT 用新内容覆盖当前窗口。

#### Scenario: 回看时 assistant 继续输出
- **WHEN** 用户在回看已提交历史时 assistant 继续产生稳定内容
- **THEN** 会话窗口 SHALL 继续显示用户正在阅读的行
- **THEN** 新内容 SHALL 追加到缓冲尾部并保持可回看
- **THEN** footer SHALL 继续反映当前运行状态

#### Scenario: 回看时未提交尾部不进入窗口
- **WHEN** 用户在回看已提交历史时 assistant 正在流式输出
- **THEN** 会话窗口 SHALL NOT 包含该未提交尾部
- **THEN** 返回跟随尾部后 SHALL 重新显示当前未提交尾部

#### Scenario: 回看到底部恢复跟随
- **WHEN** 用户向下滚动到偏移 0
- **THEN** 系统 SHALL 恢复跟随尾部
- **THEN** 后续新内容 SHALL 正常推进窗口

### Requirement: 滚轮区域与命中优先级
fullscreen 模式 SHALL 为会话窗口提供屏幕绝对坐标的视口滚轮区域，并将它和既有 footer 相对坐标的滚轮区域分开表达。命中优先级 SHALL 为：footer 滚轮区域优先（保持 `/resume`、`/copy`、`/diff` 与 file picker 右栏既有语义），未命中 footer 区域时命中视口区域，两者都未命中时消费该报告但不触发任何动作。一个滚轮步长 SHALL 移动固定行数，偏移 SHALL 钳制在合法范围内；到达边界时 SHALL 不产生多余重绘。

#### Scenario: 会话窗口滚轮滚动已提交内容
- **WHEN** 鼠标位于会话窗口内并产生无修饰符垂直滚轮报告
- **THEN** 系统 SHALL 沿对应方向移动视口一个步长
- **THEN** 系统 SHALL NOT 改变 composer、command session、选中项或 transcript 记录

#### Scenario: footer 区域保持既有滚轮语义
- **WHEN** 鼠标落在 `/resume`、`/copy`、`/diff` 或 file picker 的右栏滚轮区域内
- **THEN** 系统 SHALL 按既有语义滚动该 surface 的右栏内容
- **THEN** 会话窗口视口 SHALL 保持不变

#### Scenario: 边界与空窗口
- **WHEN** 行缓冲不足一屏、视口已在顶部或已跟随尾部
- **THEN** 系统 SHALL 保持偏移、内容与焦点不变
- **THEN** 系统 SHALL NOT 产生多余重绘

#### Scenario: 区域外滚轮不触发动作
- **WHEN** 滚轮坐标不落在任何 footer 区域或视口区域内
- **THEN** 系统 SHALL 消费该报告且 SHALL NOT 改变视口、surface 或会话状态

### Requirement: fullscreen 鼠标 tracking 模式
fullscreen 模式在 `ui.mouseInteractionEnabled` 为 true 且 stdin/stdout 均为 TTY 时 SHALL 保持基础鼠标报告能力以接收垂直滚轮与按键事件；仅当当前帧存在与 active pointer consumer 匹配的可点击命中区域时，系统 SHALL 升级为包含移动追踪的报告模式。`ui.mouseInteractionEnabled` 为 false、非 TTY、应用退出或信号清理时，系统 SHALL 停用鼠标报告并清除滚轮区域与定位状态。

#### Scenario: 普通输入态仍可滚动会话
- **WHEN** fullscreen 模式、鼠标交互开启且当前 footer 没有任何可点击区域
- **THEN** 系统 SHALL 保持基础鼠标报告能力
- **THEN** 会话窗口滚轮区域 SHALL 可被命中

#### Scenario: 出现可点击区域时升级
- **WHEN** 当前 surface 产生与 active pointer consumer 匹配的可点击命中区域
- **THEN** 系统 SHALL 升级为包含移动追踪的报告模式以支持 hover
- **THEN** 离开该 surface 后 SHALL 降级回基础报告模式

#### Scenario: 关闭设置或退出
- **WHEN** 用户关闭 UI 鼠标交互，或应用退出/收到信号
- **THEN** 系统 SHALL 停用鼠标报告
- **THEN** 系统 SHALL 清除视口滚轮区域、footer 命中区域与定位状态

### Requirement: 投影重建与 owner 切换的视口状态
任意一次会话投影重建（resize、主题或显示偏好变化、历史预算变化、`/resume`、Undo、BTW 或子 Agent 视图切换）SHALL 把视口偏移重置为 `0`。系统 SHALL NOT 在重建后沿用旧偏移，也 SHALL NOT 用重建结果补足旧窗口位置。

#### Scenario: resize 后回到跟随
- **WHEN** 用户正在回看历史时终端尺寸发生变化
- **THEN** 系统 SHALL 按新宽度重建行缓冲
- **THEN** 视口 SHALL 回到跟随尾部状态

#### Scenario: 切换视图后不沿用偏移
- **WHEN** 用户在回看状态下进入 BTW 或子 Agent 视图，随后返回主会话
- **THEN** 两个 owner 的投影 SHALL 各自重建
- **THEN** 返回后的视口 SHALL 处于跟随尾部状态

