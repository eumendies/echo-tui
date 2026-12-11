## MODIFIED Requirements

### Requirement: `/status` 提供会话状态页面导航
系统 SHALL 将 `/status` 作为包含“概览”“压缩摘要”和“Todo”三个页面的只读 command surface 打开。系统 SHALL 在打开时进入概览页面；概览 SHALL 继续展示既有运行状态和适用的账户用量，并 SHALL 展示当前 compaction 与 todo 的简要状态。页面切换 SHALL 只由 `Tab` 与 `Shift+Tab` 触发，SHALL NOT 使用 `←` 或 `→` 切换页面。页面切换、滚动和刷新 SHALL 只更新 status command session，SHALL NOT 提交 user message、调用 agent、追加 transcript record 或修改 session 持久化状态。

#### Scenario: 打开 status 概览页面
- **WHEN** 用户提交精确匹配的 `/status`
- **THEN** 系统 SHALL 打开 status command surface 并选中概览页面
- **AND** 概览 SHALL 保留现有运行状态和适用的账户用量展示
- **AND** 概览 SHALL 展示 compaction 是否存在及 todo 的待办/完成计数摘要

#### Scenario: Tab / Shift+Tab 切换会话状态页面
- **WHEN** status surface 正在显示
- **AND** 用户按下 `Tab` 或 `Shift+Tab`
- **THEN** 系统 SHALL 在概览、压缩摘要和 Todo 页面间循环切换
- **AND** 系统 SHALL 保留其他页面已有的正文滚动位置
- **AND** 系统 SHALL NOT 修改 transcript records 或会话状态

#### Scenario: 左右键不再切换页面
- **WHEN** status surface 正在显示
- **AND** 用户按下 `←` 或 `→`
- **THEN** 当前页面 SHALL 保持不变
- **AND** 系统 SHALL NOT 修改 transcript records 或会话状态

#### Scenario: 关闭行为保持不变
- **WHEN** status surface 正在显示
- **AND** 用户按下 Esc、Enter 或 `q`
- **THEN** 系统 SHALL 关闭 surface 并回到普通 composer footer
- **AND** 系统 SHALL NOT 修改 transcript records 或会话状态

#### Scenario: 手动刷新本地会话快照
- **WHEN** status surface 正在显示
- **AND** 用户按下 `r`
- **THEN** 系统 SHALL 重新读取当前本地运行状态、compaction 状态和 todo 状态
- **AND** 系统 SHALL 保留当前选中的页面，并将各正文滚动位置钳制到刷新后的有效范围
- **AND** 系统 SHALL NOT 因该刷新重新请求 Codex、DeepSeek 或 OpenCode Go 账户接口
- **AND** 系统 SHALL NOT 修改 transcript records 或会话状态
