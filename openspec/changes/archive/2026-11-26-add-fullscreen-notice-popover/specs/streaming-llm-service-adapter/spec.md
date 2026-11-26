## MODIFIED Requirements

### Requirement: 失败反馈
系统 SHALL 对真实服务接入中的失败提供可见、可测试且不泄密的反馈。失败后应用 SHALL 停止 pending 状态、释放响应锁，并避免把敏感配置值暴露给用户。本地失败反馈 SHALL 记录为 `error` transcript record，而不是伪装成 assistant 回复。若失败前已经生成 partial assistant draft，系统 SHALL 先保留该 partial assistant 内容，再追加本地 error record 表示失败事实。若失败前发生过自动重试，最终错误 SHALL 说明已重试次数。重试过程本身 SHALL 只以不落盘的瞬时通知呈现，SHALL NOT 追加本地重试记录。

#### Scenario: 服务错误失败
- **WHEN** 模型服务返回错误或 SDK 抛出服务错误
- **THEN** adapter SHALL 产生包含错误类别或状态摘要的错误
- **THEN** 错误内容 SHALL NOT 包含敏感配置值

#### Scenario: stream 中断失败且没有 partial draft
- **WHEN** stream 在完成前中断、且重试预算已耗尽或该失败类别不可重试，并且尚未产生文本增量
- **THEN** adapter SHALL 产生明确的 stream incomplete 错误
- **THEN** 应用 SHALL 释放 response lock，使用户可以继续输入

#### Scenario: stream 中断失败且已有 partial draft
- **WHEN** stream 在完成前中断或返回 incomplete，且本次响应已经产生 partial draft
- **THEN** 应用 SHALL 先追加一条 assistant transcript record 保存 partial draft
- **THEN** 应用 SHALL 再追加一条本地 error record 表示响应未完整结束
- **THEN** 应用 SHALL 释放 response lock，使用户可以继续输入

#### Scenario: 重试后成功时不追加错误记录
- **WHEN** 某个 provider turn 在自动重试后成功完成
- **THEN** 应用 SHALL NOT 追加本地 error record
- **THEN** 应用 SHALL NOT 追加本地重试 notice 记录；重试过程 SHALL 只以瞬时通知呈现且不持久化

#### Scenario: 重试耗尽的最终失败说明重试次数
- **WHEN** 一个 provider turn 在自动重试后仍然失败
- **THEN** 本地 error record SHALL 包含已重试次数
- **THEN** 本地 error record SHALL 保留最后一次 attempt 可用的 request ID
