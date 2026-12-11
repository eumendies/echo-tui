## MODIFIED Requirements

### Requirement: 重试可见性与最终错误
系统 SHALL 在每次发起重试前向 app 发出本地可见的重试通知，通知 SHALL 包含当前重试次数、预算上限、失败原因和下次等待时长。重试通知 SHALL 以不落盘的瞬时通知呈现，SHALL NOT 写成 transcript record，SHALL NOT 写入会话 journal，SHALL NOT 伪装为 assistant 正文。重试通知 SHALL NOT 进入运行记录区，也 SHALL NOT 改变 app 记录区与运行记录区的下标对应关系。重试预算耗尽时，最终错误 SHALL 包含已重试次数，并 SHALL 保留最后一次 attempt 可用的 request ID。

#### Scenario: 重试通知包含原因与次数
- **WHEN** 系统决定发起第 n 次重试
- **THEN** 系统 SHALL 发出包含 `n`、预算上限、失败原因和等待时长的本地重试通知
- **THEN** 该通知 SHALL 以瞬时形式呈现，SHALL NOT 写入 transcript record

#### Scenario: 重试不改变记录序列
- **WHEN** 系统在同一个 assistant turn 内多次重试后成功完成
- **THEN** 该 turn 提交的 records SHALL 与本轮未发生重试时一致
- **THEN** 后续压缩边界 SHALL NOT 因重试通知而偏移

#### Scenario: 重试前清理上一 attempt 的预览
- **WHEN** 系统即将重试且当前 attempt 已有 reasoning 预览草稿
- **THEN** 系统 SHALL 丢弃该预览草稿
- **THEN** 系统 SHALL NOT 为保留预览而插入额外本地记录

#### Scenario: 预算耗尽的最终错误说明重试次数
- **WHEN** 重试预算耗尽且最后一个 attempt 失败
- **THEN** 最终错误 SHALL 包含已重试次数
- **THEN** 最终错误 SHALL 保留最后一次 attempt 可用的 request ID
- **THEN** 最终错误 SHALL NOT 包含 API key、Bearer token 或其他敏感凭据
