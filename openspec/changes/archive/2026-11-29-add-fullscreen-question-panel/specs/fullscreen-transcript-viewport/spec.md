## ADDED Requirements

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
