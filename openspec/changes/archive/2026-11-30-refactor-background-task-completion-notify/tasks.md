## 1. 结构化后台任务完成通知

- [x] 1.1 将 `formatBackgroundTaskNotice(view): string` 改为 `createBackgroundTaskNotice(view): TransientNotice`，保留命令净化、空白压缩和有界截断。
- [x] 1.2 按终态与退出码映射 `success` / `info` / `warning` / `error`，主行包含命令摘要与终态语义，说明包含退出码或停止原因及 `/tasks` 指引。
- [x] 1.3 更新 `src/tools/background-bash/index.ts` 的导出，移除旧的字符串 formatter 导出。

## 2. 组合根切换到瞬时通知

- [x] 2.1 在 `src/app/create-app.ts` 中把后台任务终态从 `notices.record(...)` 改为 `notices.notify(createBackgroundTaskNotice(view))`。
- [x] 2.2 保留 `lifecycle === 'stopped'` 与任务 session 归属门控，确保退出清理和旧会话迟到终态不产生通知。
- [x] 2.3 保持 `notifyBackgroundTaskRuntimeError()` 使用 `record`，不改变运行期错误通道。

## 3. 测试

- [x] 3.1 更新 `test/app/background-task-regressions.test.js`，覆盖 exit 0、非零退出、用户停止、非用户停止和 failed 的等级、主行、说明与 `/tasks` 指引。
- [x] 3.2 断言命令被压成单行、内部 task ID 不出现、文本有界且不包含 NUL/换行。
- [x] 3.3 运行针对性测试，确认瞬时通知不追加 transcript，inline 回退仍产生一条记录。

## 4. 文档与验证

- [x] 4.1 更新 `docs/tui-architecture.md` 的通知分类，把后台任务完成归入 `notify`，并说明 `/tasks` 承担可追溯终态。
- [x] 4.2 运行 `npm run typecheck`、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;` 和 `git diff --check`。
- [x] 4.3 运行 `openspec validate refactor-background-task-completion-notify --strict`，确认 spec 与实现一致。
- [ ] 4.4 真实终端手动验证 fullscreen 下任务完成卡片即时出现、modal 期间冻结、inline 回退为记录；当前非交互环境未执行。
