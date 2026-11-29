## ADDED Requirements

### Requirement: question panel 活跃时的滚轮分工
fullscreen question-panel 活跃时，滚轮落在会话窗口区域 SHALL 由 fullscreen transcript viewport 处理；滚轮落在面板选项、tab、提示行或面板底色区域 SHALL NOT 改变问题 focus、选中、草稿、tab 或提交状态。该能力 SHALL NOT 依赖 `ui.mouseInteractionEnabled` 才允许 transcript 回看，因为 fullscreen 的会话滚轮是基础能力；面板自身的点击/tab 交互仍遵守既有鼠标开关。系统 SHALL NOT 将滚轮解释为确认、提交或取消。

#### Scenario: 在 transcript 上滚轮
- **WHEN** fullscreen question panel 活跃且滚轮落在面板上方的 transcript 区域
- **THEN** 系统 SHALL 将滚轮交给 fullscreen 视口处理
- **THEN** question panel、当前 focus、草稿和 tab SHALL 保持不变

#### Scenario: 在面板上滚轮
- **WHEN** fullscreen question panel 活跃且滚轮落在选项、tab、提示行或面板底色
- **THEN** 系统 SHALL 忽略该滚轮
- **THEN** 系统 SHALL NOT 改变选择、草稿或提交状态

#### Scenario: 鼠标交互关闭
- **WHEN** `ui.mouseInteractionEnabled` 为 false 且 fullscreen question panel 活跃
- **THEN** transcript 垂直滚轮 SHALL 仍可用于回看
- **THEN** 面板内的可选交互 SHALL 遵守既有鼠标开关
