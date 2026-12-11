## Context

后台任务管理器在终态发布时调用 `onSettled(view)`。共享装配当前把这个回调转成 `notices.record(formatBackgroundTaskNotice(view))`：响应占用期间只入队，结束后写入 transcript。这条记录会进入会话 journal，并在 `/resume` 后继续出现。

通知层已经提供两条通道：`record()` 是可追溯记录，`notify()` 是立即投影、不落盘的瞬时通知。fullscreen 有右下角通知卡片，inline 没有浮层出口，`notify()` 会按既有规则回退为 `record()`。本次只改变后台任务终态选择哪条通道，不改变通知层的投递、计时、冻结或渲染机制。

## Goals / Non-Goals

**Goals**

- 后台任务结束后的反馈立即出现，不等待 assistant turn 或响应锁结束。
- fullscreen 下完成通知不写 transcript、journal 或 provider 请求，减少无信息量记录。
- 用结构化通知保留任务识别信息、真实终态和 `/tasks` 指引。
- inline 继续有可见反馈：按既有降级路径写一条记录，不新增 inline 专用 UI。

**Non-Goals**

- 不新增通知栈、通知中心、历史列表或点击关闭能力。
- 不改变后台任务运行、日志、状态文件、停止、undo 保护或 `/tasks` 快照逻辑。
- 不把后台任务运行期错误改成瞬时通知；它仍是有追溯价值的事实。
- 不为 inline 新增 footer toast 或第二套重绘路径。
- 不改变通知卡片的几何、驻留时长、冻结规则或单槽替换语义。

## Decisions

### D1. 终态只走 notify，不同时写 record

`notifyBackgroundTaskSettled()` 改为：

```ts
notices.notify(createBackgroundTaskNotice(view));
```

不采用 `record + notify`。任务终态已经保存在 `status.json`，启动时的 tool result 仍保留任务引用，`/tasks` 能按 session 和三元身份列出历史条目并读取终态；再写一条 transcript 只会重复同一事实并继续污染历史。

代价是 fullscreen 下 `/resume` 后看不到“任务完成”这一行。这是有意的行为变化：完成通知是即时反馈，终态查询由 `/tasks` 承担。

### D2. 使用结构化瞬时通知，命令放在主行

`formatBackgroundTaskNotice(view): string` 改为 `createBackgroundTaskNotice(view): TransientNotice`。通知字段包含：

- `level`：由终态和退出码决定。
- `text`：`后台任务完成 · <命令摘要>` 等主行，保证矮窗口裁掉说明行时仍能识别任务。
- `detail`：退出码或停止原因，以及 `用 /tasks 查看`。

命令摘要继续复用 `sanitizeTerminalText`、空白压缩和 `capUtf8Text`，不在工具层做终端宽度折行；卡片层已有 `wrapTextToWidth` / `clampPlainText`。内部 task ID 不进入通知文本。

### D3. 终态到等级的映射

| 终态 | 等级 | 语义 |
|---|---|---|
| `exited` 且 exit code 为 0 | `success` | 正常完成 |
| `exited` 且 exit code 非 0 或未知 | `warning` | 命令结束但未成功 |
| `stopped` 且 reason 为 `user_stop` | `info` | 用户主动停止 |
| `stopped` 且 reason 为 timeout、output limit、session cleanup 等非用户停止原因 | `warning` | 非正常停止 |
| `failed`（包括 runtime error、cleanup timeout） | `error` | 管理器判定执行失败或结果未知 |
| 其他未知终态 | `warning` | 保守提示，不伪装成成功 |

等级决定现有通知卡片的颜色、图标和驻留时长，不新增等级或时长配置。

### D4. 保留组合根的生命周期与会话门控

`notify` 没有待发队列，也就没有可依赖的会话排空校验。`notifyBackgroundTaskSettled()` 必须继续保留两道同步门控：

1. `lifecycle === 'stopped'` 时直接返回，退出清理不产生新通知。
2. `view.reference.sessionId !== getCurrentSessionId()` 时直接返回，旧会话任务的迟到终态不进入新会话。

这样既覆盖 fullscreen 的即时投影，也覆盖 inline 回退到 `record` 的路径。

### D5. 运行期错误不迁移

`notifyBackgroundTaskRuntimeError()` 保持 `notices.record(message, 'error')`。运行期错误是“需要后续查阅”的故障事实，不是任务终态的即时确认；它与完成通知的分类不同，不能因为同属后台任务模块一起改成瞬时通知。

### D6. inline 继续走既有降级

`createNoticeEmitter()` 在 `noticeSink` 为空时把 `notify()` 转成 `record()`：主行和说明拼接，成功/信息记为 `local_notice`，警告/错误记为 `error`。本次不修改该逻辑，因此 inline 仍会在空闲时立即追加记录、响应占用期间排队，并保留会话归属校验。

## Risks / Trade-offs

- [风险] 多条任务在几秒内连续完成时，瞬时通知单槽替换，用户只能看到最后一条 → `/tasks` 仍是完整终态来源；完成通知本来只表达“刚刚发生的一次结束”。
- [风险] success 卡片驻留约 2.8 秒，长命令摘要可能来不及读完 → 主行保留有界命令摘要，完整命令与日志由 `/tasks` 提供。
- [风险] fullscreen 不再把完成事件写入 journal，`/resume` 后无法从 transcript 解释某次完成 → 任务启动 tool result、`status.json` 和 `/tasks` 仍可恢复终态、退出码与耗时。
- [风险] 用户误以为 inline 也会自动消失 → inline 继续按既有降级写记录；这是没有浮层出口时的既定行为，不在本变更扩展。
- [权衡] 即时通知可能在 assistant 流式回复时覆盖右下角内容 → 通知卡片只有几秒，指针透明，且被输入消费者接管时会隐藏并冻结。

## Migration Plan

- 无数据迁移、无配置变更、无依赖变更。
- 先改纯格式化函数与测试，再改组合根调用点，最后更新文档与归档 spec。
- 回滚时恢复 `formatBackgroundTaskNotice` 和 `notices.record(...)` 即可；本次不改变任何持久化格式。
