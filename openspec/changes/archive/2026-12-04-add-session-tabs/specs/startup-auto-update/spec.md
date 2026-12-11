## MODIFIED Requirements

### Requirement: 更新提示的呈现门控与输入优先级
系统 SHALL 仅在用户空闲时呈现更新提示：存在进行中的 assistant turn、shell 命令、pending 消息、会话引用准备或总结、用户问题、工具审批、文件选择、其它 modal、command session、subagent 视图、BTW 会话、model tuning 面板或本地错误 surface 时 SHALL NOT 呈现；fullscreen 多标签下，任一标签存在上述进行中状态 SHALL 视为不空闲。活动标签 composer 非空或最近 1 秒内存在 stdin 输入时 SHALL NOT 呈现；MCP bootstrap 完成前 SHALL NOT 呈现。门控不满足时系统 SHALL 保持待命并在后续时机重试，SHALL NOT 以降级形式（toast、transcript 记录、状态行常驻提示）打扰用户。提示激活期间 SHALL 以最低优先级 modal 参与输入路由：优先级低于用户问题、工具审批与文件选择，并 SHALL 消费所有输入直到用户做出决策。

#### Scenario: 用户正在输入时不打断
- **WHEN** 检查发现新版本但活动标签 composer 非空，或最近 1 秒内存在 stdin 输入
- **THEN** 系统 SHALL NOT 呈现提示，SHALL 保持待命并稍后重试

#### Scenario: 回合与其它交互活跃时延后
- **WHEN** 活动标签的 assistant turn、shell 命令、command session 或其它 modal 处于活跃状态
- **THEN** 系统 SHALL NOT 呈现提示
- **THEN** 相关活动结束且门控满足后，系统 SHALL 再呈现提示

#### Scenario: 其他标签忙碌时延后
- **WHEN** 活动标签空闲，但其他标签正在运行 assistant turn、shell、后台任务相关审批或用户提问
- **THEN** 系统 SHALL NOT 呈现更新提示
- **THEN** 所有标签空闲后，系统 SHALL 再尝试呈现

#### Scenario: 输入优先级最低
- **WHEN** 更新提示与其它 modal（用户问题、工具审批、文件选择）同时可能消费输入
- **THEN** 其它 modal SHALL 优先消费输入，更新提示 SHALL NOT 抢先响应

#### Scenario: 长会话始终不空闲
- **WHEN** 本次会话中任一标签的呈现门控始终未满足
- **THEN** 系统 SHALL 保持待命且 SHALL NOT 强行呈现提示，直到所有标签结束
