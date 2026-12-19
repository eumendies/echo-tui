## MODIFIED Requirements

### Requirement: 省略历史的瞬时提示
初始重绘确实因预算排除了较早可见候选块且展示到该边界时，系统 SHALL 在所选历史之前显示一条低强调说明，表达较早历史未展开。inline SHALL 说明记录未删除、模型上下文不受影响，并指引 `/config → 常规` 调大预算或选择不限；fullscreen SHALL 提示继续上翻，SHALL NOT 指引用户调整预算。提示 SHALL 为瞬时渲染内容，SHALL NOT 新增 transcript record、参与 provider 输入或改变计数；提示 SHALL NOT 冒充 compaction 结果。

#### Scenario: 压缩提示与预算提示并存
- **WHEN** 主会话已有 compaction 且其活跃后缀仍超出显示预算
- **THEN** 系统 SHALL 分别显示最多一条压缩历史提示和一条预算省略提示
- **THEN** 提示 SHALL 分别说明已压缩前缀与尚未展开活跃历史，不重复或混淆两种边界

#### Scenario: 重绘不累积提示事实
- **WHEN** 同一预算下连续 resize、主题切换或配置刷新
- **THEN** 每个新快照 SHALL 最多包含一条预算提示
- **THEN** journal 和 transcript 记录数 SHALL NOT 因提示增加

#### Scenario: 没有实际省略可见历史
- **WHEN** 全部可见块均已纳入，包括单块超出预算或较早前缀只有不可见记录的情况
- **THEN** 系统 SHALL NOT 显示预算省略提示

### Requirement: 主会话重绘入口共享预算
系统 SHALL 在主会话的 `/resume`、破坏性 resize、主题/显示偏好重绘、Undo 后重建及从 BTW/子 Agent 视图返回时使用当前后端一致的预算语义。inline SHALL 使用配置值，fullscreen SHALL 按内部有界展示策略恢复，不读取 inline 预算。已压缩会话 SHALL 仅从活跃驻留后缀选择，未压缩会话 SHALL 从全部当前有效记录选择；不限 SHALL NOT 重新加载已压缩前缀。

#### Scenario: 外部更改 inline 预算
- **WHEN** 仅 `ui.historyRenderLineLimit` 改变
- **THEN** fullscreen SHALL NOT 因此重建活动或后台标签、释放历史页或改变阅读位置

#### Scenario: 新宽度重新计算行数
- **WHEN** 主会话宽度变化触发恢复
- **THEN** inline SHALL 按新宽度累计预算并重新选择完整块后缀；fullscreen SHALL 按新宽度恢复当前窗口；两者均不得沿用旧宽度的行数或截取位置
- **THEN** 系统 SHALL 保持 footer、输入 surface、pending 和光标布局自洽

#### Scenario: 压缩后选择不限
- **WHEN** inline 已压缩主会话将历史预算设为不限并重绘
- **THEN** 系统 SHALL 显示全部可见活跃记录和压缩提示
- **THEN** 系统 SHALL NOT 为此读取或重放已压缩原文

#### Scenario: 视图 owner 隔离
- **WHEN** 用户进入 BTW 或子 Agent 独立视图，随后返回主会话
- **THEN** 独立视图 SHALL 保持既有展示范围，不受主会话预算裁剪
- **THEN** 返回主会话时 SHALL 按当前后端的展示策略恢复主会话投影，而非把独立视图记录混入主历史
