## ADDED Requirements

### Requirement: copy surface 支持分页、首尾跳转与预览偏移重置
copy surface SHALL 支持 `PageUp`/`PageDown` 与 `Home`/`End`：内容焦点下它们滚动原文预览（一屏或首尾），列表焦点下它们按固定步长移动当前消息或跳到首/末条。handler SHALL NOT 读取终端行列数。键盘移动当前消息时系统 SHALL 把预览偏移重置到起始位置，与指针选择同一口径。上述键位 SHALL 同时适用于 inline 面板与 fullscreen 页面，且 SHALL NOT 改变既有按键语义、剪贴板格式或 surface 协议。inline 面板的底部提示 SHALL 在内容溢出时列出分页键，并 SHALL 按可用列宽降级且保留退出动作。

#### Scenario: 预览分页与首尾
- **WHEN** 焦点在预览且用户按下 `PageUp`/`PageDown` 或 `Home`/`End`
- **THEN** 预览偏移 SHALL 按一屏或首尾变化
- **THEN** 当前消息与勾选状态 SHALL 保持不变

#### Scenario: 列表分页与首尾
- **WHEN** 焦点在列表且用户按下 `PageUp`/`PageDown`
- **THEN** 当前消息 SHALL 按固定步长移动并钳制在列表范围内
- **WHEN** 焦点在列表且用户按下 `Home`/`End`
- **THEN** 当前消息 SHALL 跳到首条或末条

#### Scenario: 移动当前项重置预览
- **WHEN** 用户用键盘把当前消息移到另一条
- **THEN** 预览偏移 SHALL 重置为起始位置
- **THEN** 用户 SHALL NOT 看到新消息从中段开始的内容

#### Scenario: inline 提示只列出实际可用的分页键
- **WHEN** inline 面板的内容没有超出可见窗口
- **THEN** 提示 SHALL NOT 列出翻页键
- **WHEN** 内容溢出且面板宽度不足以显示完整提示
- **THEN** 提示 SHALL 依次收起次要动作并保留退出键
