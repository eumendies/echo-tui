## MODIFIED Requirements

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
