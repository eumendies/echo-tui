## 1. 控制器与快照

- [x] 1.1 `src/app/modal/session-picker-controller.ts`：内部候选改为判别式行数组 `PickerRow = {kind: 'new'} | {kind: 'session', sessionId, title, updatedAt}`，`open()` 拼成「动作行 + 会话行」，`getSnapshot()` 按行序输出 `ListPopoverSnapshot`，动作行只给 `label`，不带 `meta` / `badge`
- [x] 1.2 焦点初始化整体后移一位：仍落在当前会话行，当前会话不在候选中时落在首个会话行（空候选时只能落在动作行）
- [x] 1.3 `commit()` 按行类型分派：动作行 `close()` + `onNewSession()`，会话行维持 `close()` + `onSwitch(sessionId)`；`activate(index)` 与滚轮共用同一份合法行数
- [x] 1.4 移除无候选时拒绝打开的分支与「当前目录没有可切换的会话」提示；`SessionPickerOptions` 新增 `onNewSession`

## 2. 装配与组合根

- [x] 2.1 `src/app/ui/fullscreen.ts`：`FullscreenUiOptions` 增加 `startNewSession: () => void`，注入控制器的 `onNewSession`
- [x] 2.2 `src/app/create-app.ts`：新增 `startNewSession()`——先取 `commandHost.transcript.getCurrentSessionId()`，再 `clear()`，最后 fire-and-forget `stopSessionTasks(leavingSessionId)`；把回调传入 fullscreen 装配

## 3. 测试

- [x] 3.1 `test/app/session-picker-controller.test.js`：快照断言补首行动作行；新增用例覆盖空候选仍可打开、动作行提交只调 `onNewSession`、`Home` 落动作行、动作行无 `meta` / `badge`、滚轮与 `End` 的边界
- [x] 3.2 `test/app/ui-mode-composition.test.js`：harness 补 `startNewSession` 并记录调用；点 `select index` 的断言按新下标更新；新增动作行提交路径断言
- [x] 3.3 `test/app/main.test.js` 与 `fixtures/main-session-picker-scenario.js`：新增「提交动作行 → 清空并停止离开会话任务」路径，核对既有「当前会话下移一行」的提交目标仍为 `session-b`

## 4. 文档与收尾

- [x] 4.1 `docs/tui-architecture.md`：浮层段落补充顶部动作行、默认焦点规则与新建事务复用 `/clear` 的说明
- [x] 4.2 `npm run typecheck`
- [x] 4.3 `npm test`
- [x] 4.4 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 4.5 `openspec validate add-fullscreen-new-session-entry --strict`
- [ ] 4.6 真实终端手工走查：打开浮层、`Home` 到动作行、Enter 新建后状态行标题与 `ctx` 段、旧会话仍可在同一浮层恢复、空目录只显示动作行、`Esc` 与普通输入透传
