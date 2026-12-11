## Why

后台任务完成当前走可追溯记录：响应占用期间只排队，turn 结束后才落盘。用户需要的是任务刚结束就看到结果，而 transcript 中的完成记录会稀释会话内容；任务终态本身已经由 `status.json`、启动时的 tool result 引用和 `/tasks` 保留。

## What Changes

- 后台任务终态回调从 `notices.record(...)` 改为 `notices.notify(...)`：fullscreen 下立即投影瞬时通知卡片，不排队、不写 transcript。
- `formatBackgroundTaskNotice(view): string` 改为结构化 `createBackgroundTaskNotice(view): TransientNotice`，按终态给出 `success` / `info` / `warning` / `error`，主行保留有界命令摘要，说明行保留退出码、停止原因与 `/tasks` 指引。
- 保留现有生命周期与 session 归属门控：已退出应用、或任务所属会话已不是当前会话时，不产生通知。
- 后台任务运行期错误继续使用 `record`；本次只改变“任务终态完成”通知。
- inline 后端继续按既有规则回退为 `record`：没有浮层出口时不新增可见结构，也不静默丢弃通知。
- 更新 `notice-delivery` 与 `background-bash-tasks` 的能力描述、测试和 TUI 架构文档。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `notice-delivery`: 通知分类中把“后台任务完成”从可追溯记录迁移到瞬时通知；增加后台任务完成不落盘的场景。
- `background-bash-tasks`: 完成通知改为结构化瞬时通知，明确等级、会话归属、即时投影、无 transcript 写入及 inline 回退行为；原“安全边界排队”场景改为“即时通知且不插入 transcript”场景。

## Impact

- 修改：`src/tools/background-bash/notice.ts`、`src/tools/background-bash/index.ts`、`src/app/create-app.ts`、`test/app/background-task-regressions.test.js`、`docs/tui-architecture.md`。
- 不修改：后台任务管理器、日志与状态文件、`/tasks`、notice emitter、通知浮层几何与计时、activity tick、provider 协议、会话 journal 格式。
- 行为影响：fullscreen 不再为后台任务完成追加 transcript 记录；`/resume` 后只能通过 `/tasks` 与任务文件查看终态。inline 仍保留完成记录。
