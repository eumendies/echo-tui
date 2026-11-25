## MODIFIED Requirements

### Requirement: 明确支持的 command session 可接收语义 pointer target
系统 SHALL 允许 active command handler 显式声明其支持 footer pointer 语义。仅当当前 command session 的 handler 声明该能力、当前 surface 具有该 handler 支持的可见区域，且全局 UI 鼠标交互满足既有启用条件时，该 session 的身份 SHALL 被写入其 command 区域的归属处理器身份，并由常驻适配器把结构化 target 与 hover 或 activate 阶段转交给当前 active pointer consumer。command runtime SHALL 在 session 更新后重绘及异步完成后重绘；runtime SHALL NOT 解释模型选择、会话恢复、复制或 diff 选择等业务 action。

#### Scenario: 支持 pointer 的 command session 成为唯一消费者
- **WHEN** 当前 active command handler 声明 pointer 处理能力
- **AND** 当前可见 surface 包含与该 command session identity 绑定的可见区域
- **AND** `ui.mouseInteractionEnabled` 为 true 且终端满足既有 TTY 条件
- **THEN** resolver SHALL 将该 command session 作为当前 pointer consumer
- **THEN** renderer SHALL 只为该 consumer identity 输出可执行 region

#### Scenario: 未适配 command 保持纯键盘交互
- **WHEN** 当前 active command handler 未声明 pointer 处理能力
- **THEN** command session SHALL NOT 成为 pointer consumer
- **THEN** 即使其 renderer 具有候选行布局，系统也 SHALL NOT 因该 command 启用鼠标报告或 CPR
- **THEN** 既有键盘事件分发和 surface 行为 SHALL 保持不变

#### Scenario: 异步 pointer action 完成后更新当前 session
- **WHEN** 支持 pointer 的 command handler 处理语义 target 并返回异步工作
- **THEN** command runtime SHALL 在该工作完成后按当前 active session 状态执行必要重绘
- **THEN** runtime SHALL NOT 将该 Promise 交由 terminal protocol controller 持有或等待
