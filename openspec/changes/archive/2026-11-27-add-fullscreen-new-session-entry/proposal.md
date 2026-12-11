## Why

fullscreen 下要开一个新会话，目前只有两条路：输入 `/clear` 并确认一次，或者退出重进。会话切换浮层已经是「管理当前目录会话」的唯一入口，却只能切到历史会话，不能新建；而新建在语义上就是切换到一个尚未落盘的空会话，理应由同一个浮层提供。

## What Changes

- 会话切换浮层在列表顶部固定增加一行「＋ 新建会话」，与历史会话同处一份候选列表、同一套键盘与鼠标语义。
- 打开浮层时的默认焦点仍落在「当前」会话所在行；新建行不会抢走初始焦点，避免 Enter 误触。
- 提交新建行时关闭浮层并复用 `/clear` 的会话切换事务：停止离开会话的后台任务、清空 records 与排队消息、解绑 session 指针、回退全局模型默认、清空内存授权，并按空白会话整屏重建。
- 当前目录没有任何持久化会话时，浮层不再拒绝打开——新建行仍然可用，因此「没有可切换会话」这条拒绝提示与对应场景被移除。
- inline 后端保持原样：状态行不产出会话入口，新建会话仍只通过 `/clear` 完成。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `fullscreen-session-picker`: 列表内容增加固定的首行「新建会话」动作行；焦点初始化、提交语义、空列表行为与渲染层条目约束随之调整。

## Impact

- `src/app/modal/session-picker-controller.ts`：内部候选从纯会话行改为「动作行 + 会话行」的判别式行数组，新增 `onNewSession` 提交端口。
- `src/app/ui/fullscreen.ts`：`FullscreenUiOptions` 增加 `startNewSession` 并注入控制器。
- `src/app/create-app.ts`：新增组合根级 `startNewSession()`，复用 `commandHost.transcript` 的 `clear` 与 `stopSessionTasks`。
- 测试：`test/app/session-picker-controller.test.js`、`test/app/ui-mode-composition.test.js`、`test/app/main.test.js` 及其 fixture。
- 文档：`openspec/specs/fullscreen-session-picker/spec.md` 与 `docs/tui-architecture.md` 的浮层段落。
- 不影响：通用列表快照协议与浮层渲染器、模型/推理强度浮层、指针区域协议、inline 后端、命令层与持久化层。
