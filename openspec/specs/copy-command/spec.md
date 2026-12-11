# copy-command Specification

## Purpose
TBD - created by archiving change add-copy-command. Update Purpose after archive.
## Requirements
### Requirement: /copy 打开消息复制面板
系统 SHALL 提供 `/copy` slash command，用于打开当前 transcript 的消息复制面板。复制面板 SHALL 只展示 user 和 assistant 消息，且 SHALL 使用消息原始文本作为复制源，而不是使用终端渲染后的可见文本。

#### Scenario: 打开复制面板
- **WHEN** 用户提交 `/copy`
- **THEN** 系统 SHALL 打开 copy command surface
- **THEN** surface SHALL 展示当前 transcript 中的 user 和 assistant 消息
- **THEN** surface SHALL NOT 展示 tool、reasoning、system、shell、error、local notice 或其他非 user/assistant 记录

#### Scenario: 没有可复制消息
- **WHEN** 用户提交 `/copy` 且当前 transcript 中没有 user 或 assistant 消息
- **THEN** 系统 SHALL 展示无可复制消息的提示
- **THEN** 系统 SHALL NOT 尝试写入剪贴板

### Requirement: copy surface 支持两栏预览和多选
copy command surface SHALL 使用两栏 footer UI：左侧展示可复制消息的单行列表预览，右侧展示当前聚焦消息的全文预览。用户 SHALL 能够移动当前项、使用 Space 切换选择状态，并使用 Enter 确认复制。

#### Scenario: 默认选中最近 assistant 消息
- **WHEN** copy surface 打开且存在至少一条 assistant 消息
- **THEN** 系统 SHALL 默认聚焦并选中最近一条 assistant 消息

#### Scenario: 默认选中最近可复制消息
- **WHEN** copy surface 打开且不存在 assistant 消息但存在 user 消息
- **THEN** 系统 SHALL 默认聚焦并选中最近一条 user 消息

#### Scenario: 用户切换消息选择
- **WHEN** copy surface 处于活跃状态且用户按下 Space
- **THEN** 系统 SHALL 切换当前聚焦消息的选中状态
- **THEN** surface SHALL 使用 `●/○` 表达消息已选中或未选中状态

#### Scenario: 用户移动当前项
- **WHEN** copy surface 处于活跃状态且用户按下 ↑ 或 ↓
- **THEN** 系统 SHALL 在可复制消息列表中移动当前聚焦项
- **THEN** 右侧全文预览 SHALL 更新为当前聚焦消息的原始文本

#### Scenario: 用户取消复制
- **WHEN** copy surface 处于活跃状态且用户按下 Esc
- **THEN** 系统 SHALL 关闭 copy command session
- **THEN** 系统 SHALL NOT 写入剪贴板

### Requirement: copy command 复制选中消息原文
用户确认 copy command 时，系统 SHALL 将所有选中消息的原始文本写入系统剪贴板。复制内容 SHALL NOT 包含消息渲染前缀、ANSI 样式、自动换行产生的视觉缩进或 footer surface 装饰。

#### Scenario: 复制单条消息
- **WHEN** copy surface 处于活跃状态且用户只选中一条消息后按下 Enter
- **THEN** 系统 SHALL 将该消息原始文本写入剪贴板
- **THEN** 写入内容 SHALL NOT 额外添加角色标题

#### Scenario: 复制多条消息
- **WHEN** copy surface 处于活跃状态且用户选中多条消息后按下 Enter
- **THEN** 系统 SHALL 按 transcript 原始顺序拼接选中消息
- **THEN** 每条消息 SHALL 使用对应角色标题标识 `User:` 或 `Assistant:`
- **THEN** 消息之间 SHALL 使用空行分隔

#### Scenario: 没有选中消息时确认
- **WHEN** copy surface 处于活跃状态且没有消息被选中时用户按下 Enter
- **THEN** 系统 SHALL 保持 copy surface 打开
- **THEN** 系统 SHALL 展示需要先选择消息的提示
- **THEN** 系统 SHALL NOT 写入剪贴板

### Requirement: copy command 反馈复制结果
系统 SHALL 在 copy command 完成或失败时给出用户可见反馈。复制成功 SHALL 关闭 copy surface，并以不写入 transcript 的瞬时通知呈现复制结果；输出后端不支持瞬时通知时 SHALL 回退为本地 notice 记录，SHALL NOT 静默丢弃反馈。复制失败 SHALL 保持 copy surface 打开、展示失败原因且不丢失用户选择。

#### Scenario: 复制成功
- **WHEN** 用户确认复制且剪贴板写入成功
- **THEN** 系统 SHALL 关闭 copy command surface
- **THEN** 系统 SHALL 以瞬时通知展示已复制消息数量
- **THEN** 系统 SHALL NOT 追加本地 notice transcript 记录
- **THEN** 系统 SHALL NOT 触发 assistant 响应

#### Scenario: 剪贴板不可用
- **WHEN** 用户确认复制但系统剪贴板写入不可用或失败
- **THEN** 系统 SHALL 保持 copy surface 打开
- **THEN** 系统 SHALL 展示剪贴板写入失败的可读原因
- **THEN** 系统 SHALL 保留当前选中状态

#### Scenario: 后端不支持瞬时通知
- **WHEN** 复制成功且当前输出后端不提供瞬时通知投影
- **THEN** 系统 SHALL 以本地 notice 记录呈现复制结果
- **THEN** 复制结果 SHALL 与会话一起持久化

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

