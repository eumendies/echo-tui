## ADDED Requirements

### Requirement: 回看态的「回到底部」控件
fullscreen 模式 SHALL 在回看态（视口偏移大于 0）于 footer 首行槽位显示「回到底部」控件，在跟随态（视口偏移为 0）显示该槽位原有的空行。该控件 SHALL 恰好占用一行，SHALL NOT 改变 footer 行数、会话窗口高度或 footer 首行的屏幕位置。控件可命中范围 SHALL 只覆盖其可见文本区间；hover SHALL 只改变视觉表现；激活 SHALL 使视口恢复跟随并重绘。`ui.mouseInteractionEnabled` 为 false 时控件 SHALL 仍然显示，但 SHALL NOT 产出可命中区域。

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

#### Scenario: 关闭鼠标交互
- **WHEN** `ui.mouseInteractionEnabled` 为 false 且处于回看态
- **THEN** 控件文本 SHALL 仍然显示
- **THEN** 系统 SHALL NOT 产出可命中区域，且 SHALL NOT 因该控件启用鼠标报告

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
