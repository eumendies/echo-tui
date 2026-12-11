## MODIFIED Requirements

### Requirement: streaming commit 由 activity tick 合并且 record finalize 补齐尾部
高频 token/reasoning draft callback SHALL 只更新完整 draft，正常 terminal append SHALL 由 activity tick 批量 drain。assistant segment、turn complete 与失败/中断 SHALL 使用完整 assistant record 直接补写尚未显示的正文投影；reasoning complete 仅在正文尚未开始时补写尾部，正文开始后 SHALL 只提交事实并结束显示状态。首个正文 token 与插入 compaction notice 等独立本地记录前 SHALL 同步 drain，以保证 reasoning 切换和记录顺序；provider 重试通知不再是本地记录，SHALL NOT 触发 drain。

#### Scenario: 多 token 在一个 tick 内合并
- **WHEN** 多个 token 在一次 activity tick 前跨越一个或多个稳定块边界
- **THEN** 系统 SHALL 在下一次 tick 一次性 append 截至最新 queued boundary 的新增投影
- **THEN** 每个 source 区间 SHALL 只输出一次

#### Scenario: queued source 在成功 drain 前不从 footer 消失
- **WHEN** callback 已推进 queued stable boundary但 activity drain 尚未成功写入 terminal
- **THEN** footer pending preview SHALL 从 visible cursor 开始继续包含该 queued source
- **THEN** 系统 SHALL NOT 仅因 source 已进入 queued 状态就把它从当前投影移除
- **WHEN** drain 成功
- **THEN** 系统 SHALL 在同一终端帧中推进 visible cursor并重绘其后的 pending tail

#### Scenario: completion 早于首个 tick
- **WHEN** draft 跨越稳定边界后 completion 在首个 activity tick 前到达
- **THEN** 最终 record SHALL 直接补写完整尚未显示的投影
- **THEN** renderer SHALL 清理对应流式显示进度并恰好追加一次 record 间距
- **THEN** 可见输出 SHALL 与一次性渲染最终 record 相同

#### Scenario: tool call 早于首个 tick
- **WHEN** 当前 segment 在首个 activity tick 前产生 tool call
- **THEN** tool call 前的 assistant segment record SHALL 直接补写完整尚未显示的投影
- **THEN** assistant、tool call 和后续 tool result SHALL 保持正确顺序

#### Scenario: 重试通知不触发 drain
- **WHEN** provider 在流式输出前报告一次重试
- **THEN** 系统 SHALL 不插入本地记录、不要求同步 drain
- **THEN** 既有正文投影与 pending preview SHALL 保持与未发生重试时一致
