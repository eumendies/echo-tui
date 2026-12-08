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
每个标签的会话窗口高度 SHALL 等于 `rows` 减去标签栏占用行数与当前 footer 行数，并 SHALL NOT 超过该标签行缓冲行数。标签栏可见时 SHALL 扣减 1 行；标签栏省略时 SHALL NOT 扣减。存在多个标签时标签栏 SHALL 始终可见，极端矮终端下会话窗口高度 MAY 为 0。视口 SHALL 使用距底部偏移表达位置：偏移为 `0` 时跟随尾部，窗口显示最新已提交行；偏移大于 `0` 时显示较早内容。新内容到达且偏移为 `0` 时，窗口 SHALL 自动推进以保持跟随；偏移收缩到 `0` 时系统 SHALL 恢复跟随状态。

#### Scenario: 标签栏占用后的窗口高度
- **WHEN** fullscreen 在 `rows = 24` 的终端上绘制，标签栏占 1 行且 footer 占 6 行
- **THEN** 活动标签的会话窗口高度 SHALL 为 17 行
- **THEN** 帧总行数 SHALL 仍恰好为 24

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

#### Scenario: 多标签矮终端窗口可以为 0
- **WHEN** 存在多个标签且终端高度只够标签栏与 1 行 footer
- **THEN** 会话窗口高度 SHALL 为 0
- **THEN** 标签栏 SHALL 仍可见并可切换标签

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
fullscreen 模式在 stdin/stdout 均为 TTY 时 SHALL 始终启用终端鼠标报告，SHALL NOT 因 `ui.mouseInteractionEnabled` 为 false 而停用：会话窗口的垂直滚轮与文本拖选是基础能力，与状态栏这类可选交互分开。报告模式 SHALL 由当前帧区域推导：存在可拖拽或可点击区域时使用包含移动追踪的模式；仅存在滚轮区域时使用不含移动追踪的基础模式。非 TTY、应用退出或信号清理时，系统 SHALL 停用鼠标报告并清除滚轮区域、footer 命中区域与定位状态。

#### Scenario: 普通输入态仍可滚动会话
- **WHEN** fullscreen 模式且当前 footer 没有任何可点击区域
- **THEN** 系统 SHALL 保持基础鼠标报告能力
- **THEN** 会话窗口滚轮区域 SHALL 可被命中

#### Scenario: 出现可点击区域时升级
- **WHEN** 当前 surface 产生与 active pointer consumer 匹配的可点击命中区域
- **THEN** 系统 SHALL 升级为包含移动追踪的报告模式以支持 hover
- **THEN** 离开该 surface 后 SHALL 降级回基础报告模式

#### Scenario: 关闭 UI 鼠标交互仍保留滚轮与拖选
- **WHEN** `ui.mouseInteractionEnabled` 为 false，且 stdin/stdout 均为 TTY
- **THEN** 会话窗口滚轮区域与选区区域 SHALL 照常产出
- **THEN** 系统 SHALL 保持鼠标报告，SHALL NOT 回落到宿主终端的原生选择
- **THEN** 状态栏等可选交互 SHALL NOT 产出区域，系统 SHALL 保持键盘交互

#### Scenario: 退出或信号清理
- **WHEN** 应用退出或收到信号
- **THEN** 系统 SHALL 停用鼠标报告
- **THEN** 系统 SHALL 清除视口滚轮区域、footer 命中区域与定位状态

### Requirement: 投影重建与 owner 切换的视口状态
任意一次会话投影重建（resize、主题或显示偏好变化、历史预算变化、`/resume`、Undo、BTW 或子 Agent 视图切换）SHALL 把该标签的视口偏移重置为 `0`。系统 SHALL NOT 在重建后沿用旧偏移，也 SHALL NOT 用重建结果补足旧窗口位置。标签切换本身 SHALL NOT 被视为该标签的投影重建：系统 SHALL 保留目标标签自己的视口偏移、草稿与会话视图。若目标标签自上次激活后终端宽度发生变化且尚未重建，激活时 SHALL 先按新宽度重建该标签视图，并把视口偏移重置为 `0`。

#### Scenario: resize 后回到跟随
- **WHEN** 用户在活动标签中回看历史时终端尺寸发生变化
- **THEN** 系统 SHALL 按新宽度重建该标签的行缓冲
- **THEN** 该标签的视口 SHALL 回到跟随尾部状态

#### Scenario: 切换视图后不沿用偏移
- **WHEN** 用户在回看状态下进入 BTW 或子 Agent 视图，随后返回主会话
- **THEN** 两个 owner 的投影 SHALL 各自重建
- **THEN** 返回后的视口 SHALL 处于跟随尾部状态

#### Scenario: 切换标签保留各自偏移
- **WHEN** 标签 A 在回看态，用户切换到标签 B 后再切回标签 A，且终端宽度未变化
- **THEN** 标签 A 的会话视图与视口偏移 SHALL 保持离开时的状态
- **THEN** 系统 SHALL NOT 为切换标签回放完整历史或重置滚动位置

#### Scenario: 后台标签 resize 后首次激活
- **WHEN** 标签 B 在后台期间终端宽度发生变化，用户随后激活标签 B
- **THEN** 标签 B 的激活首帧 SHALL 使用新宽度重建
- **THEN** 该标签的视口 SHALL 回到跟随尾部状态

### Requirement: 回看态的「回到底部」控件
fullscreen 模式 SHALL 在回看态（视口偏移大于 0）于 footer 首行槽位显示「回到底部」控件，在跟随态（视口偏移为 0）显示该槽位原有的空行。该控件 SHALL 恰好占用一行，SHALL NOT 改变 footer 行数、会话窗口高度或 footer 首行的屏幕位置。控件可命中范围 SHALL 只覆盖其可见文本区间；hover SHALL 只改变视觉表现；激活 SHALL 使视口恢复跟随并重绘。该控件属于可点击 UI：`ui.mouseInteractionEnabled` 为 false 时 SHALL 整体隐藏（首行槽位保持空行、footer 行数不变），SHALL NOT 显示成不可点的文本；滚轮与拖选 SHALL 仍然可用，用户可继续滚动回看或以滚轮回到跟随态。

#### Scenario: 回看态显示控件
- **WHEN** fullscreen 模式下用户向上滚动，使视口偏移大于 0
- **THEN** footer 首行 SHALL 显示「回到底部」控件
- **THEN** footer 行数与会话窗口高度 SHALL 与回看前保持一致
- **THEN** 会话窗口内容 SHALL 保持用户正在阅读的位置

#### Scenario: 回到跟随态后恢复槽位
- **WHEN** 视口偏移回到 0（滚轮向下、点击控件或投影重建）
- **THEN** footer 首行 SHALL 恢复为空行槽位
- **THEN** 系统 SHALL NOT 继续暴露该控件的可命中区域

#### Scenario: 点击控件回到尾部
- **WHEN** 鼠标左键按下落在控件的可见文本区间内
- **THEN** 视口偏移 SHALL 变为 0 并显示最新已提交内容
- **THEN** 系统 SHALL NOT 改变 composer 内容、command session、选中项或 transcript 记录

#### Scenario: hover 只改视觉
- **WHEN** 指针移入或移出控件的可见文本区间
- **THEN** 系统 SHALL 只更新该控件的视觉表现并重绘一次
- **THEN** 系统 SHALL NOT 修改视口偏移、选中项、composer 或任何持久化状态

#### Scenario: 文本区间之外不可命中
- **WHEN** 指针位于控件所在行但落在可见文本区间之外的空白处
- **THEN** 系统 SHALL 把该位置视为未命中任何区域
- **THEN** 系统 SHALL NOT 改变视口偏移

#### Scenario: 关闭鼠标交互时隐藏控件
- **WHEN** `ui.mouseInteractionEnabled` 为 false 且处于回看态
- **THEN** footer 首行 SHALL 保持空槽位，SHALL NOT 显示控件文本
- **THEN** 系统 SHALL NOT 产出该控件的可命中区域
- **THEN** 滚轮与拖选 SHALL 仍然可用

#### Scenario: 内容不足一屏
- **WHEN** 行缓冲行数不足以产生非零视口偏移
- **THEN** 系统 SHALL 保持跟随态
- **THEN** 系统 SHALL NOT 显示该控件

#### Scenario: 终端过小放不下槽位行
- **WHEN** 终端高度不足，footer 裁剪会丢弃承载控件的首行
- **THEN** 系统 SHALL NOT 显示控件文本
- **THEN** 系统 SHALL NOT 保留该控件的可命中区域
- **THEN** 被顶上来的输入区 SHALL 保持只响应自身区域

### Requirement: 槽位行宽约束
fullscreen 模式 SHALL 把「回到底部」控件渲染为单行，且可见宽度 SHALL NOT 超过当前终端安全渲染宽度；宽度不足时 SHALL 裁剪文本，SHALL NOT 折行或省略背景填充。控件的可命中列区间 SHALL 依据裁剪后的实际可见文本推导。

#### Scenario: 窄终端裁剪
- **WHEN** 终端宽度小于控件完整文本宽度
- **THEN** 控件 SHALL 在单行内被裁剪到安全渲染宽度
- **THEN** 帧 SHALL 仍恰好为 `rows` 行，且相邻行 SHALL NOT 因折行而错位
- **THEN** 可命中列区间 SHALL 与裁剪后的可见文本一致

### Requirement: question panel 活跃时保留视口滚轮
fullscreen 显示 question panel 时，会话窗口 SHALL 继续发布其屏幕绝对坐标的视口滚轮区域，且 SHALL NOT 因用户问题 modal 活跃而移除该区域。视口偏移、跟随/回看语义、滚轮步长和边界钳制 SHALL 继续按本 capability 处理。question panel 的 footer 区域 SHALL NOT 发布自己的 transcript 滚轮区域，以避免与视口区域重叠。

#### Scenario: 面板活跃时视口区域仍可命中
- **WHEN** fullscreen question panel 活跃且会话窗口可见
- **THEN** 系统 SHALL 保持会话窗口的视口滚轮区域
- **THEN** 滚轮落在该区域 SHALL 按视口语义滚动

#### Scenario: 面板与视口区域不重叠
- **WHEN** question panel 位于 footer 区域
- **THEN** 面板 SHALL NOT 发布 transcript 滚轮区域
- **THEN** 面板内的选项/tab 命中 SHALL 与视口滚轮区域保持独立

#### Scenario: 回看后返回跟随
- **WHEN** 用户在 question panel 活跃时通过滚轮回看 transcript，再向下滚动到偏移 0
- **THEN** 视口 SHALL 恢复跟随尾部
- **THEN** question panel SHALL 保持打开且草稿不变

