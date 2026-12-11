## Why

当前 echo-tui 把整个进程建模成"一个会话"：一份 composer、一份 transcript、一份响应锁、一份全屏会话视图。用户想同时推进多个任务时只能开多个终端，进程之间无法共享标签状态，完成后也得不到统一提示。fullscreen UI 已经具备整屏接管能力，session-tabs demo 也验证了标签栏交互；现在需要把"多标签"内化为 echo-tui 的正式能力，使一个进程等价于"多个终端里各开一个 echo-tui"。

## What Changes

- fullscreen 增加常驻标签栏：新建、切换、关闭、溢出列表与关闭确认全部通过鼠标完成，行为对齐 demo；v1 不做分屏，也不提供标签专用键盘快捷键。存在多个标签时标签栏优先保留，不因终端过小被省略。
- 标签栏与标签溢出列表属于 fullscreen 核心鼠标交互，不随 `ui.mouseInteractionEnabled` 关闭而消失；标签操作只依赖鼠标，既有键盘语义保持不变。
- 每个标签拥有独立的会话运行时：composer、transcript、响应锁、pending、审批/提问队列、命令面板、会话视图、通知与工作目录均隔离；同一进程可并发运行多个 agent turn 与工具调用。
- 每个标签拥有独立工作目录；`/cd` 只影响当前标签，不再依赖进程级 `process.chdir`。
- 非活动标签继续推进请求与工具执行，只更新自己的会话视图，不写终端；切回时整帧恢复草稿、滚动位置与流式进度。
- 非活动标签完成、失败或被中断时发送瞬时通知并标记未读；等待审批/提问时显示标签标记并通知一次。
- 同一个 session 只允许一个标签持有；任何 resume 入口命中已打开 session 时聚焦已有标签，不重复加载。
- 关闭标签确认后中断该标签的 assistant turn / shell、停止该会话后台任务；关闭最后一个标签时新建空标签而不是退出应用。
- 退出、配置刷新、自动更新门控、后台任务完成通知与终端清理统一按全进程多标签语义收敛。
- **行为变化**：fullscreen 单标签也显示标签栏，整屏页面让出标签栏一行；inline 后端保持单标签与既有行为不变。

## Capabilities

### New Capabilities
- `session-tabs`: 标签栏常驻与布局、标签集合与活动标签、鼠标交互与溢出列表、关闭确认、resume 去重、inline 单标签边界。
- `multi-session-runtime`: 标签级状态与工作目录隔离、并发 turn/工具执行、非活动标签视图、后台事件路由、完成通知、标签关闭与进程退出收尾。

### Modified Capabilities
- `app-context-state-container`: 从"每个 createApp 一个 AppContext"扩展为"每个标签一个 AppContext"，并把工作目录切换改为标签级。
- `fullscreen-render-mode`: 全屏帧新增标签栏行，明确单一绘制出口与非活动标签不写终端。
- `fullscreen-page-surfaces`: 整屏页面让出标签栏行，页面主体预算改为 `rows - 1`。
- `fullscreen-transcript-viewport`: 会话窗口高度扣除标签栏行，并增加标签级视图保留语义。
- `fullscreen-session-picker`: 会话切换事务增加"已由其他标签打开时聚焦该标签"的去重分支。
- `pointer-region-dispatch`: fullscreen 的标签栏与标签列表属于核心指针区域，鼠标报告不依赖 `ui.mouseInteractionEnabled`。
- `terminal-mouse-list-interaction`: 标签栏与标签列表区域在关闭 UI 鼠标交互时仍照常发布。
- `cd-command`: `/cd` 只改变当前标签的工作目录，并移除对 `process.chdir` 的依赖。
- `startup-auto-update`: 更新提示的空闲门控改为"所有标签都空闲"。
- `notice-delivery`: 可追溯通知与瞬时通知按标签归属，跨标签完成通知携带标签身份。
- `background-bash-tasks`: 共享任务管理器按 session 投递完成与故障事件到所属标签。

## Impact

- 受影响代码：`src/app/create-app.ts`（拆分外壳与会话运行时）、`src/app/state/app-context.ts`（多实例与标签级 cwd）、`src/render-fullscreen/app-renderer.ts` 与 `src/render-fullscreen/frame-layout.ts`（每标签视图与整帧合成）、`src/render-fullscreen/footer/*` 与 `src/render-fullscreen/pages/*`（标签栏行预算）、`src/app/ui/fullscreen.ts`（标签栏鼠标交互装配与指针 owner 注册）、`src/commands/cd-command-handler.ts` 与相关 cwd 消费者。
- 受影响测试：新增标签注册表、标签栏渲染、标签指针路由、并发事件路由、关闭/退出、cwd 隔离、resume 去重与页面预算测试；现有单标签 app / renderer 测试需要适配新装配边界。
- 兼容性：inline 后端、`--once` headless 路径与既有 slash command 行为保持；fullscreen 单标签布局发生一次性视觉变化；v1 不新增标签专用键盘快捷键，既有键位不变；不引入第三方依赖，不改变终端协议与既有鼠标/键盘语义（除新增标签栏鼠标区域）。
