## MODIFIED Requirements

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
