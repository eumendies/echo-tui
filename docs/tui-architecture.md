# echo_tui TUI 架构

_面向实现和审阅的终端 TUI 说明。_

---

## Worker workspaces

内置 `worker` 子 Agent 在 Git 项目中自动使用独立 detached worktree，非 Git 项目保持共享 cwd 串行。成果留在工作区的文件里，工作区位于父项目的 `worker-workspaces/` 分区，不会自动集成。

生命周期、磁盘布局、Git 元数据写边界与手工清理流程见 [worker-workspaces.md](./worker-workspaces.md)。

## 模块架构

```mermaid
flowchart LR
    accTitle: Echo TUI module architecture
    accDescr: The diagram shows how the CLI entry, app orchestration, terminal, input, slash command runtime, render, MCP, and LLM agent modules connect in the TUI.

    npm_start["npm start"] --> tsc_build["tsc -> dist/"]
    tsc_build --> dist_bin["dist/bin/echo-tui.js"]
    package_bin["bin/echo-tui.ts (package bin shim)"] --> dist_cli["dist/src/cli/main.js"]
    dist_bin --> dist_cli
    dist_cli --> cli_main["src/cli/main.ts"]
    cli_main --> bootstrap["src/config/user-setup-bootstrap.ts"]
    cli_main --> app_main["src/app/main.ts"]
    app_main --> app_inline["src/app/inline/app.ts"]
    app_main --> app_fullscreen["src/app/fullscreen/app.ts"]
    app_inline --> app_session_runtime["src/app/session-runtime.ts"]
    app_fullscreen --> app_session_runtime
    app_inline --> ui_inline["src/app/inline/ui.ts"]
    app_fullscreen --> ui_fullscreen["src/app/fullscreen/ui.ts"]
    ui_inline --> coordinator_inline["src/app/inline/render-coordinator.ts"]
    ui_fullscreen --> coordinator_fullscreen["src/app/fullscreen/render-coordinator.ts"]
    coordinator_inline --> render_projection["src/app/render-projection.ts"]
    coordinator_fullscreen --> render_projection
    coordinator_inline --> app_renderer["src/render/app-renderer.ts"]
    coordinator_fullscreen --> fs_app_renderer["src/render-fullscreen/app-renderer.ts"]
    cli_main --> one_shot["src/cli/one-shot.ts"]
    app_session_runtime --> app_context["src/app/state/app-context.ts"]
    app_inline --> user_config_context["src/config/user-config-context.ts"]
    app_fullscreen --> user_config_context
    app_inline --> terminal_tty["src/terminal/tty.ts"]
    app_fullscreen --> terminal_tty
    app_session_runtime --> submission_controller["src/app/composer-submission-controller.ts"]
    app_inline --> input_controller["src/app/input-event-controller.ts"]
    app_fullscreen --> input_controller
    input_controller --> input_parser["src/input/key-parser.ts"]
    app_inline --> mcp_manager["src/mcp/manager.ts"]
    app_fullscreen --> mcp_manager
    app_inline --> hooks["src/hooks/*"]
    app_fullscreen --> hooks
    app_session_runtime --> turn_runner["src/app/assistant-turn-runner.ts"]
    submission_controller --> turn_runner
    input_controller --> submission_controller
    app_session_runtime --> bash_runner["src/tools/bash-command-runner.ts"]
    app_inline --> agent_loop["src/agent/loop-runtime/agent-loop-runtime.ts"]
    app_fullscreen --> agent_loop
    agent_loop --> agent_setup["src/agent/agent-setup.ts"]
    agent_setup --> openai_agent["src/agent/openai-responses/agent.ts"]
    agent_setup --> openai_chat_agent["src/agent/openai-chat/agent.ts"]
    agent_setup --> anthropic_agent["src/agent/anthropic/agent.ts"]
    agent_setup --> gemini_agent["src/agent/gemini/agent.ts"]
    agent_setup --> fake_agent["src/agent/fake/agent.ts"]
    agent_loop --> user_config_context
    user_config_context --> llm_config["src/config/llm-config.ts"]
    user_config_context --> app_settings["src/config/app-settings-config.ts"]
    user_config_context --> mcp_config["src/config/mcp-config.ts"]
    user_config_context --> hook_config["src/hooks/config.ts"]
    agent_loop --> system_prompt["src/agent/system-prompt.ts"]
    agent_loop --> agent_instructions["src/agent/agent-instructions.ts"]
    agent_loop --> tool_runtime["src/tools/*"]
    agent_loop --> subagent_runtime["src/agent/subagent/*"]
    subagent_runtime --> run_subagent_tool["src/tools/run-subagent-tool-handler.ts"]
    agent_loop -.lifecycle events.-> hooks
    agent_loop --> mcp_adapter["src/mcp/tool-adapter.ts"]
    mcp_adapter --> mcp_manager
    app_session_runtime --> subagent_view["src/app/ui-controller/subagent-view-controller.ts"]
    render_projection --> subagent_view
    app_session_runtime --> file_picker["src/app/ui-controller/file-picker-controller.ts"]
    app_context --> slash_suggestion["src/app/state/slash-suggestion-context.ts"]
    app_context --> change_history["src/app/state/change-history-context.ts"]
    app_context --> subagent_context["src/app/state/subagent-run-context.ts"]
    app_session_runtime --> tool_approval["src/app/ui-controller/tool-approval-prompt.ts"]
    app_session_runtime --> user_question["src/app/ui-controller/user-question-prompt.ts"]
    app_inline --> auto_update["src/app/ui-controller/auto-update-controller.ts"]
    app_fullscreen --> auto_update
    app_inline --> update_modules["src/update/*"]
    app_fullscreen --> update_modules
    app_context --> composer["src/input/composer.ts"]
    app_context --> transcript_store["src/persistence/transcript-store.ts"]
    app_inline --> usage_store["src/persistence/usage-store.ts"]
    app_fullscreen --> usage_store
    one_shot --> mcp_manager
    one_shot --> hooks
    one_shot --> usage_store
    one_shot --> agent_loop
    one_shot --> user_config_context
    app_session_runtime --> command_runtime["src/app/command/command-runtime.ts"]
    app_session_runtime --> command_host["src/app/command/command-host.ts"]
    command_runtime --> slash_resolver["src/commands/resolve-slash-command.ts"]
    command_host --> command_ports["src/app/command/*-command-port*.ts"]
    command_ports --> app_context
    slash_resolver --> handlers["src/commands/*-command-handler.ts"]
    slash_resolver --> workflow_handlers["src/commands/agent-workflows/*"]
    handlers --> command_host
    command_ports --> skill_manager["src/skills/skill-manager.ts"]
    tool_runtime --> risk_classifier["src/tools/tool-risk-classifier.ts"]
    tool_runtime --> ask_questions_tool["src/tools/ask-user-questions-tool-handler.ts"]
    tool_runtime --> use_skill_tool["src/tools/use-skill-tool-handler.ts"]
    tool_runtime --> skill_manager
    skill_manager --> skill_registry["src/skills/skill-registry.ts"]
    skill_manager --> skill_state["src/skills/skill-state.ts"]
    ask_questions_tool -.UI request.-> user_question
    risk_classifier -.approval request.-> tool_approval
    app_renderer --> footer["src/render/footer.ts"]
    app_renderer --> blocks_banner["src/render/blocks/banner-renderer.ts"]
    app_renderer --> transcript_renderer["src/render/transcript-renderer.ts"]
    app_renderer --> streaming_live["src/render/live/streaming-renderer.ts"]
    app_renderer --> shell_live["src/render/live/shell-renderer.ts"]
    transcript_renderer --> subagent_renderer["src/render/subagent-renderer.ts"]
    transcript_renderer --> blocks_message["src/render/blocks/message-renderer.ts"]
    streaming_live --> blocks_message
    streaming_live --> blocks_streaming["src/render/blocks/streaming-text.ts"]
    shell_live --> blocks_message
    footer --> blocks_pending["src/render/blocks/pending-preview-renderer.ts"]
    blocks_message --> blocks_symbol["src/render/blocks/symbol-message-renderer.ts"]
    blocks_pending --> blocks_symbol
    blocks_pending --> blocks_message
    blocks_banner --> blocks_symbol
    subagent_renderer --> blocks_symbol
    footer --> command_surfaces["src/render/footer/*"]
    blocks_message --> markdown["src/render/markdown.ts"]
    blocks_streaming --> markdown
    blocks_pending --> markdown
    markdown --> syntax["src/render/syntax-highlight.ts"]
    markdown --> markdown_inline["src/render/markdown-inline.ts"]
    markdown --> markdown_table["src/render/markdown-table.ts"]
    footer --> colors["src/render/colors.ts"]
    blocks_message --> colors
    blocks_banner --> colors
    colors --> theme_config["src/config/theme-config.ts"]
    footer --> ansi["src/terminal/ansi.ts"]
    terminal_tty --> ansi
```

`npm start` 通过 `tsc` 生成 `dist/`，再运行 `dist/bin/echo-tui.js`；编译产物使用 CommonJS。`package.json#bin` 指向 `bin/echo-tui.ts`，对应编译产物解析并加载 `dist/src/cli/main.js`；未生成 `dist/` 时给出明确 build 提示并退出。`src/cli/main.ts` 是普通命令行入口：解析 `--help` / `--version` / `--once`，有效启动前执行用户目录初始化（`bootstrapEchoUserSetup`）；无参数时调用 `src/app/main.ts` 的 `run()` 进入 TUI raw mode，`--once` 则交给不创建 terminal、renderer 或 stdin listener 的 `src/cli/one-shot.ts`。`src/types/` 中的纯 TypeScript 文件描述 input、composer、transcript、command、render、app、agent、tool、diff、change-history、mcp 和 skill 的跨层协议。

`src/app/main.ts` 是 TUI 入口：创建进程级依赖（用户配置、MCP、debug、usage、hooks、observation）并启动 app。创建进程级依赖后**按有效渲染模式分派到两个互不引用的 app 外壳**：`src/app/inline/app.ts`（单标签、就地追加）与 `src/app/fullscreen/app.ts`（多标签、整帧接管）。分派早于终端初始化，因为有效模式同时决定是否进入 alternate screen；分派之后两条路径不再共享装配代码，改一侧不需要看另一侧的约束。两个外壳各自独占 terminal、stdin/stdout、共享 store、后台任务管理器、MCP、hooks、observation、配置监听、activity timer、指针路由与退出收尾；fullscreen 外壳额外持有唯一整帧绘制器、标签注册表与标签栏交互。`src/app/session-runtime.ts` 是**唯一一份**会话运行时：按会话装配 `AppContext` 与全部会话级控制器，外壳为每个标签创建一个（inline 只有一个）。运行时不含任何后端判别，也不再持有 renderer：它只推动时机（首帧、重绘、resize、收尾），`ui` 返回的绘制入口（协调器）就是这些时机本身；实际怎么画、surface 预算、命令覆盖与后端专属交互都由外壳注入，标签快照与视图可见性只进入 fullscreen 自己的协调器。会话级状态不进入外壳，外壳只在这些运行时的公开入口上推动首帧、重绘与收尾。两个外壳之间允许重复的只有装配顺序（终端初始化与收尾、activity tick、配置与 MCP 广播、输入接线）：会话领域逻辑只有一份，判断标准是「这段代码是不是会话领域逻辑」，而不是行数。三条路由都指向活动标签：输入控制器按 `ports()` 现读活动端口，指针注册表只挂载活动标签的 owner，绘制器只接受活动视图的帧；非活动标签的流式与后台回调推进自身视图状态；新产生的瞬时通知由 fullscreen 外壳另行投递到活动标签。`AppContext` 创建并以只读引用公开 `ComposerContext`、`TranscriptContext`、`ModelContext`、`TurnContext`、`RenderContext`、`ChangeHistoryContext`、`ConversationReferenceContext`、`PendingMessageContext` 和 `SubagentRunContext`，内部持有 `SlashSuggestionContext` 以及 interaction mode、context usage、MCP bootstrap 状态等进程级标量状态。调用方直接使用状态所属的子 context；`AppContext` 负责派生 render/agent 组合状态，并协调 session 加载与清空、change checkpoint、undo、user/assistant turn 等跨 context 事务。`SubagentRunContext` 以 runId 为键保存每个并发子 Agent 的 run identity、阶段、草稿、内部工具摘要、并行标记和耗时锚点，稳定过程仍由主 transcript 持有，且不会覆盖父 `TurnContext` 的 pending tool。`ToolApprovalPrompt`、`UserQuestionPrompt`、`FilePickerController`、`SubagentViewController` 与启动更新一起位于 `src/app/ui-controller/`，两种模式都使用这些共享控制器。status line 浮层、context 用量卡、会话切换浮层和瞬时通知均只由 fullscreen 装配（`src/app/fullscreen/ui.ts`）创建，统一位于 `src/app/fullscreen/ui-controller/`；通知虽然不参与输入仲裁，也按实际消费范围归入该目录。context 用量卡是第三类浮层快照（`kind: 'context-usage'`）：通栏接管焦点、只读、没有选项与滚轮，整卡与遮罩共用同一个关闭语义，内容每帧从当前 provider usage 读取，usage 失效即停止投影。瞬时通知不走 modal：`src/app/fullscreen/ui-controller/notice-popover-controller.ts` 只持有单槽与剩余时长，`src/app/notice-emitter.ts` 把本地反馈分成可追溯记录与瞬时通知两条通道。这些控制器直接遵循 `UiController`：提供稳定身份与 `getView()` 候选快照，按真实能力提供键盘、指针和滚轮处理；共享阻塞式提示直接声明 modal 分类。共享提示、子 Agent 窗口与 fullscreen 会话浮层直接接入输入链，通知不接管键盘。`AppContext` 与 `render-coordinator` 只看到审批的结构化窄端口。启动更新流程由 app 层 `AutoUpdateController` 承载。composer、transcript records、session 指针、response lock、assistant pending、单槽待发送消息、working spinner、输入历史、slash suggestion、change history、status line 和 previous terminal size 由对应 context 或 render state 持有；boxed composer 的 placeholder 只在 render 层生成。两个外壳各自显式装配 terminal、共享 stores、更新控制器与指针路由；`session-runtime.ts` 显式装配 command runtime、agent runtime 和三个粗粒度 controller；renderer、surface 预算、命令覆盖、专属交互与收尾显示由 `src/app/inline/ui.ts` 或 `src/app/fullscreen/ui.ts` 的模式装配提供，并保留 render/append、shell execution、assistant interruption、MCP/config lifecycle、resize、start、exit，以及 `AutoUpdateController` 的检查/更新/持久化端口装配。`ComposerSubmissionController` 负责 composer 消费、pending dispatch 以及 command/skill/shell/file mention/reference 提交路由；它只把最终 `AssistantTurnSubmission` 交回 main 装配的真实运行边界。`InputEventController` 持有 stateful key parser，按固定优先级协调 modal、subagent 会话窗口、local surface、快捷键、composer 和 Esc/Submit/Exit 动作。普通 assistant turn 与子 Agent callback 到状态的翻译由 `src/app/assistant-turn-runner.ts` 承载。普通状态变化统一调用 `app-renderer.render`，该入口先按需提交流式稳定前缀再重绘 footer；transcript append 与 destructive replay 继续使用各自的显式入口。slash command session 和会话内事件分发由 `src/app/command/command-runtime.ts` 承载；`src/app/command/command-host.ts` 在组合根装配领域 command ports。

每个 TUI 实例只有一个 `UserConfigContext`，由 `main.ts` 的 `run()` 创建并注入 `createApp`。Context 对 `~/.echo/config.json` 的一次读取和 JSON 解析形成不可变 revision snapshot；App settings、LLM/provider、tool runtime、MCP、hooks 和配置草稿 selector 都从该 snapshot 工作，不再各自访问文件。`ModelContext` 只接收模型目录与 runtime resolver port，不拥有磁盘边界；agent runtime 和 `McpManager` 同样要求显式注入配置 port。TUI watcher 检测到语义变化后发布一个带领域 change set 的新 revision；外壳的订阅者把变更交给会话运行时，由后者应用 App/Model snapshot、清理失效 usage 并回报该走 footer 还是 destructive redraw。MCP 和 hooks 保持显式 reload 边界，不因外部 watcher 变化自动执行进程 reload。除 TUI 与 headless composition root 外，生产模块不得自行创建 `UserConfigContext`。

slash runtime 通过三类稳定边界协调本地命令：

- resolver：决定提交文本是否命中某个 slash handler
- command runtime：启动 handler、保存 command session，并分发活跃会话事件
- command host：向 handler 暴露受控 app 能力，避免 handler 直接依赖 `AppContext` 或 renderer

## 核心运行时概念

| 概念 | 含义 | 实现位置 |
| --- | --- | --- |
| CLI 入口 | 普通命令行入口。解析 `--help` / `--version` / `--once`，有效启动时执行用户目录初始化；无参数进入 TUI，`--once` 进入 headless runner；bin shim 只负责定位编译产物 | `src/cli/main.ts`、`src/cli/one-shot.ts`、`bin/echo-tui.ts` |
| 用户目录初始化 | 首次启动 bootstrap，只在缺失时创建 `~/.echo/config.json`（预置内置 fake agent provider/model）和内置 `echo-tui-setup` skill，不覆盖已有内容 | `src/config/user-setup-bootstrap.ts` |
| 用户配置上下文 | 每个 TUI/headless 实例集中读取 `~/.echo/config.json`，以稳定语义 fingerprint 去重并发布不可变 revision；同一 revision 的 runtime selector 返回冻结值，配置草稿返回隔离副本。writer 总是基于磁盘最新根做领域增量修改和原子 rename，成功后同步安装 revision；后续 watcher 的相同内容事件不会重复通知或重做副作用 | `src/config/user-config-context.ts` |
| interaction mode | 当前进程内的交互模式，含 `normal`、`plan`、`shell`、`shell-local`。Tab 在四者间循环，`/mode` 也可切换；normal/plan 的模型可见切换只包装到切换后首条 user record，plan 同时影响工具风险边界并在下一次 default 工具策略运行派生运行级 `read-only` 沙箱收紧，shell/shell-local 把输入作为本地 bash 命令执行 | `src/app/state/app-context.ts`、`src/types/agent.ts` |
| composer submission controller | 消费 live composer，保护 pending 单槽 claim/dispatch 锁，并依次执行 command、shell、file mention、conversation reference 和 assistant submission 路由；不拥有 agent、renderer 或 shell 进程生命周期 | `src/app/composer-submission-controller.ts` |
| input event controller | 持有跨 stdin chunk 的 key parser，按固定优先级分发 modal、subagent 会话窗口、command/local surface、快捷键、composer、Esc、Submit 和 Exit；业务收尾通过 main 装配的必填 action 调用 | `src/app/input-event-controller.ts` |
| startup update check | TUI 首帧渲染后异步查询 npm registry 的 `@eumendies/echo-tui` latest 版本并与当前版本比较；源码运行、npx 缓存与关闭开关直接跳过，失败静默降级，成功检查按 24h TTL 缓存到 `~/.echo/update-state.json`。`AutoUpdateController` 承载检查结果、呈现等待与提示状态机，由既有 activity timer 的 tick 驱动、以最低优先级 modal 承载「更新可用」choice surface（立即更新 / 稍后提醒 / 忽略此版本；inline 为圆角卡片，fullscreen 为全宽贴底 surface）；`main.ts` 只注入检查/更新/持久化端口与空闲门控闭包。「立即更新」先完成终端收尾，再由 `src/update/update-runner.ts` 前台执行 `npm install -g @eumendies/echo-tui@latest` 并重启新版本，npm 失败时以当前版本重启；重启前写入状态文件短窗口标记，避免重启进程立即重复提示 | `src/update/*`、`src/app/ui-controller/auto-update-controller.ts`、`src/app/inline/app.ts`、`src/app/fullscreen/app.ts` |
| slash resolver | 统一的 slash 路由入口。对一段已提交文本按顺序询问 handlers 的 `match()`，命中后直接返回该 handler；未命中则返回 `null` 并回退为普通消息或 shell 命令 | `src/commands/resolve-slash-command.ts` |
| slash handler | 每个本地命令的实例协议对象。至少实现 `match(text)` 和 `start(text, host)`，并暴露用户可见 `name` / `description` 供 slash 提示；交互式命令额外实现 `handleEvent(session, event, host)`。handler 只通过 `CommandHost` 调用受控 app 能力 | `src/commands/*-command-handler.ts` |
| agent workflow | `/init` 和 `/review` 内置工作流。handler 把固定 prompt 通过 `submit_user_message` 交回普通用户消息流程，plan 模式下提交时自动切回 normal；definition 可声明运行级 `toolPolicy` 与 `sandboxModeOverride`，`/review` 据此启用只读边界（写工具、未声明只读的 MCP 工具、非只读子代理 fail-closed，沙箱收紧为 read-only）并追加说明边界已启用的本地 notice；后续走正常 agent lifecycle | `src/commands/agent-workflows/*` |
| slash suggestion context | 普通 composer 输入态的 slash 提示状态，分两段：首个空白之前的命令名阶段按 handler 元数据、enabled skill 与 MCP prompt 命令匹配；之后的参数阶段交给该命令自己声明的参数候选函数（`/cd` 列目录、`/mode` 列枚举），核心层不认识任何具体命令。候选拿到的能力与命令执行时同源（`CommandHost.workspace`），不另造一套注入通道；`~` 与相对路径的解析也只有一个实现（`workspace.resolvePath`），执行层拒绝的写法不会出现在候选里。两个阶段共用同一份选中项、渲染状态与 Up/Down 导航；Tab 补全并消费事件，Enter 只在「命令名阶段」或「参数尚未完整」时改写输入。候选自带完整命令文本，补全保留用户写下的 `~` 与相对路径形式。目录枚举由 `workspace` 端口缓存，渲染高频求值不会变成高频 I/O。不启动 command session | `src/app/state/slash-suggestion-context.ts`、`src/app/command/workspace-command-port.ts` |
| active command session | command runtime 显式持有的当前活跃命令会话。表达“某个交互式命令正在接管 footer，并优先消费后续事件” | `src/app/command/command-runtime.ts` |
| command surface | 渲染层可见的统一 surface 视图模型。renderer 只识别 `info` / `select` / `resume` / `skills` / `prompts` / `mcp` / `memory` / `hooks` / `scale` / `choice` / `confirm` / `config` / `context` / `usage` / `status` / `copy` / `file_picker` / `diff` 等 surface kind，不识别具体命令、工具授权、用户问题或文件选择来源。协议按命令域拆分在 `src/types/command/` 下，`index.ts` 只做聚合导出；choice 的呈现形态由后端决定：inline 使用圆角 card，fullscreen 使用全宽贴底 surface（`question-surface`、`permission-surface` 或默认 surface） | `src/types/command/`、`src/render/footer/*`、`src/render-fullscreen/footer/choice-surface/*` |
| command host | command handler 可用的受控 app 协议。app 组合根通过领域 command port factory 装配 transcript、clipboard、model、config、skills、prompts、mcp、memory、hooks、mode、theme、context、status、usage、diff、undo、assistant、ui；runtime 把 session open/update/close/getActive 组合进同一个 host。composer 消费统一由 `submitComposer()` 完成，不暴露给 handler | `src/app/command/command-host.ts`、`src/app/command/*-command-port*.ts`、`src/app/command/command-runtime.ts` |
| tool approval prompt | agent 请求写文件、高风险 shell 或需授权 MCP 工具前的授权状态。会话缓存优先；`manual` 直接投影 `choice` surface（fullscreen 声明 `permission-surface` 变体，inline 仍为默认 card；工作目录取审批请求携带的实际执行目录，`i` 打开只读全文阅读模式），`auto` 在缓存未命中时由单回合 resolver 调用独立 reviewer。Reviewer 使用指定 profile、带信任分区的有界用户请求与动作投影、无工具 provider 和 `reasoningEffort: none` 判断，仅精确 `yes` 产生一次性允许，其余结果回退同一人工 surface。支持 Allow once、Allow tool/session、Allow command/session、Allow all/session、Deny 和 Tell model what to do；bash 只按完全相同 command 文本复用授权。主 Agent和子 Agent共享同一缓存与审批流程；子 Agent origin只用于 surface标题和迟到请求隔离，不改变授权选项或缓存命中；并发子 Agent 审批请求按 FIFO 排队逐个呈现，活跃请求决议后自动提升下一个排队请求，父 turn 中断时活跃与排队请求统一以 interrupted 收尾 | `src/app/ui-controller/tool-approval-prompt.ts`、`src/app/tool-approval/`、`src/tools/tool-risk-classifier.ts` |
| user question prompt | `ask_user_questions` tool 的阻塞式用户问题状态。逐题投影为 `choice` surface，支持预设选项、Other inline 输入和 Esc 取消，最终构造 tool result 交回 agent continuation | `src/app/ui-controller/user-question-prompt.ts`、`src/tools/ask-user-questions-tool-handler.ts` |
| file picker controller | composer 内 `@` 文件选择器的 transient 状态。展示当前目录直接子项、查询过滤、文本/代码预览，支持方向键移动、进入/返回目录、Space 多选、Enter 插入 mention，复用 read_files 的资源分类 | `src/app/ui-controller/file-picker-controller.ts`、`src/input/file-mentions.ts` |
| pending message context | active assistant turn 期间保存一条排队原文或准备中的引导消息，共用有界槽位。`submitComposer()` 在接受 Enter 时统一记录输入历史并清空 composer，pending 自动处理和 turn/command handler 不再修改后来输入的 live 草稿；响应期间输入的 `/reference` 会排队为 command 文本，当前实现不让 pending 携带引用附件。卡片属于有界 footer input surface，第一次 Esc 只移除待发送消息；状态不持久化 | `src/app/state/pending-message-context.ts`、`src/app/composer-submission-controller.ts`、`src/render/footer/composer-surface.ts` |
| status line | 普通输入 footer 底部的一行 segmented 状态。左侧展示当前 session 内存模型、有效推理等级和项目名，右侧展示最近一次真实 provider context usage 与输入/工作模式；可选段（模型、推理强度、会话标题、目录、context usage、`TOOLS all`、输出速率）由 `ui.statusLine` 逐项控制显隐，运行模式段与中断提示不可关闭；输出速率把 provider 流增量（正文、reasoning、工具参数分片）本地估算为最近 3 秒的每秒 token 数，渲染在左侧末尾（`dir` 之后）以吸收宽度变化，工具本地执行期间为 `0 t/s`，只在活跃 assistant turn 内出现；普通 redraw/render path 只读 `ModelContext` 缓存。`/model`、`/effort` 立即刷新该缓存并清除旧 usage；sidecar 同步只是静默恢复优化，失败不改变 status line 或阻断请求。`/config` 或 watcher 只刷新全局 catalog/default，当前 profile 仍有效时保持 session 选择，profile 被删除时回退全局默认并清理旧 usage。显式 slash skill 在 active assistant turn 内按字段覆盖 session 展示为 `<model> (SKILL override)`，完成、失败或中断后恢复 session 状态；无效 skill profile 回退 session model。全屏下模型段、推理强度段、会话标题段与 `ctx` 段是可点控件（分别打开模型列表、推理强度列表、会话切换浮层与 context 用量卡）；command/approval/user-question/file-picker surface 会替换普通输入区域 | `src/render/footer.ts`、`src/types/render.ts`、`src/app/state/model-context.ts`、`src/app/state/turn-context.ts` |
| transcript store | 按 cwd hash 分区的本地 append-only JSONL session journal。默认根目录是 `~/.echo/echo_tui/`；每个 session 以 `session_start` 首行建立身份，随后逐行追加 records、compaction、todo 和 `/undo` / `/diff` 共用的 change history 操作。`/cd` 跨分区迁移时只改写首行 `session_start` 的 cwd，其余行按原字节搬运（subagent 记录里的工作目录是历史事实，不改写），迁移先原地改写首行、再用一次 rename 把文件搬到目标分区（同一文件系统内原子），随后同步两侧 index 摘要。change history 以**增量**操作持久化：一轮 loop 结束只追加本轮新增的 `push_change_checkpoint`，`/undo` 成功追加本轮 `pop_change_checkpoint`，需要传递未追踪提示时额外以 pop + push 替换剩余栈顶，单次写入量由本次新增、移除或更新的 checkpoint 决定、不随栈深增长；`set_change_history` 保留整份替换语义，只用于失效边界重置与 `/fork` 的自包含快照。schemaVersion 仍为 1，新版本可读全部历史 journal；但**反向不保证安全**：旧版本遇到末尾恰好一行无法识别的操作时，会把它当作中断写入残留、在恢复时重写文件并丢弃该行，末尾有 ≥2 行时判定 session 不可恢复且不改写文件。子 Agent 的 start、稳定文本、内部工具和终态继续使用普通 `append_records` 增量落盘；预览把连续同 run 过程压成单条摘要。同目录 `{session-id}.settings.json` sidecar 原子覆盖当前 model profile ID 和可选 effort override，不保存 profile 定义或历史值；孤立 sidecar 不进入 session 枚举。journal 重放校验 envelope、record role 和下游依赖的关键身份字段，包括 subagent run/parent call identity 与事件结构，但保留未知扩展字段；display metadata 等可选 payload 由消费端自行校验。重放忽略末尾未完成写入，真正恢复 session 时会原子移除无效尾部后再允许续写，但拒绝中间损坏；读取按行分块进行，正常恢复不构造整文件副本，修复文本只在需要时按规范化规则重建；不保存 composer、pending、command session 或输入历史 | `src/persistence/transcript-store.ts`、`src/persistence/transcript-journal.ts`、`src/persistence/session-model-settings-store.ts` |
| tool result offloading | 支持大结果的工具把完整已采集文本写入 `~/.echo/echo_tui/projects/<cwd-hash>/tool-results/`，文件先写临时路径再原子落位，单 artifact 默认硬上限 8 MiB。transcript、provider 和 renderer 只接收 bounded preview 与单一 `[tool result truncated: <absolute-path>]` marker；Bash/shell 保留尾部并把 marker 放在输出前，Web Fetch、PDF 已提取文本和 MCP 保留开头并把 marker 放在结果后。PDF 在 `read_files` 最终格式化边界使用独立的 65,536-byte 默认阈值落盘，artifact 保留路径、页数、提取状态和完整已提取文本；普通 `read_files` 结果仍使用 256,000-byte 默认总输出上限，源 PDF 大小与提取内容硬上限保持不变。文件可由现有 `read_files` / `grep` 回读，不写工作区；写入失败退回无路径的既有 bounded 截断。offloading 不取消网络 body、PDF 提取、进程输出、timeout、取消或搜索数量边界；第一版不自动 GC，避免删除历史 transcript 仍引用的文件 | `src/tools/tool-result-offloading.ts`、`src/tools/bash-command-runner.ts`、`src/tools/read-files/tool-handler.ts` |
| usage store | 独立于 transcript 的 append-only JSONL token 用量账本，默认位于用户级 `usage/` 分区，按月份写入并按本地日期聚合；只保存 provider/model/mode/cwd hash 和 token 统计，不保存 prompt、响应文本、工具参数或凭据 | `src/persistence/usage-store.ts`、`src/types/usage.ts` |
| change history context | assistant loop 的 change checkpoint 栈，记录受控文件 snapshot 快照和 `pending` / `created` / `updated` 写入状态；同一份 history 同时服务 `/undo` 回退和 `/diff` fallback。未知 bash 仅设置本轮 `untrackedReason`，允许有限恢复；生效只读沙箱内的命令不设置该标记。快照失败或新轮与活动写任务重叠才使 checkpoint 失效。受控编辑记录前后指纹，并为符号链接绑定目标身份，非 UTF-8 基线使用原始字节快照。`finalizeCheckpoint()` 返回本次栈改动的增量（`push` 或失效边界的 `reset`，无改动返回 `null`），由 `TranscriptContext` 应用到镜像栈并记为待写操作；`invalidate()` 与 `markLastUsed()` 不直接产生增量，分别由随后的 finalize 与 `/undo` 的回退 batch 表达 | `src/app/state/change-history-context.ts` |
| LLM config | 从当前用户配置 revision 解析必填 `llm.providers`、`llm.models`、可选 `llm.selectedModel` / `contextWindow` / `reasoning` 配置；`llm.selectedModel` 与 profile effort 是新 session 默认值，交互式当前值由 session sidecar 持有。model profile 通过 `provider` 引用 provider profile，provider profile 通过 `preset` 引用内置 provider preset catalog，解析层把有效选择归一化为单个运行时 `{agentType, apiKey, baseURL, codexOAuth, headers, model, reasoningEffort, reasoningSummary, contextWindow, tools}` 配置；单次运行可传入 model/effort override，不写回全局配置。用户配置不暴露 `agentType`，协议类型由 preset 后台解析；`openai-codex-oauth` preset 不要求 `apiKey`，只记录可选 `codexAuthFile`，运行时按 `codexAuthFile` → `CODEX_HOME/auth.json` → `~/.codex/auth.json` 读取既有 Codex OAuth cache；context window 按用户配置 → 内置模型映射 → 默认窗口三级回退 | `src/config/user-config-context.ts`、`src/config/llm-config.ts`、`src/config/provider-presets.ts`、`src/config/codex-oauth.ts` |
| App settings | 当前用户配置 revision 的 `instructions.fileName`、压缩阈值、tool runtime 和 UI/审批设置由 snapshot selector 逐字段归一化并在 revision 内缓存。`AppContext` 只保留上次已应用 snapshot 引用用于分类重绘与 usage 失效副作用；render、提交准备和 assistant turn 直接读取当前或本回合固定 snapshot，不保存第二份完整 settings。外部编辑经 watcher 的短延迟发布，已启动 turn 固定旧 revision，下一 turn 才使用新模型、reasoning、tools 和 App runtime settings；reasoning 显示开关与 inline 的历史重绘预算则即时刷新投影，不重启 turn。malformed 配置会安装可诊断的无效 source state，而非混用上一个有效 revision；显示设置不删除 journal/provider 事实 | `src/config/user-config-context.ts`、`src/config/app-settings-config.ts`、`src/app/state/app-context.ts` |
| MCP manager | 启动期从共享配置 snapshot 初始化 enabled MCP servers，单 server 失败只记录脱敏诊断；以 `mcp__<server>__<tool>` 命名空间暴露工具、按名调用、支持重载与关闭。对声明 `resources` capability 的 server，启动期同时按分页与条目上限拉取并缓存资源与模板目录，暴露 `listResources`/`listResourceTemplates`/`readResource`；资源端点失败只降级为空目录并记录脱敏诊断，不影响工具能力。声明 `prompts` capability 的 server 同样在启动期缓存有界 prompt 目录，并在 `notifications/prompts/list_changed` 后原地刷新（不重连、不中断运行），暴露 `listPrompts`/`getPrompt`。没有 server 级审批开关：审批边界只由工具 `annotations.readOnlyHint` 归一出的事实决定——声明只读的工具免审批，hint 缺失或为 false 时一律进入审批；同一事实也提供只读运行的 MCP 准入判定。`/mcp` 保存后消费 writer 已安装的 revision 并显式 reload 一次；外部 watcher 变化只更新 Context，不隐式关闭或连接 MCP 进程 | `src/mcp/manager.ts`、`src/mcp/client.ts`、`src/config/mcp-config.ts` |
| 用户 memory | 用户通过 `/memory` 显式维护的全局持久背景，存储于 `~/.echo/memories.json`；`/memory` 是其唯一的读取和修改入口，支持新增、编辑、Space 启停和确认删除。每轮真实 provider 请求重新读取并 transient 注入已启用项，绝不写入 transcript、session 或 compaction；内容会发送给 provider，不能当作秘密存储 | `src/memory/memory-store.ts`、`src/commands/memory-command-handler.ts` |
| Agent memory | 与 user memory 分离存储于 `~/.echo/agent-memory/`，索引记录 global/project scope、catalog 名称、描述和启停状态，items 按 catalog id 分文件保存并各自记录启停状态。每轮 provider request 在预算内展开 enabled items，超限时仅注入 catalog 名称与描述并引导按需加载内置 `agent-memory` skill。该 skill 随 npm 包发布，通过固定 CommonJS 脚本复用 store 执行读取和 mutation；add 默认 project，read 返回实际 scope，update/remove 要求显式 scope，disabled catalog 拒绝脚本 mutation。脚本不向 provider 常驻暴露专属 memory tools，也不增加专属审批，且精确的包内脚本命令不会使 workspace change history 失效；`/memory` 继续提供 user memory 及 agent scope/catalog/item 的启停和人工纠错入口 | `src/memory/agent-memory-store.ts`、`src/skills/builtin/agent-memory/` |
| agent loop runtime | provider-neutral 的真实 agent 编排层位于同一 `loop-runtime` 包，但主 Agent 与子 Agent使用独立业务入口。主 runtime 在 assistant turn 启动时捕获配置 snapshot，再从同一 revision 解析 provider、reasoning、完整 tool registry、context window、压缩阈值、指令文件名和 skill catalog 预算，并负责 Todo、用户提问、MCP、普通审批、主 transcript callback和 `run_subagent` Port。每个主运行从内置定义、用户级 `~/.echo/agents/*.md` 和项目级 `.echo/agents/*.md` 生成一次冻结 catalog，并按用户全局 version 3 `agents.settings.json` 的名称启停映射过滤，缺省开启；全局配置异常关闭全部委派，模型策略异常沿用完整父策略继承及有界诊断；项目同名定义优先，内置名称不可覆盖，严格 manifest 只能在 readonly/general 能力上限内收窄本地工具及 MCP。自定义 manifest 可严格引用同一 snapshot 的 model profile，并以 inherit/default/固定值表达 effort；失效引用不会宽松回退。内置 Explorer/Worker 的非安全 model/effort/Skills override 来自用户级或项目级 `agents.settings.json`，项目条目整体遮蔽用户条目且不能改变内置 prompt、工具或执行策略。schema、执行解析和 debug 诊断共享该快照，目录缺失按空目录处理，运行中修改下次运行才生效。每次已接受的委派都由 factory 创建新的 subagent runtime；子入口拥有自己的 continuation loop、工具策略、hook和专属 callback协议，复用父 revision、cwd、项目指令、memory和未裁剪的 Skill snapshot，但只从委派任务开始。子运行在最终模型解析后按定义三态 Skill 策略（缺省=全部 enabled；显式空=不加载任何 Skill；非空 allowlist=仅列出的 enabled Skill，stale 名称保留展示但不进入 catalog）从同源 snapshot 创建子运行专属 scoped Skill registry，并按子模型 context window 重新计算 catalog 提示预算；并行与连续委派共享不可变父 snapshot但隔离 registry、已加载正文和 provider continuation，无 use_skill 工具的 Agent 注册空 registry。Skill allowlist 只收窄 use_skill 可见范围，不改变工具、MCP、审批、plan/headless 与递归委派边界，也不是文件路径保密边界——读取工具和 Bash 仍可访问磁盘上的 Skill 文件。内置 Explorer 与自定义 readonly 在 default 父 run 下使用只读策略、MCP禁用和未知 Bash 人工升级；父 run 声明 readonly 时子运行继承同一 fail-closed 只读边界与沙箱收紧（生效只读沙箱下任意 Bash 交内核边界，否则仅严格 allowlist 与直接拒绝），MCP 只读工具名称集合在 run 启动时由 manager 工具目录固定（仅 `readOnlyHint` 工具），普通审批与只读运行准入共用，运行中不重新读取；内置 Worker 与自定义 general 使用通用策略、独立Todo、声明后的工具目录及可选共享MCP，并继承父normal/plan和headless策略：plan 父运行派生的 `read-only` 收紧经委派端口下传，Worker 用同一 resolver 重算 bash 分层，两分支表现与主 Agent 一致。父子不共享业务 loop、runtime实例、provider continuation、record region、compaction、Todo或registry；只共享 provider context、usage调试投影等无角色纯函数和进程级服务 | `src/agent/loop-runtime/agent-loop-runtime.ts`、`src/agent/loop-runtime/subagent-loop-runtime.ts`、`src/agent/loop-runtime/shared.ts`、`src/agent/subagent/` |
| Agent 管理存储 | `/agents` 同时投影内置定义、用户级与项目级物理 Markdown 文件、来源覆盖和结构化诊断。管理存储只从 scope 与合法名称构造目标路径，拒绝保留名、符号链接和非普通文件；创建使用排他语义，更新/删除使用 SHA-256 内容指纹，写入通过同目录临时文件原子替换。无效文件保留在物理视图中供诊断或删除，管理快照保留停用物理项并独立投影有效启停，来源和指纹由 sidecar 读取状态提供；用户全局文件写 version 3、读 version 1/2/3，同文件启停偏好与模型策略相互保留，两个映射均空时可删除 sidecar；项目模型策略写 version 2、读 version 1/2，删除最后一条 override 时删除对应 sidecar；成功修改只影响下一 primary assistant run | `src/agent/subagent/management-store.ts`、`src/agent/subagent/safe-storage.ts`、`src/agent/subagent/settings.ts` |
| headless 单轮 runner | `--once` 创建一个不启动 watcher 的 `UserConfigContext`，让 MCP、hooks 和 agent 共用同一 snapshot；不创建 raw mode、renderer、stdin listener、transcript session 或 session settings sidecar。默认拒绝审批工具，`--full-access` 仅放宽当前调用；成功只写最终纯文本，结束时关闭 Context、MCP/debug | `src/cli/one-shot.ts`、`src/config/user-config-context.ts`、`src/types/agent.ts` |
| lifecycle hooks | 当前用户配置 snapshot 的 `hooks` 可配置本地旁路命令；结果不显示、不写 transcript、不回传模型。`/hooks` 保存后只替换 `hooks` 节点并显式 live reload dispatcher；外部 watcher 的 hooks revision 变化不会自动执行进程配置 | `src/hooks/*`、`src/types/hooks.ts` |
| provider agent setup | 按调用方传入的已解析 `LlmConfig` 或配置 snapshot 选择 provider adapter 并装配 tool registry，不自行读取用户配置；公共工具工厂始终构造 `apply_patch` 与 `edit_file`，主运行在合并 MCP 后应用 `disabledTools`，子运行按定义转换出的 `allowedToolNames` 收窄，不继承主名单。Codex OAuth token 仍按独立凭据生命周期解析和刷新 | `src/agent/agent-setup.ts`、`src/tools/tool-registry.ts`、`src/agent/codex/agent.ts`、`src/config/codex-oauth.ts` |
| 主 Agent 工具候选目录 | `main-agent-tool-catalog` 是配置页使用的未过滤候选目录，不从主运行最终 registry 反向枚举；保留禁用工具以便重新开启。只投影工具名、来源与可用性，不实例化 handler 或扫描 Skill 目录，也不为列举连接 MCP；主运行禁用名单不裁剪该目录 | `src/tools/main-agent-tool-catalog.ts`、`src/config/main-agent-tools-config.ts` |
| tool message rendering | app 可见层把未完成 tool call 显示为 footer pending preview；需要用户参与的工具先进入 approval 或 user-question surface；tool result 到达后再追加具备必填 call id/name/status 和 discriminated `details.kind` 的 `tool_call` / `tool_result` records。Esc 中断时由状态层为已播报但未取得 result 的调用在同一 journal batch 内补写相邻 `tool_call` 与合成失败 `tool_result`，renderer 复用既有 pair-aware 投影显示失败状态，不自行伪造结果。顶层 renderer 负责路由和通用 fallback，子目录分别承载 bash、apply_patch、use_skill 及共享宽度/前缀/rail 行逻辑。Subagent renderer 按 runId 生成外层 rail，在扣除宽度后复用内部工具行级 renderer；完整委派任务不受普通工具显示行数预算截断，实际Agent标题、任务文本和最外层marker/rail统一使用专属`subagentRail`主题色，内部工具标题、状态、prefix、正文以及reasoning/assistant/阶段文本全部映射到`toolOutput`。每个稳定工作事件及transient活动前插入不断开的外层rail空行。实时call在footer中保持瞬时投影，result到达后成对写入历史区；稳定区与footer共用rail几何，活动草稿由统一timer刷新。恢复时缺少终态的run显示意外中断；外层pair保留Explorer/Worker专属成功文案，自定义合法名称显示通用completed/failed身份。rail、footer详情、审批和提问标题均通过共享名称校验，自定义名称保留目录原名，损坏或含控制字符身份回退为Subagent。带`parallelSize`标记的并行运行不进入主窗口rail投影，改由footer plural紧凑块与Ctrl+O会话窗口承担实时可见性。`use_skill` 成功结果只投影为简洁使用摘要，agent memory 脚本按普通 bash rail 展示，旧 memory tool records 按通用 fallback 展示 | `src/app/state/turn-context.ts`、`src/render/tool-message-renderer.ts`、`src/render/subagent-renderer.ts`、`src/render/tool-message-renderers/` |
| glob tool | 默认本地文件发现工具。接收 `pattern` 和可选 `paths`，底层用 `spawn` 参数数组调用 `rg --files`，不经 shell 拼接；相对路径按 cwd 解析，绝对路径和 `..` 允许，NUL 和 `.git` 路径拒绝；结果含 hidden 文件但过滤 `.git`，超额时标记 `truncated` | `src/tools/glob-tool-handler.ts` |
| grep tool | 默认本地文本搜索工具。接收 `pattern` 及可选 `paths` / `glob` / `literal` / `case_sensitive`；底层用 `spawn` 参数数组调用 `rg --json`，默认 fixed-string，`literal: false` 才用 regex；结果只返回 path、line、column 和命中行，超额时标记 `truncated` | `src/tools/grep-tool-handler.ts` |
| read_files tool | 默认本地路径读取工具。接收 `files[]`，每项含 `path` 和可选 `offset` / `limit`。文本读取返回真实文件行号；目录读取只列稳定排序后的直接子项，不递归；图片作为 provider-neutral 附件返回，单图默认超过 3 MB 时按 `tools.readFiles.autoCompressImages` 使用 Sharp 在源文件、解码像素和迭代边界内缩小，单次工具调用图片附件合计默认不超过 6 MB，处理后的附件才进入 transcript；PDF 只返回可提取文本，其他非文本资源返回 metadata 与 unsupported 错误。composer `@` mention 与 file picker 复用同一 reader | `src/tools/read-files/`、`src/app/utils.ts`、`src/app/ui-controller/file-picker-controller.ts` |
| web_fetch tool | 默认远程 URL 读取工具。只对明确 absolute HTTP(S) URL 执行 GET；拒绝 credentials、localhost、loopback、link-local、metadata 等目标，redirect manual 重校验；文本类直接返回，HTML 轻量文本化，非文本媒体只返回 metadata。格式化文本超过默认 64 KiB 模型可见上限时使用 head offloading，但网络响应读取硬上限保持不变 | `src/tools/web-fetch-tool-handler.ts` |
| web_search tool | 默认公共网页搜索工具。接收 `query` 及可选 `count` / `offset` / `market` / `safe_search`，无需 API key，best-effort 解析公共搜索页自然结果的 title/url/snippet；验证码或结构变化返回工具失败，正文读取仍交给 `web_fetch` | `src/tools/web-search/` |
| file edit tools | 公共工厂始终构造两个编辑工具，主 Agent 按 `tools.mainAgent.disabledTools` 独立筛选 `apply_patch` 与 `edit_file`，可同时开启、仅开一个或同时关闭；名单缺失默认 `[]`，两个编辑工具及其他可用工具默认开启。旧 `tools.fileEdit.mode` 不再读取，内部 `fileEditMode` 与 `includeBothFileEditTools` 均移除；旧 JSON 节点只作为未识别数据保留，不读盘迁移、不主动清理，保存仍只写本页字段。子运行独立按自身白名单筛选。常规 Tab 不再提供文件编辑方式行，改由工具 Tab 管理。前者仅接收 `*** Begin Patch` Add/Update/Delete File 格式，不接收独立 unified diff；后者只更新已有 UTF-8 文本文件，以精确 `old_string`/`new_string` 执行唯一匹配或显式 `replace_all` 的原始内容非重叠匹配。两者都先模拟、复用 change recorder，并生成可持久化的共享 diff display metadata；renderer 负责上下文折叠和预算，不重新读取目标文件。`/diff` 使用独立的 Git unified diff 解析与展示，不受文件编辑输入语法变更影响 | `src/tools/apply-patch-tool-handler/`、`src/tools/edit-file-tool-handler/`、`src/app/diff/` |
| ask_user_questions tool | 默认用户澄清工具。模型传入问题和选项后打开逐题 `choice` surface，确认后以 tool result 返回结构化答案，取消时返回 cancelled result | `src/tools/ask-user-questions-tool-handler.ts`、`src/app/ui-controller/user-question-prompt.ts` |
| use_skill tool | 默认 skill 指令读取工具。加载 enabled skill 的 `SKILL.md` frontmatter 与正文，并在存在附加资源时追加 `[Skill Resources]` 清单；在子 Agent 中 registry 是按定义三态 allowlist 从父 snapshot 投影的 scoped 视图，加载范围与该子运行的 catalog 一致；disabled/missing skill 返回失败和可用 skill 列表。该工具不读取或应用 skill model override，普通 turn 和 slash override turn 的 continuation 都保持初始化模型 | `src/tools/use-skill-tool-handler.ts`、`src/skills/skill-manager.ts` |
| run_bash_command tool | 默认本地命令执行工具。用非交互 `/bin/bash -lc` 执行命令，无 stdin/TTY，默认无固定 timeout，响应 turn-level Esc 中断并使用 SIGTERM/SIGKILL 兜底；与 shell 模式共用底层 runner。runner 默认以 bounded buffers 保留 stdout、stderr 和合并终端输出尾部，超限后流式写入 offloading 文件；仅本地可见的 shell-local 显式使用无界捕获，把完整输出直接保存在 transcript | `src/tools/bash-tool-handler.ts`、`src/tools/bash-command-runner.ts` |
| MCP tool adapter | 把 MCP manager 暴露的命名空间工具适配成 provider-neutral tool registry，并与默认 registry 合并供 agent loop 使用；text、structured content 和 legacy result 格式化后超过上限时使用 head offloading，call id、tool name、成功状态和纯文本 continuation 保持不变 | `src/mcp/tool-adapter.ts` |
| MCP resource tools | 默认 MCP 资源读取工具，仅在至少一个 MCP server 初始化成功时随共享 manager 注册进默认 registry（未配置或全局关闭 MCP 时保持仅内置工具目录），并受 `allowedToolNames` 收窄：`list_mcp_resources` 按可选 server 过滤列出资源与 templates，`read_mcp_resource` 按 server 与 uri 读取并把多条 contents 按序合并。文本沿用 20,000 bytes 预算与 head offloading，blob 只投影 mimeType 与字节数占位符；两者都是只读观察工具，直接判安全并与其它只读调用并行调度 | `src/tools/mcp-resource-tools.ts` |
| skill manager | 组合项目级 `.echo/skills` 与用户级 `~/.echo/skills` 的发现结果、附加资源路径、启用状态、model profile override 和加载结果；`skills.json` schema v2 按字段独立归一化 `disabled` / `modelOverrides`，并兼容 schema v1。同名项目级覆盖用户级，状态跟当前生效 source root 绑定；同一 enabled catalog 同时服务 `use_skill` tool、slash suggestion 和 `/skills` 命令 | `src/skills/skill-manager.ts`、`src/skills/skill-registry.ts`、`src/skills/skill-state.ts` |
| OpenAI Responses agent | 单次 provider turn adapter。基于 OpenAI SDK 构造 Responses request，读取 stream，按 part 顺序实时上报可读 reasoning summary 完整 preview；`response.reasoning_summary_text.done` 更新对应 part，`response.output_item.done` 可用完整 item 校正 preview，二者都不触发 summary record。整个 provider turn 成功收到 `response.completed` 后才发出一次权威 complete。adapter 返回 assistant draft、provider-private reasoning records（仅带 `encrypted_content` 时回传）与 provider-neutral tool calls；不在 turn result 中重复携带可见 summary，不执行本地工具循环 | `src/agent/openai-responses/agent.ts`、`src/agent/openai-responses/transcript-converter.ts` |
| Codex agent | 单次 Codex OAuth provider turn adapter。基于本机 Codex OAuth auth cache 解析 Bearer token，使用 `https://chatgpt.com/backend-api/codex` Base URL 和可选 `ChatGPT-Account-ID` header，构造 ChatGPT Codex backend 接受的 Responses 请求；复用 OpenAI Responses transcript/tool converter 和 stream reader，不执行本地工具循环 | `src/agent/codex/agent.ts`、`src/config/codex-oauth.ts`、`src/agent/openai-responses/transcript-converter.ts` |
| OpenAI Chat agent | 单次 provider turn adapter。基于 OpenAI SDK 的 Chat Completions 协议构造 request，把工具历史投影为 chat 消息，读取文本、reasoning_content 与工具分片；统一在首个正文或 tool call 输出前结束 reasoning，阶段边界后的迟到 reasoning 不再回退 UI，按需发送 reasoning effort | `src/agent/openai-chat/agent.ts`、`src/agent/openai-chat/transcript-converter.ts` |
| Anthropic agent | 单次 provider turn adapter。基于官方 Anthropic SDK 构造 Messages API stream request，把 system 合并到顶层，工具历史投影为 `tool_use` / `tool_result` content blocks，读取 text/thinking/tool 分片，并在 thinking `content_block_stop` 时发出 reasoning 完成事件，使用协议必需的内置 `max_tokens` | `src/agent/anthropic/agent.ts`、`src/agent/anthropic/transcript-converter.ts` |
| Gemini agent | 单次 provider turn adapter。零第三方 SDK 依赖：内置 `fetch` + SSE 行解析向 `<baseURL>/models/<model>:streamGenerateContent?alt=sse` 发起请求，用 `x-goog-api-key` 鉴权并合并 preset headers；错误消息除通用模式脱敏外还按当前 provider 的真实凭据字面值擦除。transcript 投影出顶层 `systemInstruction` 与 `contents`，同轮思考块、正文与并行 `functionCall` 聚合成一条 `model` content，相邻 `tool_result` 聚合为 `functionResponse`；工具 schema 走 `parametersJsonSchema` 保留完整 JSON Schema。reasoning effort 映射为 `thinkingConfig`（2.5 用 `thinkingBudget`，3/4 用 `thinkingLevel`，显式 none 关闭思考），压缩摘要携带工具定义并用 `toolConfig.functionCallingConfig.mode: NONE` 禁止调用。`functionCall` 缺失 `id` 时按 turn 内序号合成 id，并避让历史 transcript 已占用的 id，保证同一会话跨轮唯一；工具参数同时计入输出速率统计。思考文本以 draft 上报、完成时提交一次 `reasoning_summary`，思考块与 `thoughtSignature` 落盘为 `gemini_thinking` extension record 供下一轮原样回传，签名按 model turn 独立归属回填，历史其他 provider 的无签名工具调用由转换器补 `skip_thought_signature_validator` 哨兵。提示词级 `promptFeedback.blockReason` 直接判为内容策略拒绝，不进入流式重试 | `src/agent/gemini/agent.ts`、`src/agent/gemini/transcript-converter.ts`、`src/agent/gemini/tool-converter.ts` |
| fake agent | 测试注入和显式开发 fixture，从传入 transcript records 中取最新 user record 作为模拟响应来源，模拟 thinking delay 与逐字 streaming | `src/agent/fake/agent.ts` |
| Markdown renderer | 把 assistant 原始 Markdown 文本按当前终端宽度投影为 ANSI styled lines；支持常见 LLM Markdown 子集、OSC 8 hyperlink、heading inline span 和保守裸 URL，代码块直接高亮不画框，且不改变 transcript 原文。行内 `TAB` 在排版时按 8 列制表位展开成空格：终端只在输出时展开制表符，渲染行里留裸 `TAB` 会让实际屏幕列数大于 `displayWidth()`，覆盖该行的浮层与截断都会拼错列号 | `src/render/markdown/` |
| Markdown inline parser | 解析普通段落、列表、引用、heading 和 table cell 共享的 inline code、bold、italic、link/裸 URL span；link 目标白名单校验与 span 解析同处一个模块 | `src/render/markdown-inline.ts` |
| Markdown table renderer | 识别 GFM 风格 pipe table，计算列宽并渲染无外框 Unicode 内部分隔线表格——表头下方与每个逻辑行之间各有一条分隔线，单元格换行产生的续行不切断；也处理 table cell inline spans、cell 级 hyperlink 闭合、宽字符换行和极窄 fallback | `src/render/markdown/markdown-table.ts` |
| syntax highlighter | render-only 的通用跨行高亮器，所有语言共用一套 lexical rules，识别字符串、注释、数字、关键字、函数名、变量、操作符和标点，输出 semantic span 供 wrapping 与 ANSI 应用 | `src/render/syntax-highlight.ts` |
| render theme | 完整 TUI theme 数据模型与应用层。`theme-config.ts` 负责数据模型、默认常量、内置 JSON、读取、归一化和 base theme 保存；`colors.ts` 集中负责 color/style 到 ANSI 的应用 helper，配置层不反向依赖 render 层 | `src/config/theme-config.ts`、`src/render/colors.ts` |

### 压缩后的 transcript 驻留与重绘

完整有效历史保存在现有 JSONL journal；主会话内存中的 `records` 是从 `baseRecordIndex` 开始的连续后缀。总记录数是 `baseRecordIndex + records.length`，有 compaction 时起点等于全局 `activeStartIndex`，无 compaction 时起点为零。起点不写入 journal；Undo checkpoint、审批关联和诊断计数仍使用完整历史坐标，journal seq 仍是操作序号。

自动压缩和 `/compact` 成功采纳时，交互式主会话先原子追加 compaction/notice batch，再裁剪应用驻留区；对应 runtime 和本轮输入快照同步解除旧前缀引用，后续请求只复制当前摘要与活跃记录，不对裁剪数组再次使用全局边界切片。日常追加、计数和重绘不补读完整历史。恢复可以全量 replay，但安装到主状态时立即裁剪；fork/copy、跨边界 Undo 和历史回看按需使用完整有效历史，结束后释放临时记录，不新增后台完整历史缓存。

普通 Undo 直接截短驻留后缀，用首条用户的完整位置维护缓存标题，不重放 journal；只有需要已释放记录时才在恢复文件前预读。子 Agent 回看仅在打开时完整读取一次，窗口期间按 run 缓存过程记录并增量摄取主会话批次，计时刷新、resize 与 run 切换不读 journal，关闭释放缓存。恢复 API 仅返回成功标志，fork 直接同步序列化完整记录；runtime 所有权转移只裁剪独立 records 数组，不回写输入 session 的起点或摘要。完整历史读取统一返回 `null` 表达失败：展示与审批路径降级（`/copy` 不可用提示、Ctrl+O 不打开、模式回退 normal、审批回退人工），`/fork` 与跨边界 `/undo` 返回失败且不改写文件或会话。

journal 读取与重放按行进行：正式恢复、只读回读与索引重建走同步分块读取（不构造整文件字符串与行数组），`/resume` 预览走异步流读取，两者共享同一个增量重放核心；重放不再对解析产物做额外深拷贝，安装活跃后缀时直接使用读取结果。修复文本只在尾部确实需要修复时按规范化规则（去行首尾空白、丢弃空行、`\n` 连接、按非空逻辑行计数）重建，正常恢复不产生该副本。实测 158.5 MiB 真实 journal（应用侧，测量进程自身不持有文件副本）：heap 峰值 386 → 122 MiB、进程 RSS 高水位 833 → 230 MiB（含一次预览 1029 → 268 MiB）、replay 耗时 714 → 466 ms；replay 保留量不变（约 9.5 MiB）。恢复仍需全量解析整份 journal，因此峰值仍与文件大小线性相关。change history 改为增量持久化后，新写入不再产生 MiB 级快照行（实测同一 300 轮会话：journal 874.82 → 5.90 MiB，最大单行 1983.9 KiB → 19.9 KiB，重放 heap 峰值增量 117.3 → 8.2 MiB）；既有 journal 的大行不会被本变更缩小，恢复它们时仍要解析。

压缩本身不主动清除 screen/scrollback。需要破坏性重绘时，已压缩主会话只投影压缩历史提示与按历史重绘预算选中的驻留活跃后缀，不重放旧原文；不限也不越过 compaction 边界。无压缩主会话从全部当前有效记录中选择。提示不重复、不额外持久化，renderer 的旧记录与 run 身份缓存按当前驻留区/活动调用清理或重建。BTW 冻结打开时摘要及活跃后缀，退出 BTW/子 Agent 专用视图后按最新预算恢复主投影；独立视图本身不受主预算裁剪。

全屏主会话的历史滚动独立于初始排版预算。`app/fullscreen/transcript-history-source.ts` 按完整位置拼接活跃记录和已压缩前缀，`persistence/transcript-journal-reader.ts` 按需维护有效追加区间的字节索引。`render-fullscreen/transcript/pager.ts` 按有效位置保存已加载的来源，每批至多读取 64 条，按共享分组规则确定工具对、子运行和显示次序。`turn.ts` 先确认折叠边界和外层调用数；`record.ts` 惰性完整排版可见消息。临时输出由 `stream.ts` 独立管理，不占正式位置。详见[驻留与回看](compacted-transcript-memory.md#全屏主会话上翻)。

`window.ts` 跟随时从尾部逆取，阅读时从内容身份和记录内行号顺取。主动滚动遇到历史缺口时挂起原遍历，保留已发布窗口，拖选则停在连续区间内。回底、重建或关闭会撤销旧请求。从第一次上翻开始保留已访问的有效来源、排版与过程结构，后台阅读也不按容量驱逐。跟随时只保留最近 512 个位置中已有的内容、本屏与所需依赖。过程收尾在阅读和拖选时推迟，同一标签重排时按仍有效的驻留身份恢复手动展开。BTW 借用旁路记录，子 Agent 视图借用选中运行的事件数组；与主会话共用记录窗口，但不触发历史补读或主会话折叠。切换运行时才重建视图，同一运行追加时重新核验选区并保持阅读位置。全屏忽略 `ui.historyRenderLineLimit`。仅 inline 使用该设置，默认 1000，档位为 500/1000/2000/5000/10000/0（不限）。主会话先恢复轻量身份并过滤 parallel/pending，再复用完整块分组和展示依赖区间，从尾部按需排版；行数含块自身空行，完整边界单元或超长单块允许超限。不先全量排版再裁剪，不为精确省略行数补排旧正文。完整 run 身份与本帧实际输出标题的 run 集合分别维护，避免省略旧标题后把新事件误当 continuation。

主会话帧按 banner、压缩提示、瞬时预算提示、所选稳定历史、in-flight/shell、footer 组成；“完整快照”指状态自洽，不要求展开全部活跃历史。普通增量 append、footer tick 和流式稳定前缀不按预算清屏或新增全历史扫描，scrollback 可以继续增长；预算不影响 journal、模型输入、驻留边界、计数、完整历史操作、候选预览和 headless。inline 保存或外部刷新使有效预算变化时，main 可见才为该变化重绘，同值去重；仅预算变化不覆盖其他 owner。详见[用户配置](configuration.md#历史重绘预算)和[历史基准结果](history-render-budget-benchmark.md)。

主会话缓存由 coordinator 每帧统一同步，后台压缩也能及时逐出旧引用；renderer 不再次同步。当前 owner 的 `records` 是唯一投影记录源，主投影元数据只携带起点与摘要，不同时提供第二个 records 数组。子 Agent 窗口一次投影只读一份语义快照：正文恢复使用其中当前 run 的缓存引用，草稿进入既有 `pending` 路径，索引与状态栏由渲染侧按同一快照、当前宽度和主题生成。输入赢家与正文 owner 独立：审批或提问接管输入时窗口仍保持打开，普通面板让窗口索引和状态行暂时让位；fullscreen 的审批全文阅读页仍按原有规则占用整屏。

全量恢复和显式历史操作的临时峰值是接受的取舍；本变更不是通用内存上限，不限制 Undo 文件快照、输入历史、shell-local 输出、单次请求/响应或其他独立增长来源。详见[用户语义、范围与内存验证记录](compacted-transcript-memory.md)。

### handler 协议

handler 协议保持最小：

- `match(text)`：判断当前提交文本是否命中该命令；只返回布尔命中结果
- `allowDuringAssistantTurn`：可选、默认关闭；声明命令可在 active assistant turn 期间出现在 suggestion 并立即启动
- `start(text, host)`：在确认命中后启动该命令，必要时由 handler 自己解析原始文本，并通过 `CommandHost` 打开 surface、读取信息或读取可恢复 session；可返回 `not_matched` / `handled` / `submit_user_message`
- `handleEvent(session, event, host)`：可选；当命令 session 活跃时消费后续输入事件，并通过 `CommandHost` 更新 session、清空 transcript、恢复 session 或触发 assistant 侧动作；异步 handler 可先同步更新 loading surface，Promise 完成后由 command runtime 再次触发 footer redraw

这让“无交互命令”和“有交互命令”共享同一套总线，而不是拆成两套 app 分支。

默认 handlers 在 app 装配阶段无参实例化：`createDefaultSlashCommandHandlers()` 创建 `/help`、`/config`、`/model`、`/effort`、`/mode`、`/status`、`/context`、`/usage`、`/memory`、`/agents`、`/clear`、`/compact`、`/diff`、`/undo`、`/fork`、`/cd`、`/resume`、`/reference`、`/mcp`、`/hooks`、`/skills`、内置 agent workflow（`/init`、`/review`）、MCP prompt 命令 handler（`/<server>:<prompt>`，必须排在 direct skill invocation fallback 之前）和 direct skill invocation handler。命令需要的 app 能力在运行时由 `CommandHost` 提供。`createSlashCommandDescriptors()` 从同一组 handlers 派生 `{name, description, allowDuringAssistantTurn, suggestArguments}`（参数候选函数可选透传），再与 enabled skill descriptors 合并去重，供 composer 的 slash suggestion 使用，避免维护第二份命令/skill 清单。空闲时显示完整候选；active assistant turn 期间只显示并立即启动显式允许的 `/help`、`/status`、`/context`、`/usage` 和 `/copy`，其余命令继续使用单槽 pending message；普通消息按 turn 启动时固定的 pending/steer 策略接收。

direct skill invocation 的模型策略通过独立 typed 字段沿 `CommandStartResult` → `AssistantTurnRunnerInput` → `AgentSessionInput` 传递，不从 transcript metadata 反推。model 与 effort 各自缺失时继承当前 session 对应字段；显式字段只作用于当前 slash turn，陈旧 model profile 回退 session model。

`AppContext` 是实例级组合根和跨 context 事务协调器。构造期创建 `ComposerContext`、`TranscriptContext`、`ModelContext`、`TurnContext`、`RenderContext`、`SlashSuggestionContext`、`ChangeHistoryContext` 和 `ConversationReferenceContext`；其中主要子 context 以只读引用提供给 app 编排层，interaction mode、context usage、MCP bootstrap 状态和 mode transition 跟踪由 `AppContext` 私有持有。普通提交先创建或追加 journal，再对该真实 session id 尽力同步 settings sidecar；sidecar 失败只影响未来恢复，不影响本轮模型请求。`/resume` 在 sidecar 有效时恢复它，否则使用全局默认；`/clear` 解绑旧 session 并从当下全局默认初始化新草稿；`/fork` 由 `TranscriptContext` 用单个 batch 创建 records/compaction/todo/change history 的自包含 journal，成功后由 `AppContext` 强制把当前 model/effort 绑定到新 sidecar 并清空旧 context usage。`/cd` 由 `AppContext.switchCwd` 执行：先调 `TranscriptStore.relocateSession` 迁移 journal（唯一提交点，失败时工作目录完全没动），再 `process.chdir`（失败时反向迁移搬回），两个 sidecar 随后尽力跟随，成功后复用 `/resume` 的恢复事务重建 transcript、model/effort 与授权并整屏重绘；agent runtime 与 hooks dispatcher 按 getter 读 cwd，每次 assistant run 只取一次快照。对话引用独立于 composer 字符数组保存；确认选择时只加载目标 journal 并保存 replay 后的中立素材，长会话总结延后到下一次普通消息提交，再扩展为 provider-facing user text，并通过 user metadata 重放简洁卡片。render state、agent session、session 恢复、transcript 清理、session 分叉、change checkpoint、undo 和 turn 边界由 `AppContext` 组合或协调。`ToolApprovalPrompt`、`UserQuestionPrompt`、`FilePickerController` 与启动更新位于 `src/app/ui-controller/`，由共享装配持有；status line 浮层只在 fullscreen 装配里创建。

### CommandHost 能力

`CommandHost` 是 handler 和 app 内部状态之间的协议边界。`createCommandHost()` 在 app 组合根调用 transcript、model、skills、memory、MCP、hooks、settings、status、history 和 assistant 等领域 port factory，并直接装配 clipboard 与 UI 基础能力，显式组成 `CommandHostApp`。各领域 factory 持有自身的配置、manager、store、context 或渲染回调依赖，并封装所需的跨状态协调。`createCommandRuntime()` 在 app 能力上组合 session controller，active command session 由 runtime 持有。

| domain | 用途 |
| --- | --- |
| `session` | 打开、更新、关闭当前 command session，并提供 active session 读取 |
| `transcript` | 清空当前 transcript、加载或分叉 session、追加本地 record、列出可复制 records 和可恢复 session metadata |
| `clipboard` | 把格式化后的命令结果写入剪贴板：先按平台 spawn `pbcopy` / `clip` / `wl-copy` / `xclip` / `xsel`，全部失败后改发 OSC 52 序列由宿主终端代写，因此经 SSH 或容器运行时仍可复制；结果仍是成功/失败两态 |
| `model` | 为 `/model` 读取模型命令信息并持久化当前 session profile（同时清除旧 effort override）；为 `/effort` 保存当前 session effort，不改写用户级 LLM 配置 |
| `config` | 为 `/config` 的常规、模型、工具 Tab 与常规内沙箱分组分别读取/保存草稿，基于 provider 草稿列出远端模型；工具页只保存主 Agent 禁用名单，下一轮生效；设置保存后按变化类型执行 footer redraw 或 destructive replay |
| `skills` | 为 `/skills` 和 direct skill invocation 提供 skill 列表、enabled descriptors、启停/model override 状态保存和注入文本创建 |
| `mcp` | 为 `/mcp` 列出全局开关与各 server 状态（含传输类型、工具数量、诊断），保存 enabled 草稿并重载 MCP 工具集合 |
| `memory` | 为 `/memory` 受控管理 user memory，以及当前 cwd 可访问的 global/project agent catalog 和 items；支持通过 facade 切换 user memory、agent catalog 和 agent item 的启停状态，handler 不直接访问文件系统或自行解析 project scope |
| `agents` | 为 `/agents` 捕获当前模型目录并扫描 Built-in/User/Project 物理定义，提供严格校验、原子 CRUD、内置 model/effort/Skills override、Skills effective 状态、内置 override 生效来源（用户级/项目级/父策略继承，含失效引用）与冲突结果；同时提供仅全局名称启停投影、主委派工具开关提示及受控单文件启停写入，停用项不从管理目录隐藏；handler 不直接访问文件系统或活动 Subagent catalog |
| `hooks` | 为 `/hooks` 读取 hooks 管理草稿、保存 root `hooks` 节点并 reload dispatcher、按 event 构造 synthetic payload、执行单条 hook synthetic test；handler 不直接读写用户配置、不持有 dispatcher 或 renderer/terminal 引用 |
| `mode` | 读取与设置当前 interaction mode，并清空 context usage 后重绘 footer |
| `theme` | 为配置中心“外观”Tab 列出并保存内置 theme，更新当前进程 theme 后完整重绘 |
| `context` | 为 `/context` 返回最近一次真实 provider context usage 快照 |
| `status` | 为 `/status` 聚合 cwd、AGENTS 来源、有效 memory、model/provider 与 session id；沙箱行按当前 interaction mode 解析（plan 展示派生的 `read-only` 收紧）；Codex provider 额外复用 OAuth 凭据查询账户配额，失败只返回脱敏不可用状态 |
| `usage` | 为 `/usage` 返回 usage store 的每日聚合快照；命令只读，不追加 transcript，也不触发 provider request |
| `diff` | 为 `/diff` 读取 diff 数据源，并返回当前 command surface 的渲染视口预算 |
| `undo` | 为 `/undo` 读取 checkpoint 摘要并执行回退 |
| `assistant` | 为 `/compact` 这类 assistant-like 本地动作提供 responding lock、agent 准备、强制压缩、收尾和失败处理 |
| `ui` | footer 重绘、resize destructive recovery 和退出 |

handler 只通过这些能力触达 app 状态；不直接操作 renderer、terminal 或 `AppContext` 字段。

### 用户配置上下文手动验证清单

自动测试覆盖 revision、writer、MCP/hooks 和 headless 边界；交互式终端交付时再人工确认以下行为：

1. 启动 TUI 后外部编辑 `~/.echo/config.json`，确认 watcher 延迟后 `/status`、footer 模型和常规设置更新；只改空白或缩进不应产生额外可见刷新。
2. 在 `/config` 分别保存常规设置和模型设置，确认保存后立即可见，当前 session 的有效模型选择保持不变；删除当前 profile 时应回退全局默认。
3. 用 `/model` 和 `/effort` 切换 session 选择，再打开 `/status`，确认三处展示一致且配置文件中的全局默认未被改写。
4. 在 assistant streaming 或 tool continuation 期间外部修改模型、reasoning、file edit tool 或压缩设置，确认当前 turn 保持旧配置，下一 turn 才采用新 revision。
5. 在 `/mcp` 启停 server，确认保存后只 reload 一次且后续工具列表更新；外部编辑 MCP 节点不应自动重连，重新进入并显式保存后再生效。
6. 在 `/hooks` 保存配置，确认 dispatcher 立即使用新配置；外部编辑 hooks 节点不应自动 reload dispatcher。
7. 把 `config.json` 临时改成 malformed JSON，确认 App 可选设置按默认值降级、LLM 请求给出脱敏配置错误；修复文件后下一 revision 恢复。
8. 运行 `echo-tui --once "..."` 和 `echo-tui --once --full-access "..."`，确认不进入 raw mode、不启动 watcher、默认拒绝需审批工具，且最终 stdout 只有纯文本结果。

## 运行流程

```mermaid
flowchart TB
    accTitle: Echo TUI runtime flow
    accDescr: The diagram follows the runtime sequence from process startup through bootstrap, terminal setup, MCP init, input routing, mode handling, command session dispatch, transcript append, and clean exit.

    start([启动 echo-tui]) --> cli["src/cli/main.ts 解析参数"]
    cli --> bootstrap["bootstrapEchoUserSetup: 补齐缺失的 config/skill"]
    bootstrap --> setup["setupTerminal: 进入 raw mode"]
    setup --> initial_draw["app-renderer: 启动 banner + footer"]
    initial_draw --> mcp_init["有 MCP 配置时后台 bootstrap servers"]
    mcp_init --> wait_input{"等待 stdin data"}
    wait_input --> parse["InputEventController: keyParser.parse(chunk)"]
    parse --> modal{"approval / question / file picker / update prompt / mcp 诊断活跃?"}
    modal -->|是| modal_event["对应 context 消费事件"]
    modal_event --> redraw["按当前状态重绘 footer 或 app snapshot"]
    redraw --> wait_input
    modal -->|否| active_session{"commandRuntime.hasActiveSession()?"}
    active_session -->|是| session_event["commandRuntime.handleEvent(event)"]
    session_event --> host_calls["handler 通过 CommandHost 修改 app/command 状态"]
    host_calls --> redraw
    active_session -->|否| at_mention{"@ 且非 shell 模式?"}
    at_mention -->|是| open_picker["打开 file picker"]
    open_picker --> redraw
    at_mention -->|否| suggestion{"slash suggestion 消费?"}
    suggestion -->|是| redraw
    suggestion -->|否| tab{"Tab 且空闲?"}
    tab -->|是| cycle_mode["循环 interaction mode"]
    cycle_mode --> redraw
    tab -->|否| edit{"是否编辑事件"}
    edit -->|是| mutate["更新 composer state"]
    mutate --> redraw
    edit -->|否| submit{"是否 Enter 提交"}
    submit -->|否| esc_exit["Esc 中断 / Ctrl+C/D 退出等"]
    esc_exit --> wait_input
    submit -->|是| route["ComposerSubmissionController: commandRuntime.startFromText(text)"]
    route --> matched{"命中 handler?"}
    matched -->|是| command_start["handler.start(text, host)"]
    command_start --> host_calls
    matched -->|否, shell 模式| shell_exec["本地执行 bash 命令并记录 shell record"]
    shell_exec --> redraw
    matched -->|否, 普通| user_turn["runAssistantTurn: 追加 user record 后启动 agent"]
    user_turn --> redraw
```

流程的关键约束是 transcript content records append-only。`TranscriptRecord` 是按 `role` 区分的封闭 union：user 的 mode、workflow 与 skill 信息收敛在 `metadata`；tool result 的通用身份和状态字段位于顶层，工具专属结果放入按 `kind` 区分的 `details`；子 Agent稳定过程使用带 run identity 和判别式 event 的 `subagent` role；provider-private reasoning/thinking 统一使用 `extension` role 和 extension kind，未知 extension 不进入 provider 上下文。应用只追加 user/assistant/error/local_notice/compaction_notice/reasoning_summary/shell/tool_call/tool_result/subagent/extension record，不修改已提交 record 内容；普通 user record commit 后立即保存 session，assistant 完成、本地 notice/error、reasoning summary、shell、tool result、subagent事件或 provider-private extension commit 后再次保存同一个 session。普通 agent 请求不在装配层维护另一份 history，而是读取当前 `TranscriptRecord[]` 快照传入 agent。具体渲染路径由 `app-renderer` 统一选择：普通更新通过 `render` 按需提交流式稳定前缀与 shell 运行期已确定行并重绘 footer，transcript 新增时执行“clear footer → append block → redraw footer”，列宽变化或行数压缩则切到 destructive recovery。

输入分发的优先级是：外壳级标签边界（标签快捷键与标签浮层的 `Esc`）→ user question → tool approval → file picker → update prompt → subagent 会话窗口 → active command session → conversation reference preparation → reference/MCP 本地 info surface → 全局快捷键 → `@` 触发 file picker → slash suggestion → Tab 模式循环 → composer 编辑 → 历史浏览 / 换行 / Esc 中断 / 提交 / 退出。Ctrl+O 在无 command session 时打开 subagent 会话窗口；窗口活跃时 Esc/↑/↓/Ctrl+O 由窗口消费，Esc 只关闭窗口且不触达中断路径，Exit 仍走退出。`InputEventController` 使用 `createKeyParser()` 创建的 stateful parser 解析 stdin chunk：普通按键仍复用 `parseKeyChunk()` 的无状态解析，bracketed paste 则跨 chunk 缓存起止标记和 payload，把 CR/CRLF 归一为 LF 后作为单个 `TEXT` 事件交给 composer，避免粘贴中的换行被误判为提交。提交由 `ComposerSubmissionController` 统一消费；若未命中命令且处于 shell/shell-local 模式，则通过 main 的 shell action 执行，而不是发给模型。Esc 在普通输入层依次清理 pending message、conversation reference，再尝试中断 shell 和 assistant turn。更新提示由既有 activity timer 的每个 tick 尝试呈现，且只在 MCP bootstrap 完成、无本地错误 surface、composer 为空且最近约 1 秒没有输入时弹出；选择「立即更新」后 app 先完成终端收尾，再由 `src/update/update-runner.ts` 前台运行 `npm install -g @eumendies/echo-tui@latest` 并以同一入口脚本重启，npm 失败时改用当前版本重启。

## assistant 响应子流程

```mermaid
flowchart TB
    accTitle: LLM assistant response flow
    accDescr: The diagram shows the LLM assistant lifecycle from change checkpoint and response lock through thinking, streaming, tool continuation, error recovery, and unlock.

    submit["收到普通用户提交文本"] --> checkpoint["beginChangeCheckpoint"]
    checkpoint --> user_record["beginUserTurn 追加 user record"]
    user_record --> lock["responding = true, 起 thinking spinner"]
    lock --> run_agent["agent loop runtime 接收 transcript 快照 + abortSignal"]
    run_agent --> compact{"超过阈值?"}
    compact -->|是| do_compact["runCompaction 生成摘要；采纳并裁剪驻留区"]
    compact -->|否| provider_turn
    do_compact --> provider_turn["按配置选择 provider agent 执行单次 turn"]
    provider_turn --> usage["上报真实 context usage，并记录 token usage event"]
    usage --> stream{"收到文本增量?"}
    stream -->|是| token["追加增量到 draft, 刷新 pending preview"]
    token --> stream
    provider_turn --> tool_call{"收到 tool call?"}
    tool_call --> risk{"风险分类"}
    risk -->|apply_patch/高风险 bash/需授权 MCP| approval_cache{"命中会话授权?"}
    approval_cache -->|是| execute_or_deny
    approval_cache -->|否 manual| approval["tool approval choice surface"]
    approval_cache -->|否 auto| auto_review{"独立模型精确返回 yes?"}
    auto_review -->|是| execute_or_deny
    auto_review -->|否/失败| approval
    risk -->|ask_user_questions| question["user question choice surface"]
    risk -->|plan 模式禁止| reject["直接拒绝并回 tool result"]
    risk -->|安全| execute_tool["执行本地/ MCP tool"]
    approval --> execute_or_deny["执行/会话授权/拒绝/反馈"]
    question --> question_result["构造用户答案/取消 result"]
    execute_or_deny --> tool_result["追加 tool_call/tool_result records"]
    question_result --> tool_result
    execute_tool --> tool_result
    reject --> tool_result
    tool_result --> continuation["继续下一次 provider turn"]
    continuation --> provider_turn
    provider_turn --> interrupt{"用户按 Esc?"}
    interrupt --> abort["abort 当前 turn, 隔离迟到回调, 补齐未完成 tool pair, 提交 partial + 本地中断 notice"]
    abort --> finalize
    stream -->|完成且无 tool call| complete["提交 assistant record, 释放 response lock"]
    complete --> finalize["finalizeChangeCheckpoint"]
    provider_turn -->|失败| error_record["提交 partial（如有）+ 本地 error record"]
    error_record --> finalize
    finalize --> persist["保存当前 transcript session"]
    persist --> redraw["重新渲染 footer / transcript"]
```

response 期间不会并发启动第二个主运行。每个普通 turn 开始时先创建 change checkpoint（记录 transcript 边界、compaction 状态和受控文件 snapshot），结束（完成、失败或中断）时 finalize 并持久化，供 `/undo` 和 `/diff` 使用。Esc 中断当前 assistant response：app abort 当前 turn、停止接受该 turn 的 stream/tool 回调、把完整当前 reasoning/assistant draft 落成 partial records；已播报但尚未取得 result 的 tool call 会在同一个 journal batch 内成对补齐（相邻 `tool_call` 加 `ok: false` 的合成 `tool_result`，文案说明该调用被用户中断且未返回结果），再追加本地中断 notice，避免模型已发起的调用从 transcript 中消失，同轮尚未播报的调用不补写；已经焊入 terminal scrollback 的稳定前缀只作为这些 record 的 in-flight projection，不会重复输出。迟到回调被 turn token 隔离。thinking spinner 表示首字响应前的等待；首个 assistant token 到达后切换为 working spinner 并显示已耗时。

### 响应期间消息策略

`ui.activeTurnMessagePolicy` 默认 `pending`，`runAssistantTurn()` 从启动时的同一配置 snapshot 固定策略。`steer` 只接受普通消息和文件 mention；slash/skill/shell 及引用输入保留 idle 路由，BTW、子运行和 headless 不接入主输入端口。`PendingMessageContext` 为 pending 与未应用 steer 提供一个共享槽位，准备身份隔离移除、清空、恢复和退出后的迟到结果。准备失败保留原文，不取消请求，也不写入历史。

`AgentSessionInput.steeringInput` 仅提供就绪查询、订阅和同步 claim，不上报运行阶段。引导卡片显示消息预览与 Esc 移除提示，保留准备中和准备失败提示，准备完成后不显示等待原因。模型请求使用独立 controller；`provider-step.ts` 在收到引导时立即封闭步骤回调，等待实际请求收尾后再继续同一 loop。Esc 仍取消整轮；工具、审批、提问、压缩和子代理只接收整轮信号。运行中的工具或并行只读组先提交实际结果，完整响应声明但未启动的工具按原 ID/顺序补齐“跳过且未执行”的失败 pair，然后才同步追加同一 user record 到 runtime、app transcript 和 journal，不重建 turn、todo、模型或 change checkpoint。

普通输入按提交时的 mode 捕获 metadata，pending 与准备好的 steer 都不受后来界面选择覆盖；响应期 Tab 允许选择下一条消息的 mode，不即时改变当前执行。引导应用时复用普通提交的模式说明，更新风险分类、模式派生沙箱、后续子运行和 usage，不做跨 normal/plan 排队判断。Bash handler 在每个调用启动时读取当前派生收紧，registry、模型、配置、skill 快照和 workflow 显式只读限制保持不变。下一轮模式转换直接从已提交历史恢复，包含同轮引导，不维护第二份模式缓存。

引导抢占时冻结已输出正文与可读推理，预览保留到 SDK 实际收尾以支持期间的整轮 Esc。确认请求取消后，可读推理按本地 `reasoning_summary` 保存，正文通过 `onAssistantSegment` 同步保存为普通 assistant 记录并进入后续模型上下文；不添加未完成标记，不保留半截工具参数或未完成私有记录。已提交的 summary 不重复落盘，推理 summary 仍不进入 provider 请求，仅记录取得的权威 usage。完整 final 与就绪输入竞争时，完整结果优先于冻结草稿，只提交一次，再应用输入而不发出 turn 完成事件；目标先结束则 idle dispatcher 唯一接管已准备素材。dispatcher 还等待旧运行身份清理，避免 `onComplete` 释放锁后新 checkpoint 越过旧 `finally`。应用前 Esc 可移除引导，即使已通知抢占也不得再插入该输入，但原回答正文仍保留；应用后卡片消失，Esc 回到整轮取消语义。

### 内置 Subagent 边界

主 Agent 的 `run_subagent` 是普通 `ToolHandler`，通过 `ToolRegistry` / `ToolExecutor` 和 run-scoped `SubagentToolPort` 同步执行。内置定义目录是各子 Agent name、description、prompt、本地工具集合、MCP可见性和执行策略的唯一来源；handler通过Port列出的name/description动态生成必填`agent` enum及参数目录，顶层工具description保留通用委派语义；并发分类器把参数可解析且命中 readonly 谓词的 `run_subagent` 分类为 parallel_read，解析失败或 general 目标独占，并行段规模经 `subagentGroupSize` 下行并写入 start record `parallelSize`。调用时Port按名称取得完整定义，并把定义交给factory创建新的专用subagent runtime；`SubagentLoopInput` / `SubagentLoopCallbacks`只交付任务、身份、取消、mode和活动协议，不伪造主`AgentSessionInput`，也不递归复用父`RunAgent`。外层handler使用`pair_after_execute` commit mode：Port把子callback翻译出的稳定`subagent` records先提交到父runtime record region和主session journal，子运行结束后才成对提交外层`run_subagent` call/result。定义包含只读调查 `explorer` 和通用执行 `worker`，二者与自定义 Agent 一样受名称启停约束；只有启用且有效的定义进入可执行目录，空目录时普通和 schema-only registry 均不注册 `run_subagent`，不会生成空 enum。停用名称在子 runtime 创建前拒绝；二者都不继承父transcript、Todo、compaction或journal，只继承父run已捕获的配置revision、cwd、适用AGENTS指令、memory和skill catalog，并受单层嵌套限制；同一并行段内的多个 readonly `run_subagent` 委派并发执行（无并发上限），general 委派保持独占，父级取消传播到全部子运行。

`AGENTS_SETTINGS_SCHEMA_VERSION = 2` 用于模型策略，`GLOBAL_AGENTS_SETTINGS_SCHEMA_VERSION = 3` 用于用户全局配置。`parseAgentsSettings(rawContent, maxSchemaVersion = 2)` 默认支持模型策略 version 1/2；全局读取指定上限 3，支持 version 1/2/3。`serializeAgentsSettings(settings)` 在 `settings.schemaVersion === 3` 时保存 version 3，否则标准化为模型策略 version 2。项目模型策略文件维持 version 2，用户全局文件保存 version 3；合法项目 override 整体遮蔽同名用户 override。

定义先按来源与限额选择，再按全局开关筛选。全局停用某名称时，项目胜出定义不会回退同名用户定义。描述符与 get 共用冻结目录，修改只影响下次主运行。全局配置无法安全读取或结构无效时清空执行目录并诊断；高优先级模型策略异常时完整继承父策略并诊断，不回退用户 override；全局状态由用户全局配置决定。

一级详情持有全局草稿，往返策略/定义子表单保留草稿，子表单独立保存。全局启停调用单文件原子 mutation，用户模型策略写删保留同文件启停偏好及其他名称，两个映射均空时可删除全局 sidecar；删除最后一条项目 override 时删除对应模型策略 sidecar。冲突或写入失败保留原文件、草稿及原指纹。用户策略自身写入后仅在基线一致时推进全局指纹，项目策略写入保留全局旧指纹以检测外部修改。

`explorer` 的 provider-visible registry 和执行 registry 都只包含 `read_files`、`glob`、`grep`、`run_bash_command`、`web_fetch`、`web_search`、`use_skill` 以及 MCP 资源读取工具 `list_mcp_resources`、`read_mcp_resource`，不包含写文件、Todo、提问、`mcp__` 命名空间的 MCP tools 或再次委派。这里的“只读”默认是受控语义而不是 OS sandbox：可证明属于严格只读 allowlist 的 Bash 直接执行；其他 Bash 使用固定边界，在 interactive环境进入与主 Agent相同的审批流程并共享 allow-all、tool和精确 command会话授权缓存，在 headless环境直接 fail closed，且子 runtime不接收或判断父级 interaction mode。当父 run 声明 readonly 工具策略时，只读子运行继承父 run 的只读 bash 边界：生效沙箱可用且档位为 `read-only` 时任意 Bash 交内核沙箱边界直接执行且不进入审批（判定与执行包装同源）；沙箱未生效或档位不是 `read-only` 时仅严格只读 allowlist 内的命令执行、其余 fail-closed 拒绝。子 Agent origin只负责来源展示和迟到请求隔离；拒绝、Esc或反馈作为失败 tool result返回当前子 Agent。父 Esc的 abort signal继续传播到子 provider和可中断工具，并按父 turn取消语义收尾。

`worker` 的独立registry按自身definition包含 `apply_patch`、Bash、读取搜索、Web、Skill（scoped registry）、独立Todo、`ask_user_questions`和共享manager已初始化的MCP tools，但不含`edit_file`或`run_subagent`，伪造调用在审批或执行前被拒绝。主 Agent 禁用名单不传给子运行；Explorer 仍无编辑工具，自定义 Agent 继续使用自身白名单，旧文件编辑模式对所有运行均无效。Worker在normal中复用主Agent普通风险分类和共享审批缓存/change recorder，在plan中拒绝文件写入与MCP，Bash按主Agent同一分层处理：继承父运行的沙箱收紧，生效只读沙箱下任意Bash交内核边界直接执行，未生效时仅严格只读allowlist，其余直接拒绝且不打开审批surface；headless默认deny，显式full-access只放行普通approval-required调用。问题通过带runId的专属callback进入共享`UserQuestionPrompt`，等待时活动为`waiting_question`，父turn取消会解析等待Promise并隔离迟到答案。自动审批只信任原始用户请求及结构校验后的同run问题答案，Worker委派任务始终位于不可信上下文分区。

子运行的 start、稳定 reasoning/assistant、内部工具 call/result 和终态作为本地 `subagent` role 增量持久化；token、spinner frame 和 provider-private reasoning 不落盘。最终报告由 assistant event供 rail重放、由外层 tool result供主 provider消费；completed record只保存状态与耗时，不再重复正文。该 role 会参与 resume/fork/undo 和 destructive replay，但统一从 provider converter、主 context构造、token估算、compaction摘要及 conversation reference 素材中排除；主 provider只能看到外层 `run_subagent` call/result及其最终结论。Renderer按runId恢复完整委派任务、带实际Agent名称的强调色标题和使用`subagentRail`专属主题色的最外层过程轨道，其余内部工具与思考内容统一使用`toolOutput`；只有start而没有终态的历史运行显示意外中断，不自动续跑。带`parallelSize`的并行子运行不进入主窗口rail投影：执行中由plural紧凑footer块（共享标题、按start顺序每run一行、`… +N more`折叠、ctrl+o提示）承担实时可见性，完成后外层`run_subagent` tool pair展开显示最终报告正文；无标记的单run完全保持既有rail流式与compact pair行为。Ctrl+O打开subagent会话窗口：destructive repaint按runId过滤主transcript投影单个run的完整loop内容，footer由run索引块直接贴状态行（运行中/总量计数、当前观看▸标记与上下折叠提示，不再渲染composer输入框），状态行展示切换序号、agent、任务、phase与耗时以及子运行实际使用的模型/effort（start record持久化该事实，旧记录缺省时回退主会话模型），打开时优先定位最近一个仍在活动的run，↑/↓始终在全部run（活跃与已完成）间循环切换，Esc或再次Ctrl+O关闭窗口且不中断父turn，授权/提问modal按既有优先级浮于窗口之上；窗口与`/btw`互斥。

自动审批只存在于交互式 app callback。风险分类仍先处理 safe、approval-required 和 plan/readonly rejected；单回合 resolver 先查询 `ToolApprovalPrompt` 的 allow-all、按工具和按 bash command 会话授权，再选择 manual 或 auto 路径。Auto `yes` 只映射为当前调用的 `allow_once`，不写会话缓存。Reviewer 使用严格 profile 解析、固定且带明确允许/拒绝标准的 system prompt、最近十条 user/assistant/contextual shell/tool call/tool result 文本和当前调用；它不装配工具，不加载 MCP、skills、memory 或项目指令，并通过 `reasoningEffort: none` 让各 provider 省略 reasoning/thinking 配置及 Codex encrypted reasoning。响应和 provider-private records 不写主 transcript。Headless `--once` 继续由 runtime 的 deny/full-access policy 直接决策，不创建 reviewer。

`runAssistantTurn`（`src/app/assistant-turn-runner.ts`）把 agent 回调翻译为 app 状态：提交边界先由 `AppContext` 比较当前 mode 与上一条模型可见 mode；发生 normal/plan 切换时，`AppContext` 把切换说明和用户请求写入 provider-facing `text`，同时用 `displayText` / `historyText` 保持 transcript 与 composer 只展示用户原文。该 transition 只写入切换后首条 user record，随 session、resume 和 compaction 持久化；同 mode 后续消息不重复注入。显式 slash skill 的固定模型成功解析后，runner 在 user record 后追加一条仅本地可见且可持久化的模型切换 `local_notice`；动态策略或陈旧 profile 回退不追加。随后 `onThinking` / `onToken` / `onReasoningUpdate` 驱动 spinner 与当前 pending 阶段。OpenAI Responses 在 `response.completed` 时发送唯一 reasoning complete；Chat/Anthropic 继续在各自协议完成边界发送 `complete`。正常 reasoning record 只由该 `complete` 回调创建，`onAssistantSegment`、`onToolCall` 和 `onComplete` 不再兜底完成 reasoning；失败、Esc 中断或即时引导抢占会把尚未完成的可读 reasoning 草稿保存为本地 summary，不作为 provider 私有推理发送。app 组合根持有唯一约 100ms 的 activity timer，每个 tick 只刷新当前可见且仍在计时的 Main 或 BTW owner：assistant 正文使用 Markdown block 边界，reasoning 纯文本按当前 terminal width 提交最后一个仍可能增长的视觉行之前的内容，不等待 provider done。首个正文 token 到达时 runner 先推出当时已有的 reasoning 尾行并关闭其实时显示阶段，再开始正文 footer；之后迟到的 reasoning draft/complete 仍更新并提交完整 transcript 事实，但不再追加到正文之后。destructive replay 按当前活跃区的最终 records 重建，因此可展示仍在活跃区的完整 reasoning；已压缩原文留在 journal。`onAssistantSegment` 把每次 provider run 当作独立 segment 落盘并重置正文显示进度，工具 continuation 的下一段从新进度开始。`onProviderRetry` 只发出瞬时通知，不追加本地记录（运行侧同样不再写入运行记录区，避免两边的压缩下标记账错位）；`onCompacted` 提交压缩状态与提示并裁剪应用驻留区，`onContextUsage` 更新 status line，`onToolCall` 暂存 pending preview，`onToolApprovalRequest` / `onUserQuestionRequest` 转交对应 prompt，`onToolResult` 成对追加 tool records，`onComplete` 提交最终 assistant record。中断收尾改由 `TurnContext.interruptActiveAssistantTurn` 消费 pending 调用成对补齐 interrupted result，会话运行时按 reasoning → partial → 补齐 pairs → notice 的顺序渲染。交互式 tool approval lifecycle hooks 由 runner 在 `ToolApprovalPrompt.requestManual` 的真实 modal 边界派发，因此 session cache 和 auto yes 不产生审批 hook，auto no 只在回退人工 surface 后产生；headless deny/full-access 仍由 runtime 直接派发审批 hook。CLI 默认通过显式注入共享配置 Context 的 `createAgentLoopRuntime(...)` 编排真实 agent lifecycle：runtime 每轮消费调用方固定或 Context 当前 snapshot、初始化对应 provider agent、维护 continuation 记录，并把每次流式 turn 委托给 provider agent；interaction mode 继续驱动 plan 工具风险分类，runtime suffix 只同步当前 open todo。provider adapter 在 stream 完成时尽量回传输入、缓存命中输入、缓存创建输入和输出 token；runtime 用最近一次 context usage 回调继续服务 `/context` 和 status line，同时把可用 provider usage 作为非敏感事件追加到 usage store，写入失败只进 debug 事件，不污染 transcript 或中断 assistant turn。lifecycle hooks 由 `main.ts` 装配一次并注入 runner/runtime；它们只观察 assistant turn、tool call 和 compaction 事件，hook 输出和失败不进入 renderer、transcript、session 或 provider request。`/hooks` 保存通过 `CommandHost.hooks` 更新用户配置后调用 dispatcher reload，reload 只影响后续 emit，已入队或正在运行的 hook job 继续使用入队时捕获的 entry 与 payload；synthetic test 走独立执行入口，不触发真实 lifecycle event，捕获的 stdout/stderr 只投影到当前 footer surface。provider adapter 只在 provider 边界转换 transcript，因此本地 `error`、`local_notice`、`compaction_notice` 与可见 `reasoning_summary` record 可持久化、可恢复，但不会发送给模型。

## shell 子流程

shell 与 shell-local 模式下，Enter 不发给模型，而是把 composer 文本作为本地命令执行：

- `beginShellCommand` 进入响应态、立即进入 `shell_output` pending 并起 working spinner，`runBashCommand` 以非交互 `/bin/bash -lc` 执行命令
- 提交后的首个投影把 `$ <command>`（shell-local 追加 ` [local]`）确定到终端历史区；运行期输出由与 thinking/working 共享的 activity tick 按稳定行边界（与 record 展示同口径的净化文本完整行）增量确定，footer pending preview 只保留尚未确定的尾部并保留原始 CR 的进度条语义
- stdout/stderr 按到达顺序流式进入 pending 状态；Esc 通过 AbortController 中断当前命令，SIGTERM 后有 SIGKILL 兜底
- 命令结束后追加一条 `shell` transcript record；renderer 只补写尚未确定的投影后缀，使分批投影拼接等于一次性渲染该 record block；ctx 输出超限触发 offloading 时已确定头部保留，completion 追加 marker + 尾部
- `shell` 模式使用 bounded capture 和 offloading，结果带 `includeInContext` 并进入后续 provider 上下文；`shell-local` 使用无界 capture，把完整输出写入本地 transcript/session 且不发送给 provider
- destructive recovery（列宽变化、BTW 往返）按当前宽度把 records 与 shell in-flight 投影（已 echo 命令行与已确定输出）一并重投影；非 main owner 期间不写入终端历史区
- shell 模式下 `@` 文件选择器不触发；其余 footer 行为与普通模式一致

Context offloading 的交互式回归由人工执行，至少覆盖：

- `run_bash_command` 产生超限 stdout/stderr，确认结果显示 command/exit status、marker 和尾部，marker 路径可读取
- shell 产生超限输出时确认最终 transcript 使用 marker + tail；shell-local 产生超过 64 KiB 的输出时确认完整保存在 transcript 且无 marker；两者 Esc 中断均正常收尾
- shell 命令运行期间命令行立即进入历史区、输出逐 tick 落入历史区且 footer 只显示未确定尾部；列宽变化与 BTW 往返后不重复、不丢失
- `web_fetch` 获取超限文本，确认显示 head + marker，网络 body 上限仍生效
- `read_files` 读取提取文本超限的 PDF，确认保留 PDF metadata、head + marker，marker 路径可回读完整已格式化结果，PDF 大小与提取硬上限仍生效
- MCP 工具返回超限 text/structured result，确认 call 配对、成功状态和 head + marker 保持正常
- MCP 只读放行：仅 `readOnlyHint: true` 的工具免审批直接执行；server 级 `never` 的写工具在只读运行（BTW、`/review`）中仍被拒绝且不打开审批 surface；工具缺失注解时保持原有审批
- 退出后通过 `/resume` 恢复上述 shell/tool transcript，确认 marker 仍可见且路径仍可回读

## Bash 沙箱

`run_bash_command` 默认经平台沙箱包装执行(macOS 用 `sandbox-exec`(Seatbelt),Linux 用 `bubblewrap`),定位是审批流之外的防御纵深,不是完整安全边界:

- `src/sandbox/` 提供 provider-neutral 抽象:`SandboxPolicy`(`off` / `read-only` / `workspace-write`、`network`、`extraWritablePaths`)与 `SandboxProvider`(把 `(shell -lc command)` 包装为平台 spawn argv);`resolveSandboxProvider` 按平台解析,darwin 返回 Seatbelt 实现,linux 返回 bubblewrap 实现,其他平台返回 null,后续接入其他系统沙箱只需新增 provider
- 两平台共享同一策略语义:文件读取全盘放行,写入限定在 realpath 归一化后的工作区、进程 TMPDIR、平台临时目录(macOS `/private/tmp`、Linux `/tmp`)、`~/.echo/agent-memory`、`/dev/null` 与用户追加目录;网络由 `tools.sandbox.network` 决定,`read-only` 档恒为禁网
- Seatbelt profile 由 `deny default` 加定向 allow 生成;Seatbelt 下 setuid/restricted 系统二进制(如 `ps`、`top`)无法 exec(报 `Operation not permitted`),属 Seatbelt 预期限制而非配置问题;`git`、`node`、`lsof` 等常规工具链不受影响
- Seatbelt 可用性探测同样分两级:先检查 `/usr/bin/sandbox-exec` 是否存在,再以最小 profile(`(version 1)(allow default)`)试运行探测当前环境能否实际应用 seatbelt(嵌套在另一个 seatbelt 沙箱内时内核会拒绝 apply);探针目标固定为 macOS 恒定存在的 `/usr/bin/true`,指向不存在的路径会让沙箱在整台机器上静默不可用;试运行结果缓存在 provider 实例内,失败时按无沙箱降级(`wrapCommand` 返回 null,命令不再逐条 exit 71),并区分「二进制缺失」与「试运行失败」两类降级原因
- bubblewrap argv 按「先全局只读、后定向放行」组织(bwrap 的文件系统选项按命令行顺序生效,`--ro-bind / /` 必须最先挂,否则会把后到的 `--dev`/`--proc` 盖成宿主只读视图,`/dev/null` 写不进):`--die-with-parent` 开头,禁网时加 `--unshare-net`,依次 `--ro-bind / /`、`--dev /dev`(最小设备集)、`--proc /proc`、`--tmpfs /tmp`、`--tmpfs /dev/shm`,再按档位追加工作区(严格 `--bind`)、`~/.echo/agent-memory` 与 `extraWritablePaths`(best-effort 预创建后 `--bind-try`)的可写 bind,尾部仍是 `<shell> -lc <command>`;进程 TMPDIR 不在 `/tmp` 下时补 bind,位于 `/tmp` 下由 tmpfs 覆盖
- bubblewrap 可用性探测分两级:先发现 bwrap 二进制(`/usr/bin/bwrap` 优先,再按 `PATH` 扫描),再试运行与真实命令同构的 mount 形态(`--ro-bind / / --dev /dev --proc /proc --tmpfs /tmp /bin/true`)并把结果缓存在 provider 实例内;二进制存在但试运行失败(嵌套容器无法挂 proc 等)同样按不可用降级
- Linux 发行版差异:Ubuntu 23.10+/24.04 的 AppArmor 会限制 unprivileged user namespaces,发行版 bubblewrap 包通常自带放行 profile,手动安装的 bwrap 可能需要用户放置 `/etc/apparmor.d/bwrap` 并 reload;容器内 seccomp 也会拒绝建立 user namespace——这些环境统一落入试运行失败的显式降级路径
- 不做 PID namespace 隔离(`--unshare-pid`),保持进程组终止语义最简单,后续按实际失败案例迭代收紧
- 运行级只读收紧:只读 workflow 与 `/btw` 旁路会话可显式声明 `sandboxModeOverride: 'read-only'`,plan interaction mode 的 default 工具策略运行会自动派生同一收紧(显式声明优先);仅对非 `off` 配置生效(`off` 与 headless `full-access` 豁免优先级不变),把生效档位收紧为恒禁网的 `read-only`,并让执行包装、沙箱注记、`/status`、委派子运行与 bash 边界判定共用同一份解析结果。BTW 的收紧来自自身声明而不是 interaction mode 派生,因此 normal 与 plan 下打开得到同一档位
- 沙箱说明分为基线与覆盖两层:system prompt 的 `Bash sandbox` 行只描述**配置档位**(含 headless `full-access` 豁免),不随运行级收紧变化;运行级收紧后的真实边界只在它与基线不同时,作为一条 `## Bash sandbox override` 追加到请求末尾的 runtime context suffix,并明确说明前导描述的是配置默认值。正常运行的请求结构与引入覆盖机制前逐字一致,plan 与 normal 切换、主会话与 BTW 往返都不会改变前导 token 前缀。suffix 与 open todo 合并为同一条自动生成记录。`resolveRunSandboxFacts` 用一次 provider 探测同时产出基线注记、覆盖注记与只读生效判定,run 初始化与引导边界共用这一份结果
- BTW 的 provider 前导对齐:BTW side run 使用 schema-only 委派端口,使 `run_subagent` 的 tool schema 与同配置主会话逐字一致(tools 位于前缀缓存第 0 段,缺一个工具就会让整段缓存失效);执行能力仍只属于主运行,`readonlySubagentNames` 只在 primary 派生,BTW 的委派调用在准入阶段一律 fail-closed
- 默认档位为 `workspace-write` 且网络开启;`~/.echo/config.json` 的 `tools.sandbox` 可覆盖,非法档位或取值在配置解析期显式报错
- 执行语义不变:timeout、Esc 中断(进程组 kill)、输出截断与 offload 都作用在包装后的整个进程组上;headless `--full-access` 强制关闭沙箱,headless `deny` 下照常生效
- 用户 shell 模式、lifecycle hooks、MCP server 进程与 Node 侧内置工具不套沙箱;对 default 且非 plan 的运行,审批流(`tool-risk-classifier`)与沙箱正交,已批准命令在其沙箱边界内执行;只读运行与 plan 运行在生效只读沙箱下把 bash 主边界交给内核(文本白名单与人工审批退出),沙箱未生效时回退严格只读白名单——readonly 运行保持 fail-closed 拒绝,plan 运行拒绝白名单外命令且不打开 approval surface
- 生效只读沙箱内的 bash 命令不标记未追踪写入；判定与执行包装同源（同一 provider 实例与缓存探测）。其余 bash 按文本只读规则判断，未知前台命令标记 checkpoint 的 `untrackedReason`，继续记录受控编辑。后台命令在成功启动或已 spawn 后取消时标记，能力缺失和 spawn 失败不标记；活动写任务仍在摘要和执行入口阻止 `/undo`，与其重叠的新轮仍使用原 invalid 保护
- 前台 bash 超时或取消后最多再等待 1 秒确认终止；仍无真实 close 就返回“无法确认进程终止”，封闭输出并解除事件循环引用，恢复 TUI 输入且允许 headless CLI 退出。底层 `handle.wait()` 不提前完成；未确认进程按工作目录阻止 undo，真实 close 后释放，期间开始的新轮标记未追踪操作。后台清理超期也不视为实际退出；占满槽位时提示等待实际退出，不要求停止已收尾条目
- `/undo` 确认面板统一标题，正文只显示单行操作摘要（省略零计数）及必要风险：shell 操作不会完整撤销、历史 shell 影响或旧记录可能覆盖当前内容。本轮与历史 shell 风险最多显示一条；内部原因、指纹术语及一般冲突机制不进入确认文案。不可用面板只显示原因，执行中只显示标题和“请稍候”，冲突发生后再显示数量及路径
- 受控编辑成功后记录存在性、原始字节、权限及符号链接目标的 `beforeFingerprint` / `afterFingerprint`；`/undo` 先核验全部路径，冲突时不写文件或截断对话。当前路径已回到原 snapshot 时允许重试，以覆盖文件恢复成功但 journal 提交失败的情况。有限恢复只覆盖已记录文件，shell 其他影响保留；成功后弹出本轮，并把遗留风险元数据复制到剩余栈顶，允许按各轮指纹继续回退。`truncate_records`、compaction、本轮 pop 和剩余栈顶替换（pop + push）在同一 journal batch 提交，写盘成功后同步内存，resume/fork 保留提示。新轮不继承提示；`untrackedReason` 仅表示本轮事实，`untrackedEffects: notice` 只在紧接有限恢复的确认中提醒，继续回退后变为 `retained`，仅保留旧记录核验保护。旧记录缺少指纹且存在本轮未追踪操作或遗留风险标记时，恢复资格判定拒绝恢复；没有未追踪影响的旧记录仍沿用提示后恢复的兼容行为。原有 invalid 和后台写任务保护保留
- 沙箱前端缺失、试运行失败或平台不支持时按无沙箱降级,`/status` 展示档位、网络、实现标识与降级原因(由 provider 实现给出),降级不静默;沙箱生效时在内置 transient 系统上下文追加一行边界说明,让模型对受限命令有预期
- `/config` 的「沙箱」Tab 可视化编辑 `tools.sandbox`(档位/网络/额外可写目录),保存原子写入并发布新配置 revision,下一条 bash 命令即时生效;非法档位或路径就地报错不落盘

## Markdown 渲染

Markdown link 的可见投影仍保留 `label (url)` 或裸 URL 原文，但 `StyledSpan` 会携带已校验的目标 URL；普通段落、列表、引用、heading 和 table cell 在最终物理行组装时把该 span 包成 OSC 8 hyperlink。每行独立 open/close，跨行链接或 cell 换行不会把后续文本纳入同一链接。仅 `http:`、`https:`、`mailto:` 生成 OSC 8；相对路径、非白名单 scheme、控制字符、超过 2048 字符的目标和无效值保持普通文本。支持 OSC 8 的终端可用 `Cmd+click` / `Ctrl+click` 打开，不支持时终端忽略序列并继续显示原文，不新增配置项或应用内点击区域。

OSC 8 是零宽控制序列：`stripAnsi()` 同时移除 CSI 与 OSC，`displayWidth()` 不把其参数字节计入列宽。fullscreen 行缓冲保存带 OSC 8 的渲染行，拖选复制会剥离控制序列；浮层截断在仍有 open hyperlink 时补 close，选区高亮原样透传 OSC token，避免覆盖层或 padding 继承链接。BEL 与 ST 都是合法 OSC 终止符，token 切分和 open/close 识别使用同一套规则。

终端窗口标题只表达「这个终端窗口当前在做哪个会话」：两个外壳在渲染路径上把活动会话标题投递给 `src/app/window-title.ts`，它负责占位标题回退（`未命名对话` → `echo-tui`）、单行净化（剥离 C0/C1、压缩空白）、按 40 显示列截断（不切半个字形簇），再编码成 `OSC 2` 经 `TerminalController.writeSequence` 写出。写入器按「标题值变化才重排定时器」做 250ms 合并，因此 activity tick 反复投递同一值不会把合并窗口无限推迟；非 TTY 由终端层直接拒绝。退出时先写空标题再交还终端，让下一次 shell 提示符重新设置它；不读回、不恢复进入前的原标题（终端没有可靠的读标题能力）。标题不携带标签数量、运行状态或项目名——状态归 OSC 7501，标签列表归应用内标签栏。

heading 复用同一套 inline span 解析，link 同时保留 heading 强调样式与 link 颜色。Markdown link 目标使用平衡圆括号扫描，`Foo_(bar)` 不会被第一个 `)` 截断；目标无法闭合时不生成截断链接。裸 `http://` / `https://` URL 只在普通 inline 文本中识别，不进入 inline code、fenced code block、已有 Markdown link 目标或 table 结构；中文标点与全角右括号立即结束 URL，ASCII 句末标点和未配对右括号在尾部保守剥离。link 与裸 URL 候选在一次 inline 投影开始时统一收集，解析游标只向前推进，避免每个 span 重扫剩余文本。

交互式 transcript 先执行 `sanitizeTerminalText`，再进入 Markdown 解析和 URL 校验；因此校验和点击目标都是用户实际看到的净化后地址，直接传入原始控制字符的 renderer 调用仍会拒绝链接。极窄 table 的 raw source fallback 是既有安全降级，不解析 inline link，因此该极端宽度下链接保持普通文本。

## 渲染后端分层

TUI 有两个输出后端，由启动时读取的 `ui.renderMode` 选择一次：

| 目录 | 角色 | 约束 |
|---|---|---|
| `src/render/` | inline 后端 + inline UI（`app-renderer.ts`、`footer.ts`、`footer/` 中的 inline surface、`live/*`） | 冻结：新 UI 不再加到这里，只做缺陷修复 |
| `src/render-fullscreen/` | fullscreen 后端 + 未来 fullscreen UI | 第二个渲染层；后续逐个 surface 重做都落在这里 |
| `src/app/{inline,fullscreen}/` | 按模式分组的装配层：每个目录下有 `app.ts`（进程外壳）、`ui.ts`（视图装配）、`render-coordinator.ts`（发帧策略），fullscreen 另有它的标签、浮层与拖选控制器 | 唯一按 `ui.renderMode` 分支的位置。目录边界即「只被这一个模式引用」，共享领域代码留在 `src/app/` 根 |
| `src/render/` 中的共享部件 | 纯计算底座（文本布局、颜色、Markdown、transcript 投影，以及 `footer/composer-parts.ts`、`footer/status-line-segments.ts`、`footer-layout-utils.ts`） | 两个后端共用；不得引入输出目标假设 |

**三张契约各自按后端分裂后，改动只影响自己那一侧**：

| 契约 | 共享部分 | 分叉部分 |
|---|---|---|
| 渲染状态 | `RenderState`（composer、pending、status line、command surface、`rows`/`width` 等两种后端都读的投影） | `FullscreenRenderState` 追加 hover 身份、鼠标开关、标签栏、标签浮层与悬停预览快照；inline 从不读取这些字段 |
| 绘制入口 | `ProjectionRenderer`（只含 `syncMainTranscript`，投影每帧都要用） | `InlineAppRenderer` 每次调用都写出一个 footer 帧；`FullscreenAppRenderer` 用 `FullscreenRenderState`，非活动标签返回 `null` |
| 绘制时机 | `RenderCoordinator` 的绘制入口由运行时推动（首帧、重绘、resize、收尾） | 协调器：inline 只有「就地追加 + 发布 footer 命中区域」；fullscreen 另有整帧发布、标签快照、视口滚动与 resize 恢复 |

**装配可重复，领域不可重复**：允许在两个外壳（以及两个协调器）里各写一遍的只有装配顺序——终端初始化与收尾、activity tick、配置与 MCP 广播、输入接线。判断标准是「这段代码是不是会话领域逻辑」，而不是行数：owner 判定、footer surface 派生、主会话驻留同步、turn 生命周期、审批与通知都只有一份（`render-projection.ts` 与 `session-runtime.ts`）。若某段逻辑在两侧都需要且属于领域，正确做法是下沉，而不是复制；反过来，若它只在一种后端有意义（标签栏、视口、选区），就只应出现在那一侧，共享类型不为它开可选字段。

**为什么物理分叉**：fullscreen 的 UI 后续会与 inline 明显不同。如果共享一个 `ui/` 层，inline 的视觉决策会变成 fullscreen 的隐性约束，最终演变成「改一处要保证两种布局都不破」。Fullscreen 的顶层保留渲染入口、整帧布局和绘制器：`app-renderer.ts` 既持有本会话的行缓冲、视口、运行期进度与选区（决定「这一帧该显示什么」），也负责把这份状态推进到 `frame-painter.ts`——后者是唯一持有上一帧屏幕内容与唯一写 stdout 的绘制器。多个会话的渲染器因此可以共用一个绘制器，切换会话只是换一个渲染器重画一帧；`footer/` 放 footer 逐行内容的产出（composer、状态栏、回到底部槽位、全宽 choice surface 与其公共排版内核），`overlay/` 放浮层矩形族（状态栏菜单与瞬态通知，都不占 footer 行），`transcript/` 放会话行缓冲、视口、投影与退焦配色。`render-fullscreen/frame-layout.ts` 仍是选择和组合 surface 的入口。同一条边界也适用于命令层：某个命令在整屏下的**操作逻辑**真的变了（例如 `/usage` 的双栏同屏需要两栏窗口与活动栏），实现落在 `src/commands/fullscreen/`，由组合根按 `ui.renderMode` 选择装配哪一套 handler；handler 自身不读后端，其余命令继续使用共用实现。

**一次重绘经过哪几层**：四层，每层只决定一件事，跨层只传 `RenderState` 与 `PointerFrame`。

| 层 | 文件 | 只决定 | 产出 |
|---|---|---|---|
| 会话运行时 | `src/app/session-runtime.ts` | 什么时候允许画（按会话事实推动时机） | 调用绘制入口 |
| 绘制协调器 | `src/app/{inline,fullscreen}/render-coordinator.ts` | 这一帧该不该画、画完记什么账（`isStopped` 守卫、owner 判定、命中区域交给指针路由、记录终端尺寸） | `PointerFrame` 结算 |
| 渲染后端 | `src/render(-fullscreen)/app-renderer.ts` | 本帧怎么落成字节（inline 就地追加 footer；fullscreen 组装整帧交绘制器） | 写入或转交 |
| 内容与屏幕 | `frame-layout.ts` / `frame-painter.ts` | 内容（显示什么）· 屏幕（上一帧画了什么） | 帧行 → ANSI 序列 |

真正的层边界只有两处：**协调器 → 渲染后端**（渲染层不碰指针路由与终端尺寸记账）、**渲染后端 → 绘制器**（一块屏幕多个会话时，diff 基线必须全进程唯一）。

render 层的命名只说「帧」：`frame-layout`（布局）· `frame-diff`（差分）· `frame-painter`（屏幕）。「会话」「标签」「活动」是 app 层的概念——一个会话对应一个渲染器这件事只有 app 层知道，render 层收到的只有「这一帧要画什么」和「这一帧要不要画出去」。帧内容状态是渲染器自己的私有字段，不单独成模块：`frame-diff` 单独成文件是因为 `diffFrame` 是能脱离终端验证的纯算法；`applyRender` 那类推进只是按顺序把协作对象喂进去，没有自己的验证面，拆出来只会多出几个一行转发。

`fullscreen` 后端的工作方式：

1. 主会话、BTW 和子 Agent 独立视图都由 `transcript/pager.ts` 按当前来源的有效位置查找展示单元，`record.ts` 按需完整排版。视图之间不复用锚点、选区或临时输出。
2. `frame-layout.ts` 分配垂直预算：先为会话窗口预留 `MIN_TRANSCRIPT_ROWS` 行，其余交给 footer；极小终端仍为 footer 保留至少一行。不沿用 inline 的 `rows - 2` 规则。
3. `transcript/window.ts` 跟随时从末尾取窗，回看时按首行内容身份和记录内行号定位，不维护距底部偏移。回看内存随实际访问量增长，恢复跟随后收缩。
4. `transcript/stream.ts` 独立管理未提交输出。稳定前缀可以回看，未稳定尾部和瞬时预览只在跟随时显示；不占用正式记录位置。
5. `frame-diff.ts` 每次绘制恰好 `rows` 行的整帧，未变行不动；变化行用**绝对光标定位**写入并清理行尾，内容与光标位置都未变时不产生写入。全屏模式在进入 alternate screen 时关闭终端自动换行（DECAWM），退出前恢复，因此宽字符宽度口径与终端不一致时只会裁掉超出部分，不会折行把后续行整体下推。

整帧首行固定留给标签栏（`TAB_BAR_ROWS = 1`）：标签栏、会话窗口与 footer 的高度、光标行号与会话窗口的鼠标区域全部由同一份布局推导，`frame-layout.ts` 先把标签栏行数从可用行数中扣掉，再把剩余行数交给页面渲染器与视图端口——command handler 与 surface 数据因此不感知标签栏。浮层矩形与其指针区域都相对「标签栏以下」的坐标系，由帧层统一加上标签栏偏移。

标签栏内容由外壳每帧现取一份快照（`TabBarRenderState`）：标题、运行中与等待确认来自各标签自己的运行时，注册表只持有身份、唯一活动身份与未读标记——外壳的绘制与指针归属都读 `activeId()`，不再另存一份镜像，因此同一份状态不会在两层各缓存一份。整帧行数不够时先压会话窗口、再压 footer，多标签下的标签栏始终保留 1 行并可被点击；单标签时允许省略标签栏这一条是 spec 的 MAY，当前实现仍保留。

指针悬停在**非活动标签**的槽位上时，标签栏下方展开该标签的会话预览（`TabPreviewSnapshot`）。正文由 `render-fullscreen/overlay/tab-preview.ts` 的 `renderTabPreviewText()` 投影：取自目标标签的驻留记录，用主窗口同一套 `renderBudgetedTranscriptLines()` 按**卡片内宽**从尾部排版、够行就停（预算 = 终端行数 − 8，复用历史行数字段），再取同样行数的尾部；内宽与卡片宽由同一份 `resolveTabPreviewGeometry()` 推导，排版宽度因此等于摆放宽度，段落按卡片宽度自然折行而不是逐行截断。外壳（`createTabPreviewSource()`）只决定「什么时候重排」，不参与排版：只有 hover 区域身份、活动标签、列宽或主题对象变化才重新投影（主题与排版共用同一个值），所以悬停期间目标标签继续流式、ticker 继续重绘都不改变预览行；指针移开、切走或换宽度后快照作废，再次悬停才重算。非活动标签因此没有行缓冲、没有后台绘制，也不需要第二套渲染缓存。预览没有 footer 与增量渲染态，因此不做并行子运行与 pending 内部调用的即时过滤，那些记录按普通工具块显示。卡片无边框、宽为「终端列数 − 6」（不超过安全渲染宽度）、正文不超过会话窗口行数，左边缘对齐被悬停槽位起始列，上下各留一空行；正文预算只剩一行时直接显示最新一行，不用省略标记占掉唯一的正文行。不接管焦点、不发布命中区域，只压暗会话前景（`dimsTranscript`）。活动标签、关闭位、新建与溢出入口的 hover 不触发预览；整屏页面没有会话窗口，也不装配预览。

**标签布局跨进程保留**：退出再进入要能打开上次的标签，所以外壳把「哪些标签、什么顺序、哪个在前台」落到本次启动目录的项目分区（`~/.echo/echo_tui/projects/<key>/tabs.json`），与会话 journal 同域但互不依赖。条目只记该标签自己的工作目录、会话身份与标题快照：目录必须逐条记，因为 `/cd` 之后会话落在别的分区；`sessionId` 为空表示空标签。未读、草稿、运行中 turn/shell、待审批与待提问、context usage、interaction mode、滚动位置都不进布局——它们是瞬时事实，恢复后会骗人。写入时机是结构变化（新建、关闭、切换）之后与退出收尾时各一次：前者让异常终止最多丢最后一次调整，后者才收得齐 `/cd` 之后的目录、首次提交才产生的会话身份与后台生成的标题；写失败静默，布局不是会话事实，不能因为它阻断提交或退出。装配期不写：那时标签集合还没定型。读取侧全部容错：文件缺失、JSON 损坏、版本不符、启动目录不符都按「没有布局」处理并退回单标签，单个条目非法、会话已被删除或身份重复只丢弃该条，条数上限 12。恢复只重放活动标签的 journal，其余标签在首次激活时才载入，未载入期间标签栏显示布局里的标题快照而不是「新会话」；待载入标签同样计入「该会话已被某个标签持有」，因此 `/resume` 命中它只切焦点、删除入口拒绝删除，同一 journal 不会出现两份运行时。恢复的三件事——折算计划、登记待加载会话、把标签集合投影成布局快照——合在 `src/app/fullscreen/tabs/tab-restore.ts`：它们围绕同一条事实「这个标签还欠着一次会话载入」，计划产出它、激活消耗它、落盘写回它。该模块不碰运行时也不碰文件系统，因此判定与快照格式都能脱离 TTY 单测。活动标签载入出历史时，启动首帧改走整屏快照（banner + 历史 + footer）：`renderInitial` 会整体替换行缓冲，只画 banner 会把恢复内容挡到下一次重建之前。「这一帧是首帧还是尺寸变化」由外壳判定——它知道这次恢复有没有真的发生——协调器因此只提供两个入口：只画 banner 的 `renderInitial`，与只做重建、不附带观测事实的 `renderFullSnapshot`；`renderResizeRecovery` 退化为「记一条 resize 事实 + 调后者」。切到一个刚载入的待加载标签同样走 `renderFullSnapshot`，因为那条路径也没有发生尺寸变化。

**标签键盘入口与鼠标并存**：标签栏是独立的指针 owner（`tab-bar`），同时外壳提供一组标签快捷键——`Ctrl+T` 新建、`Ctrl+P` / `Ctrl+N` 上一个 / 下一个（首尾环绕，单标签时空转且不重绘）、`Ctrl+W` 关闭当前标签（与点击关闭按钮同一条风险判定，有风险时弹出确认卡片）、`Alt+1`…`Alt+9` 直跳（需终端启用 Option-as-Meta，越界不动作；与孤立 `Esc` 共用 30ms 判别窗口，`Esc` 后 30ms 内键入数字会被当成直跳）。这组键与应用级标签浮层共用同一条外壳级输入边界：在会话输入链之前被消费，因此不受 `ui.mouseControls` 影响，也不被活动标签的审批/提问拦住——等待确认时切走标签仍然有效，被切走标签的挂起状态与草稿原样保留。`Ctrl+Tab` 有意不注册：多数终端默认发不出可区分字节，会被当成裸 `Tab` 触发模式循环。`Ctrl+W` 原本是 composer 的「删除前一个词」，现在归属标签层；删词改由 `Alt+Backspace`（含 `ESC Ctrl+H` 变体）承担，composer 因此少了一个单字节删词键。标签溢出列表与关闭确认仍是外壳级浮层（`⋯` 下拉菜单与贴住关闭按钮的确认卡片，两者都压暗会话），但两者的键盘边界不同：列表只是浏览器，打开时除 `Esc` 与标签快捷键外，其他按键继续进入活动会话输入链，即使会话菜单被它遮住也保持原语义；关闭确认持有键盘焦点——`Tab` / `Shift+Tab` / `←` / `→` 在两个按钮之间切换，`Enter` 执行焦点动作（默认焦点是「取消」这一安全侧），`Esc` 取消，除进程退出键外的按键一律被卡片消费。这条边界不能共用：同一个 `Enter` 无法既是「提交 composer」又是「确认关闭」。两者打开时标签快捷键都不生效，与鼠标在该状态下点击其它标签无效保持一致。

共享 `src/app/ui-controller/ui-controller.ts` 定义模式无关的 `UiController`：身份和候选视图由控制器直接提供，键盘、点击与滚轮按真实能力声明。共享审批、用户问题、文件选择、自动更新和子 Agent 窗口与 fullscreen 专属菜单、通知、标签浮层使用同一契约，但 `CommandSurface`、会话窗口、会话浮层和标签浮层仍各有自己的纯数据形态。输入仍由现有 resolver 按优先级选唯一赢家；指针按实际帧命中，并在派发前校验身份、能力及当前赢家。视图候选、输入接管、modal 分类和实际绘制是独立事实。

自动更新与标签栏控制器属于应用外壳，fullscreen 各标签共享同一个更新控制器；审批、提问、文件选择、子 Agent 窗口、会话浮层和通知属于各自会话。标签条带仍按原有帧路径组装，标签浮层与标签快捷键由同一个应用级 `tab-bar` 控制器处理；其 `Esc`、关闭确认的按键与标签快捷键先于会话输入链被消费，其他键继续交给活动会话。切换标签只摘挂会话指针处理，保留各标签状态。inline 不创建 fullscreen 控制器，headless `--once` 不创建 TUI 控制器或 transcript session；slash command 仍由原有 command runtime 处理。

标签浮层不按形态分类（`FullscreenOverlay`）：一个浮层就是一个矩形（`topRow`、`columnStart`、`lines`）加两个独立语义位——`takesFocus`（接管焦点：隐藏光标与选区、屏蔽底层会话的滚轮与拖选）与 `dimsTranscript`（压暗会话前景）。状态栏菜单、用量卡、标签下拉与关闭确认都接管焦点并压暗会话；瞬时通知两者都不，标签悬停预览只压暗会话。因此 `takesFocus` 是帧绘制器与渲染器判断「是否独占会话窗口」的唯一判据，而 `dimsTranscript` 不再等于「整行覆盖」——只占自身列区间的悬停预览同样压暗会话。标签浮层与悬停预览的锚点都由帧层从 `renderTabStrip` 的产物取，渲染层不反查标签集合：列表右边缘对齐 `⋯` 入口的列位置（`listColumn`），关闭确认右边缘对齐活动标签关闭按钮的右沿（该帧 `close` 区域的列尾），预览取被悬停标签 `activate` 区域的起始列；取不到区域时关闭确认回退到安全渲染宽度，预览则不画。关闭确认因此从标签栏下方首行开始，只覆盖自己的列区间，与被关标签之间靠位置而不是标题建立关联。合成只有一条路径 `spliceColumnRange()`：左邻按显示列截断、右邻从卡片之后原样接回，只有卡片覆盖的列被替换——只保留左侧会让卡片右边的会话文字整段消失，看起来就像整行被黑色背景盖住。因此「整行覆盖」等价于「`columnStart` 为 1 且卡片补齐到安全渲染宽度」：会话行按安全渲染宽度折行，满宽卡片右侧恒为空。

**标签之间只共享进程资源，不共享会话事实**：每个标签有自己的 `AppContext` 与工作目录（`AppContext` 持有目录、`/cd` 只改本实例、不再 `process.chdir`），agent 运行的目录来自 `AgentSessionInput.cwd` 快照，因此工具根、system prompt 目录、skills、AGENTS.md 与 usage 分区都按所属标签解析。非活动标签的流式与后台回调只推进自己的业务状态；新产生的瞬时通知由 fullscreen 外壳在通知出口同步转发到活动标签，带来源标题并标记来源未读，不抢焦点、不写入 transcript。切走前已存在于来源标签的通知不搬移，在原标签冻结计时；目标标签仍遵守单槽替换与自己的会话代次校验。turn 收尾、等待确认和后台任务终态保留专门的跨标签提示，不重复投递。后台任务按 `sessionId` 找到持有它的标签投递，session 已不在任何标签中时不投递。
6. 鼠标：见下节「指针区域与派发」。

## fullscreen 主会话运行过程折叠

`transcript/turn-layout.ts` 先按有效记录和当前轮起点识别已完成的过程，再从尾部选取可见块。收起时用记录区间和外层调用数代替隐藏正文，跨页确认的中间说明并入同段，尾部回答保留。子运行与外层报告有跨记录依赖时交给共享分组器判断。`turn-ranges.ts` 同时处理增量提交：即时引导只分段，不提前折叠；整轮结束、未拖选且视口跟随尾部时再发布各段。开合选择按驻留记录弱关联，不写 journal。

每个渲染器私有一个 `TurnFoldingController`，只为当前帧实际可见的控件文字发布热区。点击展开时从驻留区即时排版首片；已释放的正文按需异步读回。关闭鼠标或宽度不足时不显示控件与留白，仍可沿原游标双向阅读完整正文。选区和视口按内容位置重定位，点击末尾入口时尽量把标题移到点击行。

控制器只为窗口内露出的控件文字生成屏幕热区；`frame-painter.ts` 把它们放在正文拖选之上、浮层之下。`fullscreen/ui.ts` 注册一次 `transcript-fold` 处理器，按 `toggle_collapse` 目标交给协调器切换并发布新帧。

## 指针区域与派发

鼠标交互不再是一个动作一个回调，而是「区域 + 语义目标 + 处理器注册表」：

| 层 | 职责 |
|---|---|
| 渲染层 | 产出 `PointerFrame`：版本、footer 内光标位置、可选的 `footerTopRow`（footer 首行的屏幕绝对行）与单一 `regions` 列表；每条区域自带 `kind`（`click`/`wheel`）、`space`（`footer` 相对 0-based / `screen` 绝对 1-based）、`owner`、`target` 与可选 `hover` |
| `PointerRouter`（`src/app/pointer/pointer-router.ts`） | 坐标归一、帧版本校验、命中（同类内后写者在上，倒序）、hover 去重、鼠标报告模式推导、按 owner 派发 |
| `PointerHandlerRegistry`（`src/app/pointer/handler-registry.ts`） | 精确 id 优先、其次按 `matches` 规则解析 owner；未注册的 owner 区域不可执行 |

区域只有两种（可点 / 可滚），坐标空间写在区域自身上：footer surface 继续用 footer 相对行并由布局层裁剪（inline 靠 CPR 反推 `footerTopRow`、fullscreen 直接给出），会话窗口内控件用屏幕绝对行、**不依赖 CPR**。归一化只有一处：`space === 'footer'` 的区域行 `= event.row - footerTopRow`。定位缺失或与当前帧不匹配时只让 footer 空间区域不可命中，屏幕空间区域仍照常工作。身份由知道归属的产出方补齐——footer 区域在 `renderFooterLayout` 裁剪后统一盖章，窗口区域由 fullscreen 渲染层给出，帧构造只做版本包装。

hover 两种语义：`select` 转发处理器（footer 面板与标签栏之外的既有列表控件"hover 即移动选中"），`highlight` 只记录由 `owner` 与语义目标派生的去重键并请求重绘；语义写在可点候选上，候选未声明时继承布局声明、布局也未声明时才是 `select`——因此同一张 choice 卡片里 tab 可以只做视觉，而选项仍跟随指针移动焦点；离开 `highlight` 进入 `select` 时重绘同样发出，渲染层据 `hoveredRegionId` 加高亮。整屏页面与命令面板的列表行一律声明 `highlight`：hover 只铺一层与 status line 浮层同源的轻微底色，选中项、预览与滚动偏移都不动，选中行仍用焦点条与 `selectionBackground`。两种呈现因此把"选中"与"提交"拆成两级：第一次点击未选中行只切换选中并刷新预览，第二次点在同一行才执行该 surface 的提交动作（`/resume` 恢复、`/copy` 勾选、`@` 进入目录或改多选、`/diff` 把焦点交给详情、`/usage` 下钻或收起）。两级判定由 handler 用实时选中项完成：目标只携带实体 ID，渲染层不复制选中态。页面与面板的可选中列表列都发布 `list` 滚轮区域：列表没有独立视觉偏移，滚轮与方向键走同一条路径逐项移动当前项，因此鼠标既能滚列表，也不必靠点击下方条目来推进窗口；右侧预览/详情仍是 `secondary` 区域，两者列区间不重叠，列表为空或窄屏无左栏时不发布。列表滚轮到边界时直接返回：不切焦点、不重置偏移、不写 session，只有真的换了项才把焦点交给列表。hover 身份由指针路由回填进共享渲染状态，两种后端的 footer 渲染链读同一份 `hoveredRegionId`；路由同时记住最后一次鼠标坐标，帧更新时按坐标重新命中，因此列表随选中项平移后，高亮跟着指针而不是旧实体走。跨帧重定位只记位置、不算已派发：`select` 区域真正的 hover 仍要等指针移动补一次，否则新帧里凭空出现在指针下的控件会被当成已经选中过，后续移动被去重吞掉。滚轮不再先清后恢复高亮——指针没动，视觉身份应由新帧按同一坐标决定，边界滚轮因此一次重绘都不产生。footer 原点需 CPR 校准的 inline 后端在校准成功后会立即按同一坐标重新命中；关闭触发跟踪的帧（区域全部消失）时连最后一次坐标一起丢弃，重新开启时不会凭旧坐标凭空点亮，也不会误判 hover 边界。

鼠标报告模式由区域推导：存在可执行点击区域或拖拽入口 → `1003+1006`；仅滚轮区域 → `1000+1006`；都没有 → 关闭。fullscreen 的会话窗口**始终**产出滚轮与选区区域，因此恒定上报，不受 `ui.mouseControls` 影响——滚轮与拖选是基础能力（alternate screen 没有终端 scrollback，鼠标一关历史就不可访问）。该开关只决定要不要可点击控件：状态栏的模型/推理强度段与「回到底部」在关闭时都不产出区域，其中「回到底部」直接隐藏、首行保持空槽位。如果设置在会话菜单或 context 用量卡打开期间被关闭，浮层仍保留键盘焦点，但不再发布可选鼠标区域，旧状态栏和浮层区域也不能执行；标签浮层仍按基础交互处理。 配置同时导致后台标签重建和活动标签 footer 刷新时，后台重建不能代替活动帧刷新；共享提示的点击和滚轮派发还会检查实时鼠标开关，旧区域可拦截但不能执行或穿透。需要宿主终端的原生选择时按 Shift 拖拽，路由层在按下阶段就拒绝带 Shift 的事件。

command 语义通过一个常驻适配器保持既有行为：command 区域的 owner 是当前 command session 身份，只有与 live pointer consumer 一致时才派发，适配器本身不解释业务。

fullscreen 的 footer 首行是自己组合的槽位：跟随态空行，回看态显示「回到底部」控件（`composer` handler）；footer 行数、会话窗口高度与 footer 屏幕首行不随回看态变化。点击后经 `renderCoordinator.scrollTranscriptToBottom()` 重新发布帧，使控件区域在被点掉的那一帧内立即失效。

`render-fullscreen/footer/composer-surface.ts` 独立组合输入框、附属提示和状态栏；只读子 Agent 视图复用同一个 fullscreen 状态栏，但模型和推理强度只展示，不生成悬停或点击区域，视口滚轮和「回到底部」不受影响。编辑状态和输入逻辑仍共用。状态栏与「回到底部」自己产出文本和局部命中区域，`frame-layout.ts` 负责高度分配、平移、裁剪和合并；现有命令面板仍复用旧 renderer。inline 的 composer 不读取 fullscreen 渲染选项。

footer 与 inline 的逐行等价是 v1 的一致性目标，已经退休：fullscreen 允许逐面分化 footer 与 composer，只有 transcript 投影原语的复用仍然受约束。

区域集合与屏幕内容属于同一帧，因此**任何重绘都必须经 `renderCoordinator` 发布新帧**，包括 fullscreen 的会话窗口滚动（`scrollTranscript`）。命中只使用当前帧的区域集合：鼠标报告不带来源帧标识，能保证的是旧帧区域不再参与命中，而不是识别一条报告的来源帧。

fullscreen 的模型、推理强度与会话切换浮层都由 `render-fullscreen/overlay/status-line-popover.ts` 产出通栏矩形，由帧层合成，不占 footer 行数；三者共用同一份列表快照（标题、条目、右栏信息与 `当前` 徽标），列表溢出时底部给出 `6–12 / 12` 可见区间。`ctx` 段的 context 用量卡走独立快照（`kind: 'context-usage'`）与独立渲染器，只发布一条全屏遮罩区域，点击任意位置关闭。会话切换浮层只由状态行会话标题段点击打开，`ui.mouseControls` 关闭时不产出该区域；助手回合进行中点击只发一条本地提示、不打开浮层。浮层首行固定为「＋ 新建会话」动作行（不带更新时间与 `当前` 徽标），其后才是历史会话；打开时初始焦点仍落在当前会话行，动作行只能由显式导航到达（`Home`、上移键或滚轮上滚），因此 Enter 不会误触清空。提交动作行复用 `/clear` 的清理步骤，时序对齐 `switchSession`（清空先行、停止后台任务不阻塞重绘）——先取离开会话身份，再清空 records、压缩状态、排队消息与引用，随后停止该会话的后台任务——旧会话 journal 保留，仍可在同一浮层切回；候选为空时浮层照常打开，只显示动作行。面板紧贴 composer 上沿，可覆盖 spacer 以及其上的引用或排队提示，不改变 composer 配色，仅隐藏输入光标。`transcript/dim.ts` 降低会话前景对比度，不改原有底色；合成时矩形内的行被整行替换（前后各复位一次），**面板完全不透明**，矩形上下方的会话行仍可见。主题竖条和色带随焦点移动，方向键和滚轮都不提交。面板不改变窗口高度与视口偏移，其区域用屏幕绝对行表达，按「不可见的点击拦截区、菜单项」追加；倒序命中时优先选择菜单项，框外点击不会穿透。浮层打开时不暴露视口滚轮区域，仅在列表溢出时发布浮层内的滚轮区域；每次滚动复用方向键的单步焦点移动。

浮层由 `render-fullscreen/overlay/index.ts` 的 `renderFrameOverlay()` 统一选出并渲染：优先级固定为标签栏浮层 > 会话浮层 > 标签悬停预览，一帧至多一个；会话浮层未绘制（空列表、命令面板接管 footer）时位置让给预览。帧布局消费矩形、命中区域与实际绘制的会话浮层身份。列表菜单、用量卡、通知与预览各自产出自己的矩形，区别只在两个语义位（`takesFocus` / `dimsTranscript`）。列表菜单补齐到安全渲染宽度、压暗会话、隐藏光标并独占指针区域；通知卡片只占右侧列区间，不接管焦点或隐藏光标。鼠标交互开启时，整个通知卡片发布点击关闭区域，层级高于会话选区，但不发布遮罩或滚轮区域；从卡片外开始的拖选与视口滚轮仍可用。设置关闭时不发布卡片区域。卡片贴住会话窗口右下角，宽度上限 44 列，高度不超过窗口行数；空间不足时依次丢弃内边距、说明行，最后截断正文。只读 context 用量卡只发布全屏遮罩，不发布选项与滚轮区域。

通知投递有两条通道，由 `src/app/notice-emitter.ts` 统一持有（`record` 在入队时捕获会话身份并在排空时比对，`notify` 同步投影、没有待发状态）：`record()` 是可追溯事实，响应占用期间排队、结束后批量落盘；`notify()` 是瞬时反馈，立即投影且不写 transcript、journal、usage 或 provider 请求。分类由调用点显式决定——复制结果、选区复制失败、后台任务完成、模型与推理强度切换失败、provider 自动重试走 `notify`；后台任务运行期错误、授权 sidecar 失败、中断与压缩提示、skill 覆盖模型、工作流边界继续走 `record`。后台任务完成通知的主行保留有界命令摘要，说明保留退出码或停止原因与 `/tasks` 指引；fullscreen 不落盘，inline 回退为记录，任务终态仍由 `/tasks` 与 `status.json` 提供。判据是「三秒后消失会不会丢事实」。输出后端没有浮层出口时（inline），`notify()` 回退为 `record()`：主行与说明拼接成一条记录，成功/信息记 `local_notice`、警告/错误记 `error`，保留原有可见反馈与原因，不引入新的可见结构。

`src/app/fullscreen/ui-controller/notice-popover-controller.ts` 持有通知单槽、实例代次和剩余时长，不持有定时器。外壳沿用每 100ms 的 activity tick；只有当前通知实例确实出现在活动标签最后一张成功绘制的帧上才递减。标签浮层、其他输入消费者、后台标签或空间不足使其未绘制时暂停，恢复后继续剩余时长；差分为空的成功帧仍算已呈现。共享 painter 帧版本与终端尺寸使旧帧在其他标签绘制或 resize 后失效，新通知代次防止沿用被替换通知的呈现结果。逻辑会话代次阻止切换会话后旧通知复现；空白会话首次落盘不算切换。

控制器持有候选项、焦点和提交逻辑，`ActiveInputResolver` 从当前优先级最高的输入消费者取得至多一份会话浮层快照；只有没有输入消费者时才考虑通知。renderer 每帧读取一次，布局和鼠标区域共用快照。菜单点击和滚轮派发前验证其仍是当前消费者；通知点击还验证配置、帧、标签和实例，避免旧区域操作新通知。通知没有键盘能力，也不加入输入仲裁。

会话窗口的拖选复用同一套区域机制：窗口发布覆盖整个窗口的 `transcript/select` 点击区域（接管焦点的浮层打开时不发布，瞬时通知仍发布），路由层在左键按下时捕获发起方，按住左键移动与释放时不再要求命中原区域，单击不复制。终端明确报告无按键移动却仍有捕获时，按最后记录的范围收尾，不采用该移动坐标；非空范围复制一次，同时尝试一次关闭并恢复当前鼠标报告模式，但不保证所有终端都能恢复。新的按下、会话选区消费的 Esc、标签切换或原处理器失效会取消旧手势与自动滚动，不触发复制；普通重绘、滚动和瞬时通知不会单独取消有效拖选，也不通过超时推断释放。拖拽阶段是 `PointerHandler` 的可选入口，与 hover/点击分开，既有 handler 无需处理新阶段。选区以内容身份、内容内行和显示列定位，跨屏只保留选中行的纯文本及校验位置；边缘拖动不主动读取日志。职责分三层：`transcript/selection.ts` 只做纯计算（按显示列切片、宽字符整字保留、提取纯文本、给单行叠加选中背景——区间内每遇 SGR 重压一次、离开时恢复该位置本应有的背景，解析要整段跳过 `38`/`48`/`58` 的扩展色参数，`38;2;0;…` 里的 0 不是 reset）；`transcript/selection-controller.ts` 持有选区与拖拽状态、做屏幕坐标与内容位置换算，并实现 `FullscreenAppRenderer.selection` 端口；renderer 只负责在绘帧前同步几何、把高亮合进帧，以及在滚动后触发重钳制。高亮在会话行合成前叠加，接管焦点的浮层打开时不绘制，流式尾部不参与。选中文本由 fullscreen 装配的拖选处理调 `writeClipboardText` 写剪贴板，inline 后端没有该端口；Esc 先清选区再走中断链，启动、resize 恢复与投影重建一并清空。

fullscreen 还支持**整屏页面**：`src/render-fullscreen/pages/` 以 surface kind 分派页面渲染器，页面返回恰好「终端行数减去标签栏」行并把布局的 `windowRows` 置为 0，因此同屏没有会话窗口、footer 首行槽位与浮层，关闭后由下一次绘制恢复。审批全文阅读页是唯一的例外形状：它是 `choice` 的一个变体（`variant` + `messageExpanded`），同一个 surface 会在 footer 面板与整页之间切换，因此进不了按 kind 枚举的分派表；它在 kind 分派之前收口，入口仍只有 `renderPageSurface()`，呈现判定与预算推导统一读 `isPagePresentation()`。呈现方式是后端的决定，surface 数据与 command handler 都不携带该信息；未迁移的 kind 继续复用共享面板渲染器。页面内容区的可用行数由 `pageSurfaceBodyHeight()` 推导，视图端口用同一份预算与同一份投影计算滚动上界——`src/render/footer/resume-surface/preview.ts` 提供面板的「单行摘要」与页面的「角色行 + 折行正文」两种投影，两者与滚动上界共用同一实现。渲染只折可见窗口：`projectResumePreviewWindow` 折到 `start + height + 1` 行就停，多折的一行用来判断「下面还有」，因此不需要总行数也能给出准确的溢出提示并从过期偏移收敛到最后一屏；溢出指示不带计数，也不占正文行：页面把它右对齐到预览的说明行（`↑` / `↓` / `↑↓`），面板把它右对齐到预览栏头，预览列不再显示「x–y / N 行」。此前后端把首尾正文行直接换成「更多」，整屏翻页会跳过被盖住的那一行。滚动上界仍需要总行数，走全量的 `projectResumePreviewRows`，它按内容指纹做了单槽缓存（surface 每帧都是 `structuredClone`，数组引用不稳定，键由投影模式、列宽、记录数、总字符数与逐字符哈希组成），命中后连续帧（滚动、翻页）不再重折整篇预览；窗口投影命中同一份缓存时直接切片，只有首帧或缓存被另一种呈现方式顶掉时才走早停折行（实测 500 条 / 每条约 280 字的页面帧，首屏与末尾都稳定在 1.1–1.4 ms）。返回的数组可能被多帧共享，调用方只读切片。`/resume` 是第一个迁移的 surface：标题、宽终端双栏（窄终端单栏按焦点切换）、按「今天 / 昨天 / 更早」分组的会话列表、折行预览与无计数的溢出指示、翻页与首尾键位；删除确认仍使用独立 `confirm` surface，只改由通用确认页呈现，因此 `src/commands/` 的删除状态机不变。页面外壳不渲染页眉：十四个整屏页面（`/resume`、确认页、文件选择器、`/usage`、`/copy`、`/diff`、`/config`、`/agents`、`/mcp`、`/memory`、`/skills`、`/prompts`、`/hooks`、`/tasks`）都在首行显示标题，产品名与命令面包屑不再占行，省下的行全部交给主体，`RESUME_PAGE_CHROME_ROWS` 因此是 10。

`/usage` 也落在同一条页面分派上，但它是**第一个「交互方式也跟着变」的命令**：整屏宽终端同屏两栏（`按日总览` / `<MM/DD> · 模型明细`），移动选中日期时右栏立即跟随，因此不需要「进入明细 / 返回列表」的往返。这类差异不是纯布局，双栏同屏要求两栏各有窗口、活动栏决定方向键归属、当日模型必须随日期预取，所以它没有塞进共用 handler：`src/commands/fullscreen/` 单独提供 `FullscreenUsageCommandHandler`，由组合根按 `ui.renderMode`（`fullscreenBackend`）决定装配哪一套 handler 集合（`createFullscreenCommandHandlers` 按命令名替换，未列出的命令原样保留）。选择只发生在组合根，handler 自身不读后端；inline 的 `/usage` 仍是原来的「日期视图 / 当日模型视图」两张卡片，一行代码都没改。两栏高度不同（右栏要先让出当日摘要与表头），窗口与滚动上界由 `src/render/footer/usage-surface/page-windows.ts` 单点推导，`surfacePageMetrics` 按 `surface.view` 选栏，页面渲染器按 `surface.view` 决定焦点与窄屏可见栏——surface 不新增视图字段，`modelOffset` 是唯一的增量（单栏面板继续用 `offset`）。日期行按 footer 相对行发布 `command_usage_day`，日期栏发布 `list` 滚轮区域（逐天移动选中并刷新模型栏），模型栏发布 `secondary` 滚轮区域（只移动窗口）。

`@` 文件选择器是第二个迁移的 surface（`pages/file-picker-page.ts`），数据仍然只有 `FilePickerCommandSurface`：标题、绝对 `currentDir` 路径行、`@` 过滤行、栏头、双栏主体、已选路径托盘与键位行都从 `entries` / `previewLines` / `selectedPaths` / `query` 派生，控制器与 surface 类型没有为页面新增字段（唯一的改动是 `surface.title` 由 `Paths` 改为 `选择文件`，inline 面板标题随之本地化）。它首行即标题、不渲染页眉，外壳比 `/resume` 多两行（路径行、查询行）与一行托盘，所以在页面模块内自带行号常量，不复用假设「页眉 + 底部只有规则与键位」的 `rowBodyBottom` / `rowRuleBottom`；预览正文高度 `rows - 13`（有 notice 时再让一行）同时是 `pageSurfaceBodyHeight()` 的返回值与 `calculateFilePickerPagePreviewMaxScroll()` 的分母，正文折行由面板与页面共用的 `createPreviewBodyRows()` 提供。列表与预览的主体高度不同（列表从预览标题那一行就开始铺条目），因此两个 pane 各自按真实可用行数投影。notice 在条目为空时改由左栏说明承担，避免同一句失败原因出现两次。

`/copy` 复用同一套页面外壳（`pages/copy-page.ts`），但列表与预览的主体高度不同：列表从 `ROW_BODY` 一直铺到正文末行（`rows - 7`），预览列还要先让出标题、元信息与空行（`rows - 10`，有 notice 时各再减一行）。两个高度都由 `src/render/footer/copy-surface/preview.ts` 的同一份行号推导给出：`COPY_PAGE_PREVIEW_CHROME_ROWS = 10` 同时是 `pageSurfaceBodyHeight()` 的返回值与页面滚动上界的分母，`projectCopyPreviewRows()` 是面板右栏与页面预览共用的折行投影——预览只按屏幕宽度折行，不解析 Markdown、不加语法高亮，保证屏幕上核对的内容等于写进剪贴板的原文。列表窗口仍复用面板的 `createSelectedWindowRows`（溢出时首/末行换成「更多」，且该行不发布点击目标），消息行发布 `command_copy_message`；列表列发布 `list` 滚轮区域（逐项移动当前消息、不改勾选），预览可见时发布 `secondary` 滚轮区域，与面板一致；窄终端只显示焦点栏。`PageUp`/`PageDown` 与 `Home`/`End` 落在共用 `CopyCommandHandler`：内容焦点按一屏或首尾滚动原文，列表焦点按固定步长（10）移动当前消息，handler 不读终端尺寸；键盘移动当前项与页面里的第一次点击同口径地重置预览偏移。inline 面板的提示行也随内容溢出补出 `PgUp/PgDn 翻页`，并按面板可用列宽逐级收起换栏与选择说明（最窄一档仍保留退出键）；提示以外的逐行输出不变，surface golden 继续作为基线（其 fixture 带 notice，不渲染提示行）。

`/diff` 也走整屏页面（`pages/diff-page.ts`）：文件列表按目录分组，行内给出 `M/A/D/R` 类型字母与 `+n −n`；详情列依次是文件名 + 中文类型、目录（重命名显示旧路径 → 新路径）与 hunk 行。详情行投影、布局解析与滚动上界都在 `src/render/footer/diff-surface/projection.ts`：`resolveDiffLayout()` 按 `auto/unified/split` 与详情列宽决定本帧布局，面板、页面与视图端口共用；`auto` 沿用面板既有的 56 列单元格阈值，手动并排要求详情列宽 ≥68，宽度不足时渲染回退 unified 但保留偏好。`v` 的偏好存在视图态（`SurfaceViewSnapshot.diffView`），由 `SurfaceViewStore` 持有、`CommandViewPort.toggleDiffView()` 表达切换意图，handler 不读终端尺寸；inline 面板与 fullscreen 页面都生效，且只在可并排时列进提示。详情可见行数为 `rows - 10`（有 notice 再减一行），与 `pageSurfaceBodyHeight()` 和上界推导同源；文件行发布 `command_diff_file`，列表列发布 `list` 滚轮区域（逐项移动当前文件），详情发布 `secondary` 滚轮区域。页面不做跳 hunk；提示按宽度降级。

`/agents` 复用同一套页面外壳（`pages/agents-page.ts`），并且是第一个**只有呈现方式变化**的管理类页面：`src/commands/agents-command-handler.ts`、`src/types/command/agents-surface.ts` 与 inline 卡片一行未改，迁移只落在 `isPageSurface()` / `pageSurfaceBodyHeight()` / `renderPageSurface()` 三处注册。页面行号与 `/config` 同构（标题、来源 Tab strip、规则、空行、栏头、栏头下空行、主体、规则、键位行），列表主体为 `rows - 8`、子层级为 `rows - 7`，两个算式由同一组外壳常量推导，渲染器与 `pageSurfaceBodyHeight()` 共用；列表层级在安全宽度足够时左右分栏（`Agent 列表` + 焦点项计数 / `详情`），窄屏改为列表 + `当前项` 摘要堆叠，摘要行数上限比卡片多两行。主体由 `src/render/footer/agents-surface/body.ts` 的 `projectAgentsBody()` 单点投影：焦点窗口、分区标题、工具与 Skills 的多选标记、行内字段与 instructions 编辑器光标都在共享层实现；inline 卡片（`agents-surface/renderer.ts`）只负责加 `│ … │` 外框，页面只负责页边距、栏头与消息位置，因此同一份状态在两种呈现下不会给出不同的截断位置或光标列。页面摘要不再沿用卡片的单行投影，而是按栏宽流式折行：短字段贪心共行，长描述在单词边界折行，路径这类无空白长值保留尾部并加省略号，摘要超出可用行数时末行标注剩余行数。页面随后在摘要字段之后以 `正文` 标签起、按当前栏宽折行显示选中自定义 Agent 的 Markdown 正文（分栏用右栏宽度、堆叠用单栏宽度；超出剩余行数时末行标注还有多少行，列表条目不足时省下的行也交给正文）；正文来自 `AgentsCommandSummary.instructionsPreview`——handler 只投影有界预览（1200 字符，超限追加「其余 N 字符未预览」），避免每帧折行整篇定义；内置 prompt 不虚构。正文块存在时预算先给它保底行数，长摘要把自己截断而不是把正文挤成 0 行。`name`/`description` 行内编辑与 `instructions` 在页面上返回真实终端光标（列 = 页边距 + 焦点竖条 + 标签列宽 + 值内偏移），这是页面第一次需要光标定位。页面不发布点击与滚轮区域，`AgentsCommandHandler` 也没有 `handlePointer` / `handleWheel`，鼠标交互开启时该页面仍只有键盘；若要接入指针，`command_agents_row` 与 `command_agents_tab` 是自然的 target 形态。`surfaceHint()` 的 `agents` 分支继续是键位文案的唯一来源，页面只做安全宽度裁剪与弱化着色。

`/mcp` 是第二个只有呈现方式变化的管理类页面（`pages/mcp-page.ts`）：外壳与 `/config` / `/agents` 同构（标题、规则、副标题、空行、栏头、主体、规则、状态行、键位行），多出的那一行是**层级副标题**——总览给 server 数量与全局开关，server 层给「草稿 transport · 当前运行」，集合子视图给 arg 顺序与密钥掩码语义，错误层给问题数与草稿保留状态；副标题、状态行与运行态文案全部由渲染层按 canonical 取值本地化，handler 不携带文案。主体高度 `mcpPageBodyHeight()` 与 `pageSurfaceBodyHeight()` 同源：总览与清单多出栏头与栏头下的空行两行（`rows - 9`），其余层级 `rows - 7`。总览在正文宽度 ≥ 87 列时左右分栏（`Servers` + 焦点位置 / `概览`），右栏来自新增的 `McpCommandServerSummary`：选中 server 的运行态、transport、三类计数、只读工具数、capabilities 与诊断；焦点落在全局开关或动作行时右栏留白，而不是猜测「最近看过的 server」。窄屏退回单栏列表，行尾恢复 `detail` 串。清单视图复用同一条分栏，右栏是选中条目的只读明细（`note`），因此不需要新增 `inventoryDetail` 视图。server 表单与集合子视图是单栏定宽标签列，值列在剩余宽度内贴右（与动作行提示落在同一条右边线），行内编辑在页面上返回真实终端光标（列 = 页边距 + 焦点竖条 + 前缀 + 标签列 + 间隔 + 值列内前导偏移 + 缓冲内偏移），密钥缓冲只投影固定掩码、空缓冲显示「留空不改动」占位。长列表复用 `createSelectedWindowRows`，溢出时首/末行换成「↑/↓ N 更多」，因此不再受 inline 卡片的 8 行硬顶限制；保存失败的问题列表按宽度折行，超出预算时末行标注剩余行数。总览右栏按主体可用高度铺满，不被左列表行数截断；状态行按「错误 > 成功反馈 > 诊断」取值，诊断优先落在概览栏，只有右栏预算放不下全部诊断时才由状态行补首条，因此同一个诊断不会重复也不会消失。视图条目集合为空时（例如清单尚未缓存）主体首行显示 `emptyLines` 或兜底说明，空集合的栏头不再显示 `1 / 0` 这类位置标签。页面不发布点击与滚轮区域，`McpCommandHandler` 也没有 `handlePointer` / `handleWheel`，鼠标开启时该页面仍只有键盘。

`/memory` 是第三个只有呈现方式变化的管理类页面（`pages/memory-page.ts`）：外壳与 `/agents`、`/mcp` 同构（标题、规则、副标题、空行、栏头、主体、规则、状态行、键位行），列表层（user memory 与 agent catalog）在正文宽度 ≥ 87 列时左右分栏，右栏是焦点条目的完整内容与所属范围/状态/条目数——它来自新增的 `MemoryCommandPreview`，因为列表行只有截断后的单行预览，而详情层的 `detailContent` 复用会把全文带进 inline 卡片并改变 golden；焦点落在动作行时右栏留白，不沿用上一项。一级菜单的 `3 items` 改为按 `itemCounts` 本地化成 `3 条`，与 inline 卡片读同源计数但各自呈现。详情层把 `正文` 标签、右侧可见行区间与底部动作行分开：正文按正文宽度折行，`PgUp/PgDn` 通过视图端口滚动（`surfaceScrollMetrics` 的 memory 分支与页面共用同一份 `memoryPageDetailWindowSize()`），进入另一条记忆或返回列表时把阅读位置归零；行数不足时不显示区间与翻页提示。编辑层（单字段与 catalog 三字段表单）在页面上返回真实终端光标，catalog 新建的第三个字段按段落编辑（surface 的 `catalogForm.fields[].multiline`），键位提示仍来自 `surfaceHint(surface, {pannable})`。页面不发布点击与滚轮区域，`MemoryCommandHandler` 也没有 `handlePointer` / `handleWheel`。
`/skills` 是第四个只有呈现方式变化的管理类页面（`pages/skills-page.ts`）：`src/commands/skills-command-handler.ts`、`src/types/command/model-skills-surface.ts` 与 inline 卡片一行未改，迁移只落在 `isPageSurface()` / `pageSurfaceBodyHeight()` / `renderPageSurface()` 三处注册。外壳是「标题（右对齐 `启用/总数`）+ 规则 + 副标题（策略说明 + 列表可见区间）+ 空行 + 表头 + 主体 + 规则 + 键位行」，主体高度 `rows - 7`。宽终端在正文宽度 ≥ 91 列时分栏：左栏是 `状态 / Skill / 来源 / 模型 / effort` 五列表格（活动字段的列头加粗，选中行的该列取值带 `‹ ›`；行首两列留白由栏头与所有数据行共用，焦点竖条只占用其中一列，因此聚焦不会推动正文），右栏是焦点 skill 的预览——名称、来源与启停、按右栏宽度折行的描述，以及 `模型：` / `effort：` 两条**显式**策略（覆盖了才写「（固定）」，未覆盖写「当前模型」/「模型默认」，不推断有效值）；五列表格装不进主从双栏的 28–42 列，因此左栏比例单独给出（59–84 列、`contentWidth ≥ 91`）。窄终端退回 `圆点 / Skill / 活动字段 ↔` 三列，并把预览压到列表下方（主体高度不足时预览只留 3 行）。列表溢出时副标题右侧给出 `1–5 / 12` 可见区间，窗口由选中项推导，不再使用卡片的 `↑/↓ N 更多`。空态直接铺 surface 的 `emptyLines`（说明 + 两个目录模板），不显示表头与计数；极小终端退化为 `Resize terminal · Esc`。`surfaceHint(surface, {width})` 的 `skills` 分支按列数逐级收起说明与次要动作，inline 卡片不传宽度，因此卡片输出仍是完整提示。页面不发布点击与滚轮区域，`SkillsCommandHandler` 也没有 `handlePointer` / `handleWheel`；本轮不实现 `PgUp/PgDn` 与首尾跳转。

`/hooks` 是第五个只有呈现方式变化的管理类页面（`pages/hooks-page.ts`）：`src/commands/hooks-command-handler.ts`、`HooksCommandSurface` 与 inline 卡片一行未改，迁移只落在 `isPageSurface()` / `pageSurfaceBodyHeight()` / `renderPageSurface()` 三处注册。外壳是「标题（层级 · 事件 + 右对齐计数）+ 规则 + 副标题 + 空行 + 栏头 + 主体 + 规则 + 状态行 + 键位行」，主体高度列表层 `rows - 9`（多出栏头与栏头下的空行）、详情层 `rows - 7`。events 与 entries 在正文宽度 ≥ 75 列时左右分栏，左栏 37–48 列：这个下限比主从双栏的 28–42 更宽，因为 24 列的 `assistant_turn_cancelled` 加上 `0 个 Hook` 需要 35 列，用共用比例会在 100 列终端把最长事件名截成省略号。右栏是焦点项摘要——events 给焦点事件下的 Hook 清单（`entries` 本来就属于 `selectedEvent`，不需要新字段；条目标题一行、命令按栏宽折行，分栏下限 35 列也能读完整句），entries 给焦点 Hook 的完整命令、启停与超时；窄终端 entries 把摘要压到列表下方（3–5 行），events 只保留列表，宽 80 列时不再浪费半屏。列表窗口溢出时栏头给出 `1–7 / 11` 可见区间，因为「添加 Hook」「保存更改」也是可聚焦行，被窗口挡住的保存行不能无声消失。entryDetail 单栏：`命令` 标签行右侧给出 `第 a-b 行 / 共 N 行`，命令正文吃满扣除固定行后的全部余量（24 行终端能读 9 行，inline 卡片只有 2–3 行），`←/→` 仍按行滚动；余量不足两行时先让出分隔线，正文预算为 0 时标签显示 `共 N 行（当前高度放不下）`，这套口径由 `hooksPageDetailLayout()` 单点给出（同时返回可见行数与分隔线可见性），`surfaceScrollMetrics` 的 hooks 分支按 `presentation === 'page'` 取页面的折行投影与窗口行数，因此末行必然可达。状态行按「保存错误 > synthetic test > 首条配置诊断」取值，诊断总数落在副标题右侧，同一份原因不会同时占两行；测试文案与 inline 共用的 `模拟测试：运行中/成功/失败/超时` 来自 `hooks-surface.ts` 的 `hooksTestStatus()`。行内编辑在页面上返回真实终端光标（命令与超时），多行缓冲按单行投影，因此不改变 handler 的编辑模型；`Esc` 按「编辑 → 条目详情 → 条目列表 → 事件总览 → 关闭」逐层返回，条目列表与事件总览共用同一份草稿，只有事件总览这一层会关闭面板；键位提示由 `surfaceHint(surface, {width})` 按列数逐级收起次要动作，inline 卡片不传宽度仍是完整提示。页面不发布点击与滚轮区域，`HooksCommandHandler` 也没有 `handlePointer` / `handleWheel`；本轮不引入 `PgUp/PgDn`、`dirty` 未保存徽标与多行命令编辑（后者需要 `INSERT_NEWLINE` 进入 handler）。
`/tasks` 是第六个只有呈现方式变化的管理类页面（`pages/tasks-page.ts`）：`src/commands/tasks-command-handler.ts`、`TasksCommandSurface` 与 inline 卡片一行未改，迁移只落在 `isPageSurface()` / `pageSurfaceBodyHeight()` / `renderPageSurface()` 三处注册。外壳是「标题（右端任务总数）+ 规则 + 副标题（`快照 · r 手动刷新` + 右端运行中数量）+ 空行 + 栏头 + 主体 + 规则 + 状态行 + 键位行」，主体高度列表层 `rows - 9`、详情与停止确认层 `rows - 7`。列表层在正文宽度 ≥ 87 列时左右分栏，几何直接复用 `resolvePageMasterColumns()`：任务行没有 `/hooks` 那种 24 列长名称的宽度下限，28–42 列足够放下「状态徽标 + 命令摘要 + 贴右耗时」；右栏是焦点任务的完整命令（按栏宽折行、上限 3 行）、状态与耗时、`日志尾部` 与最后 3 行日志。窄终端让列表铺满宽度，**不**把摘要压到列表下方——任务行本身已带状态、命令与耗时，堆叠预览只会把列表挤到 3 行。列表窗口溢出时栏头给出 `1–11 / 12` 可见区间。详情层单栏：`状态 · 耗时` 一行（终态追加退出码或停止原因）、`命令` 标签与按词折行的正文（上限 `min(6, floor(主体/3))`，超出标剩余行数）、`日志` 标签与保留尾部的路径，剩余全部高度给日志窗口；窗口不足时**保留尾部**并在标题行右端标 `末 8 / 12 行`，预算为 0 时标 `共 N 行（当前高度放不下）`，`logTruncated` 时报 `仅尾部 N 行`——本轮没有滚动键，被裁掉的头部比尾部更不重要，而 inline 的「日志尾部」语义也不该在页面上变成「日志开头」；放不下「标题 + 一行正文」时先放弃日志路径这两行，把行数让给日志本身。停止确认层复用详情主体，末尾追加空行与 `停止任务？` 加折叠命令，不画按钮条、不引入 `←/→`——`Enter` 确认、`Esc` 取消已是 handler 的全部语义。状态行只承载 `error`（停止未生效、任务已不在快照中），`logUnavailable` 留在日志窗口区首行，同一份原因不会出现两次。标题不读 `surface.title`（它已含 `(8)`），计数由 `tasks.length` 现算；状态徽标本地化成 `运行中` / `未托管` / `已完成` / `已停止`，**不**复用卡片的 `formatTaskState()`——卡片刻意保留 `[running]` / `[exited 0]` 以便与 `status.json` 对齐，两套措辞服务两种读者，卡片与页面只共用 `taskIdOf`（选中项按领域身份解析）与 `formatElapsed`（耗时口径）。页面不发布点击与滚轮区域，`TasksCommandHandler` 也没有 `handlePointer` / `handleWheel`；本轮不引入 `PgUp/PgDn`、`Home/End` 与停止确认的动作条。
`/config` 是第一个**交互方式随整屏页面改变**的配置类命令（`pages/config-page.ts`）：fullscreen 页面为 4 Tab（常规 / 模型与 Provider / 工具 / 外观），常规页按「设置分组 + 字段」双栏呈现，`view.focusedPane` 复用为分组/字段焦点；数值行 Enter 进入内联编辑（首次输入替换原值），沙箱作为常规 Tab 的子面板，`Esc` 按「编辑/确认 → 子页面 → 字段 → 分组 → 关闭」逐层返回。模型页复用既有 `ConfigPanelMode` 状态机，页面把当前 mode 投影为「Provider 列表 + 详情」；外观页携带完整 `TuiTheme`，直接复用主界面的 user/assistant Markdown、tool pair、boxed composer 与状态栏渲染生成示例会话，Enter 仍立即应用主题。fullscreen handler（`src/commands/fullscreen/config-command-handler.ts`）不复制领域状态机，而是组合共享 `ConfigCommandHandler` 的公开 `handleEvent`，只拦截常规页的分组导航、内联编辑与 Esc 层级；inline 面板保留原有键盘语义，只把 Tab strip 改为 4 项并在常规页增加「沙箱设置」入口行。

fullscreen 的用户问题不再使用带边框的通用 choice card。`ChoiceCommandSurface.variant === 'question-surface'`（仅由 `UserQuestionPrompt` 声明）会在 `render-fullscreen/footer/surface.ts` 的 footer 组合入口中被分派到 `choice-surface/question.ts`：多题 tab strip 的每个可见 tab 是独立可点候选并声明 `highlight`：hover 只在 tab 文本片段上铺一档与页面列表行同源的浅底色，不切题、不动草稿与校验信息，点击才切到该题或提交页；当前激活 tab 保持强调色、不叠加底色。全宽底部 footer surface 保留 transcript、tab、问题正文、选项 label、焦点说明预览和 Other 光标，内容高度受 footer 预算约束，至少为会话窗口保留 `MIN_TRANSCRIPT_ROWS`。焦点说明在列表下方按内区宽度折行，使用选项完成排版后的剩余预算；预算不足时在最后可见行以省略号截断，不提供独立详情页。该 surface 不接管焦点，也不是 overlay；question surface 活跃时 screen 层的 transcript wheel region 仍照常发布，滚轮落在 transcript 按视口语义回看，落在 surface 选项/tab/提示行不改变草稿。第一版不注册 PgUp/PgDn，inline 和其他 choice 使用方继续走共享 card renderer。

fullscreen 的工具审批同样离开圆角卡片：`ToolApprovalPrompt` 声明 `variant: 'permission-surface'`，并在有受信任预览时附加 `messageMeta`（当前工作目录）与 shell 命令的 `messageSyntax`。`choice-surface/permission.ts` 渲染无边框全宽面板：`PERMISSION · <来源>` 标题、`命令` 分区头与右对齐工作目录、shell 正文的 `$ ` 首行与续行悬挂缩进、整行 `selectionBackground` 焦点项、`▌` / `●○` marker、选项窗口化时的 `n/total` 计数，以及反馈输入在宽屏同行、窄屏换行两种排布。正文使用结清固定行后的全部剩余预算，只有真正放不下时才在末行标注剩余行数；面板本身不持有滚动状态，也不显示滚动条。正文可能被截断时按 `i` 进入只读阅读模式：fullscreen 用整屏阅读页（标题、上下分隔线、窗口化正文、键位/位置行），inline 用受 footer 预算约束的圆角卡片；`i`/Esc 返回面板且不决议，↑↓/PgUp/PgDn/滚轮滚动，位置行给出可见区间与总行数，滚动偏移存在 `SurfaceViewStore` 的 `preview` 域，surface 只带 `messageExpanded` 标记。审批的选项集合、默认焦点、键位、单击决议与反馈输入语义完全不变，inline 与 `question-surface` 的可见输出也不受影响；`messageMeta` / `messageSyntax` 只被 permission surface 读取。

fullscreen 的 `/status` 同样由 `renderFullscreenFooterSurface` 分派到 `footer/status-surface.ts`：全宽贴底 footer surface 保留 transcript，使用无括号页签和主题底色，宽屏把运行信息与账户用量并排，窄屏按阅读顺序堆叠。surface 页签点击遵守鼠标开关，正文滚轮只滚动 status 页；transcript 滚轮仍由 fullscreen 视口处理。surface 渲染与 `SurfacePolicy.scrollMetrics` 共用 `projectStatusSurface` 的正文高度和滚动上界，避免 surface 末行滚不到。status 换页使用 `Tab` / `Shift+Tab`，不再使用左右键；inline 仍使用旧卡片，只同步键位语义。

fullscreen 的 `/context` 由 `renderFullscreenFooterSurface` 分派到 `footer/context-surface.ts`：全宽贴底 surface 保留 transcript，宽屏把用量总览与分类明细并排，窄屏按总览、明细堆叠；不渲染 composer 或 status line。surface 最多占用 16 行，内容不足时先省略 Memory/Skills 子项，再省略分类明细。它不引入滚动状态、滚动 metrics、滚轮区域或点击区域，操作逻辑与 inline 一致：任意非 `EXIT` 键关闭；inline 继续使用现有 context card。

fullscreen 的 `/effort` 由 `renderFullscreenFooterSurface` 分派到 `footer/effort-surface.ts`：`EffortCommandSurface` 是全宽贴底、无边框的 footer surface，保留 transcript，不渲染 composer 或 status line。标题行显示 `/effort · <model>` 与已应用的 `当前 <档位>`，轨道显示 `◂` / `▸`、档位点、当前预览 knob 与渐变；标签行在宽度足够时显示全部大写档位，否则只显示当前预览档位；说明行跟随预览档位，末行给出 `Enter 应用` / `Esc 取消`。`appliedIndex` 与 `selectedIndex` 分离：方向键、轨道 hover/点击只移动预览，Enter 才调用 `selectEffort`，Esc 直接关闭；fullscreen 专属 handler 只替换无参数路径，`/effort <级别>`、配置错误与保存失败继续复用共享 handler。inline 继续使用原 scale 卡片与纯键盘语义。

指针到达窗口边界时由 `fullscreen/selection-autoscroll.ts` 按 50ms 一行继续滚动，`scrollTranscript` 的单行步长与「是否真的滚动」返回值是它的节奏与停止信号——滚到缓冲头/尾、指针回到窗口内、释放、Esc 与退出都会停表。上下边界不对称：窗口下方有 footer，`row > windowRows` 就是越界；窗口首行就是屏幕首行，终端最小只报到第 1 行，向上越界只能用「停在首行且本次拖拽到过更下方」推断。滚动会换掉整个窗口，因此那一帧在重建窗口之后、合成之前按记录的原始指针重算选区头；越界期间鼠标列不生效，边界行整行选中。释放后原始指针被丢弃，高亮只按缓冲行跟随文本。

alternate screen 的生命周期收敛在 `setupTerminal` / `cleanup`：进入发生在首帧之前，退出按「停鼠标 → 停 bracketed paste → 离开 alternate screen → 显示光标 → 复位样式」顺序执行，正常退出、`Ctrl+C`/`Ctrl+D`、信号与前台更新前的收尾共用该路径。headless `--once` 不创建 terminal，因此不受影响。

assistant 的 Markdown 支持位于 render 层，不改变 transcript、agent 或 persistence 的事实模型。`src/render/markdown.ts` 使用项目内轻量 parser 按行扫描文本，识别常见 LLM 输出子集：heading、paragraph、无序/有序列表、blockquote、horizontal rule、inline code、bold、italic、links、fenced code block 和 GFM 风格 pipe table。不支持完整 CommonMark、HTML table、rowspan/colspan、复杂 nested block table cell 或语法级完美高亮；无法识别的语法会安全降级为普通文本。

```mermaid
flowchart LR
    accTitle: Markdown rendering projection
    accDescr: The diagram shows raw assistant Markdown staying in transcript records while render markdown projects it into terminal lines.

    raw["assistant raw Markdown"] --> record["TranscriptRecord.text"]
    record --> blocks["renderAssistantBlock / pending preview"]
    blocks --> markdown["renderMarkdownLines"]
    markdown --> syntax["syntax-highlight spans"]
    markdown --> inline["markdown-inline spans"]
    markdown --> table["markdown-table layout"]
    syntax --> wrap["visible width wrap"]
    inline --> wrap
    table --> wrap
    wrap --> ansi_lines["ANSI styled terminal lines"]
```

表格渲染拆在 `src/render/markdown/markdown-table.ts`，避免 Markdown renderer 变成单文件引擎。parser 只在连续 header + delimiter 被确认后生成 table block；streaming boundary scanner 与最终 parser 共享 fence/table 判定，并保留 draft 末块、table header candidate、未闭合 fence/table，以及 table 后仅有空白行的部分。只有后续非空 block 到达后 table 才成为稳定 source prefix，避免新增 row 改变已经焊入 scrollback 的列宽。table renderer 支持有/无外侧 pipe、escaped pipe、对齐、row cell count 归一化、中文宽字符 display width 和 cell wrap，使用无外框 Unicode 内部分隔线，表头下方和每个逻辑行之间各有一条，单元格换行产生的续行不切断，因此 b 行正文渲染为 2b + 1 行；终端过窄时降级为普通 pipe 文本投影。

代码块遵循用户体验约束：fenced code block 不画边框、不做卡片、不显示语言标签，只把代码内容直接高亮并保留原始缩进。`src/render/syntax-highlight.ts` 提供 render-only 的通用跨行高亮器，以完整 code block 为输入维护未闭合字符串和块注释的跨行状态，输出 semantic `StyledSpan[]` 再复用 display-width aware wrapping。代码块内部不解析 inline Markdown。streaming 中遇到未闭合 fenced code block 时，renderer 把 fence 后内容视为持续到 draft 末尾的代码块。

Render theme 在 app 创建时从独立用户级 `~/.echo/theme.json` 读取一次，并通过 `RenderState.theme` 传给 footer layout、banner、transcript block、pending preview、Markdown renderer、syntax highlighter、tool message renderer 和 destructive resize replay。`src/config/theme-config.ts` 只负责 theme 数据模型、默认值、内置 JSON、读取、归一化和 base theme 保存；`src/render/colors.ts` 集中负责 color/style 到 ANSI 的应用 helper。Theme 使用区域化 semantic token，包括 `footer`、`blocks`、`markdown` 和 `syntax`；默认值由代码内常量提供并保持现有 cyan/gray 默认视觉，默认启动路径不读取内置 theme JSON。内置 theme 以完整 JSON 放在 `src/config/themes/`，构建时复制到 `dist/src/config/themes/` 并随安装包发布，供配置中心“外观”Tab 列举和切换；其中 `default-light`、`macaron`、`paper-light`、`porcelain`、`rose-dusk`、`solarized-light` 和 `spring-mist` 面向浅色终端。`theme.json` 根字段 `theme` 表示内置 base id；缺失或无效时回退 `default`，同文件中的区域 token 继续作为 override 合并到 base 上。主题确认只更新根字段 `theme`，保留 override，并通过 `AppContext.setTheme()` 更新当前进程 theme 后触发 destructive resize recovery。配置文件缺失、JSON 无效或局部 token 无效时回退默认值，不写 transcript error。

Theme color 只支持 RGB/hex 和 ANSI 256 色。代码块 syntax highlight 是 render theme 的 `syntax` 分组；`apply_patch` tool result 中 added/removed 行背景是文件修改事实语义色，固定在代码中，不开放给 theme 覆盖。

`md` / `markdown` fenced code block 有一个保守例外：如果 fence 内容包含有效 pipe table header + delimiter，renderer 会 unwrap fence 并按 Markdown table 渲染。非 table markdown fence 保持代码块语义，非 markdown fence 永远不 unwrap。

## 终端区域示意

```mermaid
flowchart TB
    accTitle: Terminal region layout
    accDescr: The diagram separates existing terminal scrollback from the app-owned region that can be redrawn from append-only transcript records and current footer state or command surface.

    history["用户已有 terminal scrollback"] --> owned["app-owned region"]
    owned --> banner["echo_tui banner"]
    banner --> transcript["transcript projection"]
    transcript --> pending["pending preview 可选"]
    pending --> working["working 行可选"]
    working --> divider["footer divider 固定 1 行"]
    divider --> footer_surface{"footer input surface"}
    footer_surface -->|普通输入态| composer["boxed composer 3 到 N 行"]
    composer --> slash_suggestions["slash suggestions 可选"]
    slash_suggestions --> status_line["status line 固定 1 行"]
    footer_surface -->|命令/授权/问题/选择器态| command_surface["command surface: info / select / resume / skills / mcp / memory / hooks / scale / choice / confirm / config / context / usage / status / copy / file_picker / diff"]
```

区域含义：

| 区域 | 行为 |
| --- | --- |
| terminal scrollback | 应用启动前已有内容默认不清空；但列宽变化或行数压缩的 destructive recovery 会清理它 |
| app-owned region | 应用启动后自己绘制的可见区域，可按当前宽度重绘；列宽变化或行数压缩时整体重建 |
| banner | 启动文本，不自带底部分割线 |
| transcript records | user、assistant、本地 error/local_notice/compaction_notice、reasoning_summary、shell、tool_call/tool_result 和 provider-private extension 等已提交消息，内容只追加不改写；压缩后内存只驻留活跃后缀，旧原文仍在 journal |
| pending preview | assistant thinking/streaming 或 shell 输出进行中时显示，可重绘；正文保留未稳定 Markdown 尾部，reasoning 只保留最后一个仍可能增长的视觉行，极端高度不足时才折叠该尾行；shell 运行期的命令行与完整行已进入 terminal scrollback，pending 只保留未确定尾部 |
| working 行 | 首个 token 后固定渲染在 pending 下方、divider 上方，显示本轮已耗时，覆盖 streaming、工具执行、授权、用户问题和 continuation 等待 |
| footer divider | composer 或 command surface 上方固定 1 行弱强调分割线 |
| composer | 默认输入编辑区投影为顶满 terminal safe width 的 boxed composer，保留 `> ` 前缀；空输入时显示 placeholder，不进入 composer state |
| slash suggestions | 普通输入态下可选显示在 composer 和 status line 之间；展示 slash 命令、enabled skill 和描述 |
| status line | 普通输入态下固定 1 行 segmented 状态条，左侧模型/effort/项目并在末尾追加输出速率，右侧 `ctx <used>/<window>` 与 ready/plan/shell/pending 状态；模型、推理强度、会话标题、目录、context usage、`TOOLS all` 与输出速率七段可通过 `/config` → 常规 → 状态栏显示项逐项关闭，运行模式段与中断提示固定保留。宽度不足时按 `rate → approval → dir → ctx → title` 逐段放弃展示信息，并在每步重新尝试左右对齐；模型、推理强度、运行状态与中断提示不参与丢弃，其中会话标题段是会话切换浮层的唯一入口，因此排在最后——agent loop 期间宁可先收起目录与占用信息，也不让可点控制无声消失，且任一行都保留分段样式，不会退化为整行单色 |
| command surface | 命令会话、工具授权、用户问题、文件选择器或 MCP 诊断活跃时占据 footer 输入区的可见 surface |

消息标记：

| 状态 | 前缀 | 行为 |
| --- | --- | --- |
| 用户 transcript | `▌` | quote-style 竖条前缀，整行灰底；多行内容保留同样前缀，并在后续 assistant 区域前留一行空白 |
| assistant pending | `◇` | thinking 时显示点阵 spinner；`streaming` 保留未稳定 Markdown 尾部，`reasoning_streaming` 保留最后一个仍可能增长的视觉行；activity tick 把更早内容逐步移入 terminal scrollback |
| assistant transcript | `◆` | 完成后仍追加包含完整 source 的 record；renderer 只补写尚未展示的正文并恰好追加一次 block suffix |
| error transcript | `✕` | 本地失败反馈，可持久化和恢复，但 provider converter 不发送给模型 |
| local notice / compaction notice | `◇` | 本地状态提示，例如 response 被中断或上下文已压缩；可持久化和恢复，但不发送给模型 |
| reasoning summary transcript | `◇` | 正常流程只由 provider complete 落盘一次完整摘要，失败或中断可保存 partial；正文开始前的完整视觉行可先焊入 scrollback，首个正文 token 会关闭 reasoning 实时显示，迟到尾部只进入完整 record、不插入正文。`showReasoningSummary=false` 时 transient footer preview 可见但不焊入，record 持久化后也不重放 |
| shell transcript | 无前缀 | shell/shell-local 模式的本地命令与输出，整体使用 shell 强调色；运行期命令行与稳定行先行进入 scrollback，完成时只补写剩余投影；`shell` 模式带 `includeInContext` 会进入 provider 上下文 |
| tool transcript | `◆` / `⎿` | tool_call/tool_result 成对投影；bash、apply_patch 等按 `tool_result.details.kind` 专用显示，原始结果仍保存在 transcript |
| command surface | 无 transcript 前缀 | 属于 footer 临时区域，不进入 transcript；是否显示光标由 surface kind 决定 |

### command surface kinds

| kind | 用途 | renderer 行为 |
| --- | --- | --- |
| `info` | 静态说明，例如 `/help`、用法和空状态 | 渲染标题、正文和关闭提示，隐藏光标 |
| `select` | 通用单选命令，例如 `/model`、`/mode` | 将候选项 label 和说明压成单行渲染，展示选中态，隐藏光标 |
| `resume` | `/resume` 历史恢复面板 | 左侧渲染最多 5 条 session 窗口，右侧渲染当前选中 session 的最近消息预览，隐藏光标 |
| `skills` | `/skills` skill 管理面板 | 渲染 card、enabled 计数、on/off pill、行内模型策略、当前行 accent 和滚动提示；Left/Right 循环模型草稿，窄终端优先保留启停、名称和模型策略，隐藏光标。fullscreen 以整屏页面呈现同一份内容——宽终端「五列表格 + 焦点 skill 预览」分栏（表格给出状态/名称/来源/模型/effort，预览给出名称、来源与启停、折行描述与两条显式策略），窄终端退回「圆点 / 名称 / 活动字段」三列并把预览压到列表下方，溢出时副标题右侧给出可见区间，键位提示按列数降级；surface 字段与 handler 均未改变 |
| `mcp` | `/mcp` 多视图配置面板 | 按 `view` 渲染总览、server 编辑、集合子视图（args/env/headers）、只读清单（tools/resources/templates/prompts）、丢弃与删除确认、校验错误；内容由 `content.entries`（事实/开关/条目/动作）给出，列布局、备注缩进与密钥掩码由渲染层决定。inline 卡片隐藏光标；fullscreen 以整屏页面呈现同一份内容——总览/清单在宽终端分左右栏（右栏是选中 server 的运行事实摘要或清单条目明细），server 与集合子视图用定宽标签列并在行内编辑时返回真实光标，长列表按「↑/↓ N 更多」窗口化；surface 额外携带 `summary`（选中 server 的 canonical 运行事实）与 `entriesSection`，两者不改变 inline 可见输出 |
| `prompts` | `/prompts` 预设提示词管理 | 三层共用一份 surface：列表（每条 `/<name>  <描述>` 加末尾新增入口）、表单（调用命令 / 描述 / 正文，字段行内编辑，正文支持 Ctrl+J 换行）、删除确认（默认焦点在取消）。外部文本可能被手工编辑进 `~/.echo/prompts.json`，因此值列与预览一律按可见列裁剪，正文只在编辑时展开为多行窗口。inline 卡片在保存/删除后于卡片底部给出反馈；fullscreen 以整屏页面呈现，列表层宽终端分左右栏（右栏是焦点预设的折行正文），窄终端把预览压到列表下方，表单的动作行贴在主体底部。预设调用本身不是 surface：`/<name> [args]` 由独立 handler 返回 `submit_user_message`，界面文本是命令原文。 |
| `memory` | `/memory` 记忆管理面板 | 按 `content.entries` 渲染类型选择、user memory 列表与详情、agent catalog 列表与详情、item 详情；条目类型（事实/开关/条目/动作）决定 Enter 语义，新增动作常驻末尾，删除确认提供目标摘要加默认取消的两个选项。inline 卡片在编辑态显示光标并截断长正文；fullscreen 以整屏页面呈现同一份内容——列表层宽屏主从双栏（右栏是 `preview` 的完整正文、范围/状态/条目数），详情层给出 `正文` 标签与可见行区间并支持 `PgUp/PgDn` 滚动（进入另一条记忆时归零），编辑层返回真实光标且 catalog 表单的段落字段单独铺开；surface 额外携带 `itemCounts`、`preview`、`editingId` 与 `catalogForm.fields[].multiline`，inline 全部忽略 |
| `hooks` | `/hooks` 生命周期 hook 管理面板 | 渲染事件、hook 条目、详情、编辑和测试状态；编辑态显示光标 |
| `tasks` | `/tasks` 后台任务面板 | 列表按任务身份选中，逐行给出状态标记、折叠后的命令摘要与快照耗时，宽屏右栏预览焦点任务的命令、状态与有界日志；详情展示命令、状态、耗时、日志路径与日志尾部，停止前需要确认，终态任务不提供可重复停止的操作。inline 卡片宽度封顶 110 列、列表 8 行；fullscreen 以整屏页面呈现同一份内容——宽终端「任务列表 + 焦点摘要」分栏、窄终端单栏铺满，详情层把剩余高度全部给日志窗口并在窗口不足时保留尾部、标注可见区间，停止确认在详情主体下方追加警示行；仍不加滚动键、鼠标区域或动作条，surface 与 handler 未改变 |
| `agents` | `/agents` Subagent 管理面板 | 列表用中文来源 Tab、短状态与范围统计定位 Agent，并把来源、能力模板与启停投影为条目上的 `badges`，由渲染层本地化成文案；约 96 列起使用列表/摘要左右分栏，窄终端改为上下堆叠。详情与表单按条目上的 `group` 组织“身份 / 运行策略 / 能力与权限 / 操作”分区，保留 Tools、Skills、默认取消确认、反馈及 name/description/instructions 真实光标编辑；每个 Agent 一级详情直接提供一个“全局启用”开关及同层保存/取消；策略/编辑/创建子表单不重复提供开关，往返保留全局草稿，子表单保存不顺带提交开关，全局配置异常时开关退化为只读事实行，统计仅表示候选而非当前可调用数量；fullscreen 以整屏页面呈现同一份投影——来源 Tab strip 整块高亮、宽屏主从双栏与窄屏摘要堆叠、详情/表单分区与真实光标编辑，摘要区在整屏页面里流式排布（短字段共行、长描述按词折行、无空白的长值保留尾部），并把选中定义的 instructions 有界预览按栏宽折行显示（分栏用右栏宽度、堆叠用单栏宽度；预览上限 1200 字符、超限标注未预览字符数），摘要与正文共享高度时正文保留保底行数，列表行不发布点击与滚轮区域 |
| `scale` | 有序强度选择，例如 `/effort` | 用 rounded slider 轨道展示档位与当前 knob，隐藏光标 |
| `effort` | fullscreen `/effort` 推理强度面板 | 全宽贴底、无边框；标题显示已应用档位，轨道/标签显示预览档位并支持 hover/点击预览；Enter 应用，Esc 取消；inline 继续使用 `scale` |
| `choice` | 阻塞式单选交互，例如 tool approval 和 `ask_user_questions` | 默认渲染 card、选项、可选 inline input 和 dismiss hint；fullscreen 的 `ask_user_questions` 使用全宽 question surface 与焦点说明多行预览，tool approval 使用全宽 permission surface（命令分区、工作目录、反馈输入同行/换行自适应），两者都保留 transcript 鼠标回看；inline 的全文阅读模式由共享 `renderCommandSurface` 的 choice 分支分派到阅读卡片 |
| `confirm` | 确认型命令，例如 `/clear`、`/compact`、`/undo` | 渲染标题、正文和确认/取消提示，Enter 确认操作高亮，隐藏光标 |
| `config` | `/config` 四 Tab 配置中心（常规、模型与 Provider、工具、外观） | 统一渲染常规分组、provider/header/model 分层页面、主 Agent 工具开关、沙箱分组、内置主题与预览、按域错误、保存反馈和共享未保存确认，隐藏光标 |
| `context` | `/context` 上下文占用详情 | fullscreen 使用全宽贴底 surface：宽屏总览/明细并排，窄屏堆叠，最多 16 行；inline 保留 context card。无滚动、滚轮或点击区域，任意非 `EXIT` 键关闭 |
| `usage` | `/usage` 每日 token 用量与当日模型明细 | 渲染累计输入/输出/缓存命中、日期窗口、每日趋势列与导航提示，隐藏光标；`view` 决定面板画哪张卡片（日期 / 当日模型），fullscreen 页面用同一个字段决定活动栏并同屏渲染两栏 |
| `status` | `/status` 运行状态与账户配额 surface | fullscreen 使用全宽贴底 status surface，宽度足够时运行信息与账户用量并排；inline 保留卡片。以进度条展示 Codex/OpenCode Go 配额、百分比和重置时间，隐藏光标；`Tab` / `Shift+Tab` 切页 |
| `copy` | `/copy` 消息复制面板 | 渲染消息列表、多选状态与预览，隐藏光标；fullscreen 页面同屏两栏显示列表与折行原文，预览不解析 Markdown |
| `file_picker` | composer `@` 文件选择器 | 左侧渲染当前目录条目与多选状态，右侧渲染文本/代码预览，隐藏光标 |
| `diff` | `/diff` 差异查看面板 | 左侧文件列表，右侧宽屏 side-by-side、窄屏 unified 和 fallback 提示，隐藏光标；fullscreen 页面按目录分组文件并同屏展示详情，`v` 在可并排时切换视图 |

renderer 只理解这些 surface kind，不理解具体命令、tool approval、user question 或 file picker 之类具体来源。

`memory`、`mcp`、`agents` 三个面板的内容协议统一为 `SurfaceContent.entries`：条目只有 `fact / toggle / item / action` 四类语义，顺序由 command 层给出（层级结构是领域语义），而列位置、列宽、掩码、分区标题文案与折行全部由渲染层决定。新增视觉效果不需要改 handler。

## 重要函数

| 文件 | 函数 | 说明 |
| --- | --- | --- |
| `src/cli/main.ts` | `runCli`、`parseCliArgs`、`readPackageVersion` | 普通命令行入口副作用：解析参数、输出 help/version、bootstrap 用户目录并启动 TUI |
| `bin/echo-tui.ts` | `resolveCompiledCliMain` | bin shim，定位 `dist/src/cli/main.js` 并调用 `runCli` |
| `src/config/user-setup-bootstrap.ts` | `bootstrapEchoUserSetup`、`createDefaultUserConfig` | 首启只补齐缺失的默认 config 和内置 setup skill |
| `src/terminal/ansi.ts` | `cursorUp`、`clearLine`、`clearVisibleScreen`、`clearScrollback`、`enterAlternateScreen`、`leaveAlternateScreen`、`hideCursor`、`showCursor` 等 | 集中生成 ANSI 控制序列；alternate screen 仅在 `ui.renderMode=fullscreen` 时启用 |
| `src/terminal/tty.ts` | `setupTerminal` | 进入 raw mode，注册 cleanup，退出时恢复输入模式和光标显示 |
| `src/input/key-parser.ts` | `createKeyParser`、`parseKeyChunk` | 运行时用 stateful parser 跨 chunk 处理 bracketed paste；纯函数 parser 负责单 chunk 的按键/文本解析 |
| `src/input/composer.ts` | `insertText`、`backspace`、`moveHome`、`moveEnd`、`replaceRange` 等 | 用字符数组维护 composer 内容和光标位置 |
| `src/input/file-mentions.ts` | `expandFileMentions`、`formatFileMention` | 解析与格式化 composer `@` 文件 mention |
| `src/commands/resolve-slash-command.ts` | `resolveSlashCommand`、`createDefaultSlashCommandHandlers`、`createSlashCommandDescriptors` | 统一 slash 路由入口和默认 handler 装配，并从 handlers 派生 suggestion 元数据 |
| `src/commands/help-command-handler.ts` | `HelpCommandHandler` | `/help`：info surface 与 Esc 关闭 |
| `src/commands/config/handler.ts` 等 | `ConfigCommandHandler`、`FullscreenConfigCommandHandler`、`handleConfigPanelEvent`、`createConfigSurface` | `/config` 命令 glue、共享面板状态机与 surface 投影；fullscreen handler 只额外持有页面级分组焦点与常规内联编辑，领域事件组合共享实现；常规 Tab 内含系统提示词/状态栏/沙箱子视图 |
| `src/commands/model-command-handler.ts` | `ModelCommandHandler` | `/model` 多模型 select、确认持久化 `llm.selectedModel` |
| `src/commands/effort-command-handler.ts`、`src/commands/fullscreen/effort-command-handler.ts` | `EffortCommandHandler`、`FullscreenEffortCommandHandler` | `/effort` 的共享参数/错误路径与 fullscreen 全宽 effort surface；覆盖当前 session 的 reasoning effort |
| `src/commands/mode-command-handler.ts` | `ModeCommandHandler`、`parseModeArgument` | `/mode` 选择或直接切换 normal/plan/shell/shell-local |
| `src/commands/status-command-handler.ts` | `StatusCommandHandler`、`createStatusSurface` | `/status` 同步打开本地状态，异步查询 Codex 配额并隔离迟到结果 |
| `src/commands/context-command-handler.ts` | `ContextCommandHandler`、`createContextUsageSurface` | `/context` 只读上下文占用面板 |
| `src/commands/usage-command-handler.ts` | `UsageCommandHandler`、`createUsageSurface` | `/usage` 只读每日 token 用量面板（inline 实现），支持日期窗口平移、下钻当日模型和关闭 |
| `src/commands/fullscreen/index.ts`、`src/commands/fullscreen/usage-command-handler.ts` | `createFullscreenCommandHandlers`、`FullscreenUsageCommandHandler` | **操作逻辑随整屏呈现变动的命令**：日期栏与当日模型栏同屏、两栏各自窗口、`Tab`/`Enter`/`Esc` 换栏与下钻、日期变化时刷新当日聚合；由组合根按渲染后端选实例 |
| `src/types/command/item.ts` | `SurfaceContent`、`surfaceFocusIds` | command surface 的内容协议：事实/开关/条目/动作四类语义条目，以及可聚焦 id 序列 |
| `src/types/command/selection.ts` | `resolveFocusId`、`moveFocusId`、`resolveSelectionIndex`、`selectionIdAt` | 选中标识与内容集合的互相解析；焦点失效时回落到首项，command 与 render 共用同一口径 |
| `src/app/command/view-command-port.ts` | `createViewCommandPort` | 唯一把渲染层尺寸度量接到 command 层意图上的装配点：只暴露「滚动/翻页/归零」等意图，不向 handler 暴露行列数 |
| `src/app/command/surface-view-store.ts` | `SurfaceViewStore` | 按滚动域持有内容偏移、焦点 pane 与 `/diff` 的 `diffView` 偏好，切换 session 时整体重置 |
| `src/render/footer/surface-metrics.ts` | `surfaceScrollDomain`、`surfaceScrollMetrics`、`surfacePageMetrics` | 各 surface 的滚动域识别、上界与一屏行数，按呈现方式与 `/diff` 视图模式选择同一份投影，取代原先分散的 `calculate*MaxScroll` |
| `src/render/footer/surface-hints.ts` | `surfaceHint` | 按 surface 状态生成键位提示，`/copy`、`/diff`、`/skills` 与 `/hooks` 额外按内容溢出/可切换性与可用列宽降级；handler 不再写提示文案 |
| `src/commands/clear-command-handler.ts` | `ClearCommandHandler` | `/clear` confirm surface，清空可见 transcript 并 detach session |
| `src/commands/compact-command-handler.ts` | `CompactCommandHandler` | `/compact` confirm surface，经 host assistant 能力手动压缩 |
| `src/commands/diff-command-handler.ts` | `DiffCommandHandler`、`createDiffSurface` | `/diff` 读取 diff source、方向键焦点/滚动、`v` 视图偏好切换和关闭 |
| `src/commands/undo-command-handler.ts` | `UndoCommandHandler`、`createUndoConfirmSurface` | `/undo` 读取摘要、确认回退、失败/不可用信息 |
| `src/commands/fork-command-handler.ts` | `ForkCommandHandler`、`createForkSurface` | `/fork` 立即创建独立 session，并用 info surface 展示结果和文件系统边界 |
| `src/commands/cd-command-handler.ts` | `CdCommandHandler`、`createCdResultSurface` | `/cd` 解析目标目录、迁移当前会话、追加一条迁移 `local_notice`，并用 info surface 展示结果 |
| `src/commands/resume-command-handler.ts` | `ResumeCommandHandler`、`createResumeSurface` | `/resume` 最多 5 条窗口、消息预览、确认恢复 |
| `src/commands/mcp-command-handler.ts` | `McpCommandHandler` | `/mcp` 面板状态机：视图切换、字段与集合编辑、密钥掩码与“未改动”语义、新增/删除 server、显式保存（校验 → 写回 → reload → 清 context usage）与丢弃确认 |
| `src/commands/mcp/state.ts` | 行投影与草稿状态 | handler 与渲染共用的行投影（总览/server/entries/entryDetail/inventory/确认/错误）、fingerprint 脏检查与保存反馈 |
| `src/commands/skills-command-handler.ts` | `SkillsCommandHandler`、`createSkillsSurface` | `/skills` skill 列表、Space 切换启停、Left/Right 循环模型策略、Enter 统一保存 |
| `src/commands/agent-workflows/agent-workflow-command-handler.ts` | `AgentWorkflowCommandHandler`、`createBuiltInAgentWorkflowHandlers` | `/init`、`/review`：把工作流 prompt 作为普通用户消息提交 |
| `src/commands/mcp-prompt-command-handler.ts` | `McpPromptCommandHandler` | `/<server>:<prompt> [args...]`：命中缓存的 prompt 目录后解析位置参数与 `key=value`，缺必填参数用 `choice` surface 逐项收集；取回 messages 后按序拼成单条用户消息（role 标签 + 非文本占位符 + 20,000 bytes 截断 marker），经 `host.assistant.submitUserMessage` 提交并写入 `metadata.mcpPrompt`。迟到取回结果只在本 handler 会话仍活跃时收尾 |
| `src/commands/skill-invocation-command-handler.ts` | `SkillInvocationCommandHandler` | `/<skill-name> [arguments...]`，注入 enabled skill 指令为普通用户消息，并传递可选单 turn model profile ID |
| `src/app/main.ts` | `run`、`createApp` | TUI 进程入口、有效模式判定与分派：创建用户配置、MCP、debug、usage、hooks、observation 等进程级依赖；配置值为 fullscreen 且 stdin/stdout 都是 TTY 才进入 alternate screen，否则退回 inline。判定与分派都早于终端初始化，运行期不重建外壳 |
| `src/app/session-runtime.ts` | `createSessionRuntime`、`UiComponents`、`UiPorts`、`UiSurfaces`、`UiNotices`、`UiInteraction` | 唯一一份会话运行时：一个会话的 `AppContext`、命令面板、审批/提问、通知、后台任务收尾与 turn/shell 生命周期。不持有 renderer、不判断后端：绘制时机由运行时推动，绘制实现由外壳经 `ui` 端口按「绘制入口 + 三组后端能力」分组提供（`UiComponents`：`renderer` / `surfaces` / `notices` / `interaction`，装配期返回一次，运行期只取用 `renderer`）；该后端没有的能力直接不提供，而不是补空实现 |
| `src/app/inline/app.ts` | `createInlineApp` | inline 外壳：单标签就地追加。终端、就地追加的 renderer、footer 面板预算、指针路由与退出收尾；不创建标签、整帧绘制器或任何 fullscreen 专属交互 |
| `src/app/fullscreen/app.ts` | `createFullscreenApp` | fullscreen 外壳：多标签整帧接管。在上面的装配之外增加唯一整帧绘制器、标签注册表、标签栏交互、标签快照与跨标签通知；输入、指针与绘制只指向活动标签 |
| `src/render-fullscreen/frame-painter.ts` | `createFullscreenFramePainter` | 整帧绘制与唯一 stdout 写入口：合成整帧、调差分产出写入序列并发出去，同时记住光标位置、帧版本与窗口行数供鼠标区域和视口滚动使用；可被多个会话的渲染器共用 |
| `src/render-fullscreen/frame-diff.ts` | `createFrameDiffState`、`diffFrame`、`resetFrameDiffState` | 帧差分与写入序列生成：比对上一帧，只对变化行产出绝对定位写入并配对光标可见性；纯函数、不持有 stdout，因此差分行为可以脱离终端直接单测 |
| `src/render-fullscreen/frame-layout.ts` | `renderFullscreenFrameLayout`、`composeFullscreenFrame`、`TAB_BAR_ROWS`、`MIN_TRANSCRIPT_ROWS` | 整帧布局：标签栏首行、会话窗口、footer 与浮层的高度分配和合成；页面与视图端口的可用行数都从这里扣减标签栏 |
| `src/render-fullscreen/app-renderer.ts` | `createFullscreenAppRenderer`、`FullscreenAppRenderer` | fullscreen 门面：持有本会话的视图状态（行缓冲、视口、投影缓存、运行期通道、选区）并推进到唯一绘制器，同时提供视口滚动与选区端口；契约独立于 inline，用 `FullscreenRenderState` 并允许「非活动标签不产出帧」的 null |
| `src/render-fullscreen/overlay/` | `renderFrameOverlay`、`sessionPopoverTakesFocus`、`renderStatusLinePopover`、`renderContextPopover`、`renderNoticePopover`、`renderTabPreview`、`renderTabPreviewText` | 整帧浮层的组合入口：标签栏浮层、会话浮层与标签悬停预览收敛成「一个矩形 + 一组命中区域」，选择规则（标签栏优先、预览垫底、空列表与命令面板的门控）只在这里；各渲染器只负责自己那份几何与语义位，帧层不按来源或种类分支。悬停预览的卡片几何与正文投影同源，外壳只决定何时重排 |
| `src/render-fullscreen/tab-bar/` | `renderTabStrip`、`renderTabOverlay`、`TAB_BAR_OWNER` | 标签栏首行渲染（等宽槽位、只用前景色表达的活动/等待确认/运行中/未读状态、按 demo 校准的三档底色（活动着色 / 运行中常规 / 空闲凹陷）与中性亮带、窄终端降级）与标签浮层（`⋯` 下拉列表、贴关闭按钮的确认卡片：逐条风险原因最多 3 行、等宽居中的两个按钮、焦点与悬停两态底色、按行数降级）；只产出文本与屏幕绝对区域，不持有状态 |
| `src/app/fullscreen/tabs/` | `TabRegistry`、`createTabBarController`、`createTabPreviewSource` | 标签注册表（有序集合、唯一活动标签、未读）、标签栏交互（点击/滚轮/标签快捷键含关闭当前标签/关闭确认的焦点与按键/`Esc` 只关闭自身浮层）与悬停预览快照（按 hover 身份、活动标签、列宽与主题记忆化，冻结「悬停那一刻」；只决定何时重排，正文投影在 render 层）；标签生命周期事务留在外壳，session 归属由外壳按运行时现值扫描，注册表不存镜像 |
| `src/app/fullscreen/ui-controller/` | `StatusLinePopoverController`、`ContextPopoverController`、`SessionPickerController`、`NoticePopoverController` | fullscreen 会话浮层与瞬时通知；菜单直接参与共享输入仲裁，通知不接管键盘，实际显示与旧帧有效性由绘制和路由边界判断 |
| `src/app/{inline,fullscreen}/ui.ts` | `createInlineUiComponents`、`createFullscreenUiComponents` | 本后端的 UI 装配（`UiComponents`）：各自建立渲染器与绘制协调器，并声明自己的 surface 预算、命令覆盖与专属交互；两者互不引用 |
| `src/app/render-projection.ts` | `createSessionRenderState`、`resolveRenderOwner`、`hasTimedActivity` | 会话投影：owner 判定、footer surface 派生、主会话驻留快照同步。两种后端读同一份，后端专属字段不在这里出现 |
| `src/app/inline/render-coordinator.ts` | `createInlineRenderCoordinator` | inline 绘制协调：取投影、调就地追加入口、把 footer 命中区域交给指针路由。没有视口、标签栏与整帧概念 |
| `src/app/fullscreen/render-coordinator.ts` | `createFullscreenRenderCoordinator`、`ViewportScrollPort` | fullscreen 绘制协调：整帧发布、屏幕绝对命中区域、标签快照与 hover 身份、会话视口滚动与 resize 恢复。标签快照与视口是必选输入，不是可选能力 |，各自提供 renderer、surface 呈现与高度预算、命令覆盖、收尾显示，fullscreen 侧另有浮层、视口与选区交互。两者不再实现同一个接口 |
| `src/app/assistant-turn-runner.ts` | `runAssistantTurn` | 把普通 turn 的 agent 回调翻译为 app 状态变化和 transcript 追加 |
| `src/app/ui-controller/subagent-view-controller.ts` | `SubagentViewController`、`getView` | 两种模式共享的 Ctrl+O 只读窗口：管理 run 选择、键盘输入、活动事实和增量记录缓存，直接输出语义快照；不处理终端宽度、主题或带样式文本 |
| `src/app/command/command-host.ts` | `createCommandHost` | 在 app 组合根装配完整 `CommandHostApp`，并导出共享的 status/copy projection helper |
| `src/app/command/*-command-port*.ts` | `createCoreCommandPorts`、`createTranscriptCommandPort`、`createModelCommandPorts`、`createConfigCommandPorts`、`createMcpCommandPort`、`createAssistantCommandPort` 等 | 按领域实现 composer/clipboard/ui、transcript、model、config（含系统提示词子域）、skills、memory、MCP、hooks、settings、status/usage、diff/undo 和 compaction command ports |
| `src/app/command/command-viewport.ts` | `createCommandViewport` | 基于当前 render state 计算 diff 和 usage command surface 共用的视口预算 |
| `src/app/command/command-runtime.ts` | `createCommandRuntime`、`startFromText`、`handleEvent`、`hasActiveSession`、`getSurface` | 承载 slash command session、surface 快照和事件分发，并组合 session controller 进 host |
| `src/app/command/config-command-port.ts`、`src/app/command/system-prompt-command-port.ts` | `createConfigCommandPorts`、`createSystemPromptCommandPort` | config 命名空间由单一工厂装配：用户配置读写、工具偏好、沙箱与系统提示词子域；系统提示词端口读取两个 `SYSTEM.md` 目标、按需组装动态段摘要，并代理原子写入与删除（仅真实删除/写入时使 context usage 失效） |
| `src/app/state/app-context.ts` | `AppContext`、`createRenderState`、`getAgentSession`、`cycleInteractionMode`、`executeUndo`、`createDiffSourceResult` | 实例级组合根和跨 context 事务协调器；公开只读子 context，私有持有 interaction mode、context usage、MCP 状态和 mode transition 状态 |
| `src/app/state/composer-context.ts` | `ComposerContext` | 持有 composer 草稿、输入历史和历史浏览态 |
| `src/app/state/transcript-context.ts` | `TranscriptContext` | 持有 transcript records、compaction、todo、持久化 change history 和 session 指针；负责 journal 持久化/恢复、compaction 应用和 resume metadata |
| `src/app/state/turn-context.ts` | `TurnContext` | 持有 responding lock、pending/working、spinner 状态和 user/assistant/shell/error turn 生命周期；shell record 构造由 `src/tools/shell-transcript-record.ts` 承载 |
| `src/app/state/model-context.ts` | `ModelContext` | `/model`、`/effort` 的配置读取、归一化、原子写回与脱敏 |
| `src/app/state/render-context.ts` | `RenderContext` | 持有 terminal、previous size 和当前 theme，结合 composer、turn、mode、model 与 context usage 输入派生 banner/footer render state |
| `src/app/state/slash-suggestion-context.ts` | `SlashSuggestionContext` | 普通输入态 slash 提示的可见性、前缀过滤、循环选中和 Tab 补全 |
| `src/app/state/change-history-context.ts` | `ChangeHistoryContext` | assistant loop change checkpoint 栈，服务 `/undo` 与 `/diff` fallback |
| `src/app/ui-controller/tool-approval-prompt.ts` | `ToolApprovalPrompt`、`request`、`getView`、`handleEvent` | 工具执行前授权，投影 apply_patch / 高风险 bash / MCP 审批为 choice surface，持有会话授权缓存 |
| `src/app/ui-controller/user-question-prompt.ts` | `UserQuestionPrompt`、`request`、`getView`、`handleEvent` | `ask_user_questions` 逐题选择，构造 tool result |
| `src/app/ui-controller/file-picker-controller.ts` | `FilePickerController`、`loadDirectoryEntries` | composer `@` 文件选择器状态、目录加载、预览和插入语义 |
| `src/app/diff/source.ts` | `createDiffSourceResult`、`createGitDiffSource`、`createHistoryDiffSource` | `/diff` 数据源解析，优先 Git worktree diff，失败回退 change history |
| `src/persistence/transcript-store.ts` | `createTranscriptStore`、`createSession`、`appendSession`、`listSessions`、`loadSession` | 按 cwd hash 分区创建和重放 JSONL transcript journal；首次通过临时文件原子落位，后续操作逐行追加，默认 `~/.echo/echo_tui/` |
| `src/tools/tool-result-offloading.ts` | `createToolResultStore`、`createOffloadedTextPreview` | 按 cwd hash 写入用户级 tool-results artifact，提供 UTF-8 安全 head/tail preview、统一 marker、原子落位、硬上限和失败降级 |
| `src/persistence/usage-store.ts` | `createUsageStore`、`createUsageEvent`、`formatLocalDay` | append-only JSONL token usage 账本，按月份写入、容错读取并聚合每日用量 |
| `src/config/llm-config.ts` | `readLlmConfig`、`readLlmModelConfigInfo`、`resolveContextWindow`、`getDefaultConfigPath` | 读取并校验 `llm.providers`/`models`/`selectedModel`/`reasoning`，按 preset 解析运行时配置，归一化当前选中配置，三级回退 context window；Codex OAuth provider 只输出运行时 `codexOAuth` source，不要求 API key |
| `src/config/provider-presets.ts` | `listProviderPresets`、`getProviderPreset`、`providerRequiresApiKey` | 内置 provider preset catalog（协议预设、Codex OAuth 与固定 Base URL 厂商预设），把 preset 映射为 agentType/baseURL/headers/API key 要求 |
| `src/config/codex-oauth.ts` | `resolveCodexOAuthCredential`、`refreshCodexOAuthCredential`、`resolveCodexAuthFilePath`、`queryCodexUsage`、`parseCodexUsageResponse` | 读取现有 Codex OAuth auth cache、按需 refresh access token，并通过 `backend-api/wham/usage` 查询 5 小时/每周限额；凭据和查询错误统一脱敏，refresh 结果只驻留内存 |
| `src/config/llm-config-editor.ts` | `readLlmConfigDraft`、`saveLlmConfigDraft`、`validateConfigDraft` | `/config` 草稿读写、headers/context window 校验、隐藏 reasoning round-trip、Codex OAuth 无 API key 保存、原子写入 |
| `src/config/provider-model-list.ts` | `listProviderModels`、`resolveProviderConnection` | `/config` 的 list models，按 preset 选择 OpenAI/Anthropic/Gemini/Codex models API 并脱敏错误；Gemini 协议剥离 `models/` 前缀并按 `supportedGenerationMethods` / `api['generate-content']` 过滤，OpenCode Go Gemini 走统一 `/inference/go/v1/models` 目录 |
| `src/config/mcp-config.ts` | `readMcpConfig`、`readMcpConfigDraft`、`saveMcpEnabledStateDraft` | 读取运行时 MCP 配置、`/mcp` 面板草稿（含 disabled/invalid），只改 enabled 开关的原子写入 |
| `src/config/theme-config.ts` | `readTuiTheme`、`readTuiThemeBaseId`、`selectBuiltinTheme`、`listBuiltinThemes`、`readBuiltinTheme` | theme 数据模型、默认常量、内置 JSON 读取、归一化和 base theme 保存 |
| `src/hooks/`、`src/types/hooks.ts` | `readLifecycleHookConfig`、`readLifecycleHookConfigDraft`、`saveLifecycleHookConfigDraft`、`createLifecycleHookDispatcher`、`executeLifecycleHookSubprocess`、`executeLifecycleHookSyntheticTest`、`LifecycleHookDispatcher` | 读取用户级 hooks 配置、维护 `/hooks` 管理草稿、派发 assistant/tool/compaction 生命周期事件，支持 dispatcher live reload，并以非交互子进程 best-effort 执行真实 hook 或 synthetic test；跨层协议类型集中在 `src/types/hooks.ts` |
| `src/agent/loop-runtime/agent-loop-runtime.ts` | `createAgentLoopRuntime` | 主 `RunAgent` 实现：配置/完整工具加载、system prompt、tool continuation、Todo、审批、压缩、usage、委派 Port和主 callbacks |
| `src/agent/loop-runtime/subagent-loop-runtime.ts` | `createSubagentLoopRuntime` | 定义绑定的Subagent runtime：隔离任务、独立registry/Todo/continuation、内置与自定义 catalog 选择的 readonly/general 工具策略、hook和专属callbacks |
| `src/agent/subagent/catalog.ts`、`manifest.ts`、`name.ts`、`settings.ts` | `loadSubagentCatalog`、`parseCustomSubagentManifest`、`serializeCustomSubagentManifest`、名称 formatter | 合并内置、用户和项目定义，严格解析模型/effort/Skills allowlist与能力策略并冻结目录，加载含 `skills` 字段的内置 override sidecar，输出有界 debug 诊断，并为所有 App/render 身份提供控制字符安全回退 |
| `src/app/command/agents-command-port.ts`、`src/commands/agents-command-handler.ts`、`src/render/footer/agents-surface/{renderer,body,rows,summary,status,editor}.ts`、`src/render/footer/cells.ts`、`src/render-fullscreen/pages/agents-page.ts` | `createAgentsCommandPort`、`AgentsCommandHandler`、`renderAgentsSurface`、`projectAgentsBody`、`renderAgentsPage`、`agentsPageBodyHeight` | 组合 `/agents` 受控文件端口（含 Skills effective 视图）、Enter 驱动的分层 CRUD/确认/Skills 多选 controller，以及 handler 生成的当前项摘要、范围统计和分区元数据；handler 还在调用写入端口前做字段级草稿校验（名称与保留名、description/instructions 必填与上限、工具与 capability 一致性），把可定位到字段的问题留在表单里说明，存储层只兜底文件级诊断；`body.ts` 是列表分栏/堆叠、焦点窗口与分区标题的唯一投影，inline 卡片只加外框、fullscreen 页面只加页边距与栏头，页面主体高度与 `pageSurfaceBodyHeight()` 同源 |
| `src/agent/loop-runtime/shared.ts` | `buildProviderRecords` 等纯函数 | 主/子 runtime共享的无角色 provider context、usage调试和结果事实投影；不提交 callback或 hook |
| `src/agent/agent-setup.ts` | `createConfiguredAgent`、`prepareAgent` | 按 agentType 选择 provider adapter 并用配置和 registry 初始化；共享 manager 存在时同时注册 MCP 资源读取工具，`includeMcpTools` 只控制 MCP tools 的合并 |
| `src/agent/context/system-prompt.ts` | `createBuiltInSystemPrompt`、`loadSystemPromptOverride`、`resolveSystemPromptSnapshot`、`writeSystemPromptOverride`、`deleteSystemPromptOverride`、`formatAgentInstructionsPrompt` | 完整读取项目级或用户级 `SYSTEM.md`，并组合基础文本与 cwd、所选项目指令文件、skill catalog、memory section；同时提供快照、归一化与原子写入契约，供 `/config` 面板与运行时共用同一份口径 |
| `src/agent/agent-instructions.ts` | `loadAgentInstructions`、`findProjectRoot` | 加载全局到项目路径的 AGENTS.md 或 CLAUDE.md，受文件与总字节预算限制 |
| `src/agent/context/context-compaction.ts` | `runCompaction` | 共享压缩核心，边界吸附与工具配对保护，支持自动与强制压缩 |
| `src/agent/openai-responses/agent.ts` | `createOpenAiAgent` | OpenAI Responses 单次 turn adapter，归一化 draft、reasoning、provider-private reasoning 与 tool calls |
| `src/agent/openai-chat/agent.ts` | `createOpenAiChatAgent` | OpenAI Chat Completions 单次 turn adapter |
| `src/agent/anthropic/agent.ts` | `createAnthropicAgent` | Anthropic Messages 单次 turn adapter |
| `src/agent/gemini/agent.ts` | `createGeminiAgent`、`createGeminiRequest`、`readGeminiStream`、`parseGeminiSseStream` | Gemini GenerateContent 单次 turn adapter（内置 fetch + SSE），归一化 draft、思考草稿、`gemini_thinking` 签名记录、functionCall 与 `usageMetadata` |
| `src/agent/gemini/transcript-converter.ts` | `convertTranscriptToGeminiContents`、`createGeminiThinkingRecord` | 把 transcript 投影为 `systemInstruction` + `contents`，聚合思考/正文/工具调用并回填 `thoughtSignature` |
| `src/agent/gemini/tool-converter.ts` | `convertToolDefinitionsToGeminiTools` | 把 provider-neutral 工具定义投影为 `functionDeclarations.parametersJsonSchema` |
| `src/agent/fake/agent.ts` | `createFakeAgent`、`runFakeAgent` | 测试注入/开发 fixture |
| `src/mcp/manager.ts` | `McpManager`、`createMcpToolName`、`isMcpToolName`、`getMcpToolApproval`、`sanitizeMcpError` | MCP server 初始化、命名空间工具列出/调用、approval 查询、重载与诊断脱敏 |
| `src/mcp/tool-adapter.ts` | `createMcpToolRegistry`、`mergeToolRegistries` | 把 MCP 工具适配为 provider-neutral registry 并与默认 registry 合并 |
| `src/tools/tool-registry.ts` | `createDefaultToolRegistry`、`createToolRegistry` | 按配置装配本地工具目录；bash handler 按平台与实际生效的沙箱收紧包装，plan mode 不裁剪 provider-visible schema |
| `src/tools/tool-executor.ts` | `createToolExecutor`、`execute`、`parseArguments` | 统一执行工具 handler，处理查找、参数解析、异常归一化 |
| `src/tools/tool-risk-classifier.ts` | `classifyToolCallRisk`、`classifyReadonlyToolCall`、`parseBashCommand` | 执行前策略分类：安全执行、请求审批或按 mode 直接拒绝，覆盖 apply_patch、高风险 bash、MCP 只读注解边界与 MCP 资源读取（资源读取工具直接判安全，plan 与只读运行同样放行，并与其它只读调用共享 `parallel_read` 分类）；plan 与 readonly 分支接受 bash 沙箱生效标志，生效只读沙箱下 bash 交内核边界，未生效回退严格只读 allowlist；普通与只读运行的 MCP 分支都只放行 server 声明 `readOnlyHint` 的工具，其余进入审批或（只读运行）以专用文案 fail-closed |
| `src/tools/apply-patch-tool-handler/` | `index.ts`、`tool-handler.ts`、`parser.ts`、`simulator.ts` | 单一公共入口；工具编排与写盘、patch 解析、内存模拟与 display-only diff metadata |
| `src/tools/bash-command-runner.ts` | `runBashCommand` | 非交互 bash 执行核心，默认无固定 timeout，支持显式 timeout、abort 和输出截断；供 bash 工具与 shell 模式共用 |
| `src/tools/shell-transcript-record.ts` | `createShellRecord`、`formatShellCommandLine` | shell record 构造与命令行文本：`$ <command>[ [local]]` 是 record 首行与运行期 echo 的唯一来源 |
| `src/skills/skill-manager.ts` | `createSkillManager`、`listSkills`、`listCatalog`、`loadSkill`、`saveSkillStates` | 合并 skill discovery、启用状态与 model override，暴露一致 enabled catalog |
| `src/render/app-renderer.ts` | `DefaultAppRenderer`、`InlineAppRenderer`、`createAppRenderer`、`sanitizePendingDisplayText` | inline 渲染门面：实现 inline 自己的绘制契约（每次调用都写出一个 footer 帧，没有「本帧不可见」语义），并按固定顺序组合 transcript 投影、运行期投影与快照帧 |
| `src/render/transcript-renderer.ts` | `renderTranscriptLines`、`renderTranscriptBlocks`、`createSubagentAppendRenderState`、`filterParallelSubagentRecords`、`filterPendingSubagentToolCallRecords`、`trackParallelSubagentRecords`、`rebuildSubagentAppendState` | 稳定 records → block：tool pair 聚合、subagent run 分组、role dispatch、record 展示净化与子 Agent 增量 append 状态 |
| `src/render/live/streaming-renderer.ts` | `StreamingLiveRenderer` | assistant 正文/reasoning 运行期投影：稳定前缀增量确定、`finalizeRecord` 补写、footer 尾部注入与 destructive 快照重算 |
| `src/render/live/shell-renderer.ts` | `ShellLiveRenderer`、`ShellLiveOutputState`、`scanShellLiveOutput`、`takeShellStableContent`、`renderShellCompletionContent` | shell 运行期投影：命令行 echo、稳定整行增量确定、completion 补写、offload 分歧处理与扫描状态 |
| `src/render/footer.ts` | `DefaultFooterRenderer`、`createFooterRenderer`、`renderFooterLayout`、`calculateCommandSurfaceMaxLines` | 有状态地管理 footer 上一帧形状，并生成 pending/working/divider/composer/status line 或 command surface 布局 |
| `src/render/footer/command-surfaces.ts` | `renderCommandSurface` | 按 surface kind 路由到各 footer surface renderer |
| `src/render/footer/system-prompt-surface.ts` | `renderSystemPromptSurface` | `/config` 常规 Tab 系统提示词子视图：menu 按钮列表、只读行号阅读态、多行编辑光标投影与写删确认布局 |
| `src/render/footer/usage-surface/{renderer,page-windows}.ts` | `renderUsageSurface`、`projectUsageDayTable`、`projectUsageModelTable`、`sumUsageEntries`、`humanizeTokens`、`usagePageBodyHeight`、`resolveUsagePageWindows`、`usageDaySummaryLines` | `/usage` 的共享投影与预算：面板卡片与页面表格共用同一份列降级，页面主体高度、当日摘要行与两栏窗口只有一份推导 |
| `src/render/footer/copy-surface/{preview,renderer}.ts` | `renderCopySurface`、`projectCopyPreviewRows`、`copyPagePreviewWidth`、`copyPageBodyHeight`、`calculateCopyPreviewMaxScroll`、`calculateCopyPagePreviewMaxScroll` | `/copy` 的共享折行投影与预算：面板右栏与页面预览共用同一份源文本折行，页面主体高度与滚动上界只有一份推导 |
| `src/render/footer/diff-surface/{projection,renderer}.ts` | `resolveDiffLayout`、`projectDiffDetailRows`、`diffPageBodyHeight`、`calculateDiffDetailMaxScroll`、`calculateDiffPageDetailMaxScroll`、`renderDiffSurface` | `/diff` 的共享投影与预算：面板与页面共用同一份详情行、unified/split 解析与滚动上界，`diffView` 偏好决定本帧布局 |
| `src/render-fullscreen/pages/config-page.ts` | `renderConfigPage`、`configPageBodyHeight` | `/config` 整屏页面：4 Tab 外壳、常规分组/内联编辑、模型列表+详情、工具、外观预览、系统提示词/状态栏/沙箱/放弃确认与极小终端降级 |
| `src/render/footer/cells.ts` | `normalizeSingleLineText`、`normalizeFocusEntry`、`clampCellText`、`budgetRows`、`remainingRowsMarker`、`splitRowColumns`、`renderFocusableCell`、`renderSelectableCell`、`renderFactCell`、`composeColumns`、`resolveFieldLabelWidth`、`FIELD_LABEL_GAP`、`projectSingleLineEditor`、`splitLogicalRows`、`resolveCursorWindow` | 管理类 surface 的共享单元格原语：文本清洗、按列裁剪、行预算、左右列推导、焦点行底色、定宽标签列的只读事实行、单行编辑窗口（可选光标留列）、逻辑行切分与光标窗口；`/agents`、`/mcp`、`/memory` 的卡片与页面共用「左标签 + 右值」公式、表单列宽、单行编辑与光标开窗 |
| `src/render-fullscreen/pages/mcp-page.ts` | `renderMcpPage`、`mcpPageBodyHeight` | `/mcp` 整屏页面：标题/规则/副标题/栏头外壳、总览与清单的分栏和只读右栏、server 表单定宽标签列与真实光标行内编辑、窗口化列表、问题列表折行与极小终端降级 |
| `src/render-fullscreen/pages/memory-page.ts` | `renderMemoryPage`、`memoryPageBodyHeight` | `/memory` 整屏页面：列表层主从双栏与全文预览、详情层 `正文` 标签/可见行区间/`PgUp/PgDn` 滚动、catalog 表单的段落字段与真实光标、空态与极小终端降级 |
| `src/render-fullscreen/pages/skills-page.ts` | `renderSkillsPage`、`skillsPageBodyHeight` | `/skills` 整屏页面：标题计数与策略说明外壳、五列表格与焦点 skill 预览的分栏、窄屏三列与堆叠预览、可见区间、键位提示降级、空态与极小终端降级 |
| `src/render-fullscreen/pages/`（入口） | `renderPageSurface`、`isPageSurface`、`isPagePresentation`、`pageSurfaceBodyHeight` | 页面分派与判定：按 kind 选渲染器，审批阅读页作为 `choice` 变体在 kind 分派之前收口；呈现方式与主体预算都从同一个判定派生 |
| `src/render-fullscreen/pages/page.ts` | `createPageLayout`、`renderPageTitle`、`pageHeading`、`pageAlignRow`、`pageJoinColumns`、`resolveStackedListLayout`、`clipPreviewRows`、`PAGE_PREVIEW_INDENT` | 整屏页面共享外壳与列排版：固定行号、标题/栏头/双栏拼接，以及「列表窗口 + 堆叠预览行数」与「预览裁剪 + 剩余行数」两份推导——`/skills`、`/hooks`、`/memory`、`/prompts` 读同一份，缩进按页传参 |
| `src/render-fullscreen/pages/hooks-page.ts` | `renderHooksPage`、`hooksPageBodyHeight` | `/hooks` 整屏页面：标题计数与保存说明外壳、事件/条目列表与焦点摘要的分栏、窄屏堆叠摘要与可见区间、命令正文窗口与真实光标行内编辑、状态行优先级与极小终端降级 |
| `src/render-fullscreen/pages/tasks-page.ts` | `renderTasksPage`、`tasksPageBodyHeight` | `/tasks` 整屏页面：标题计数与快照副标题外壳、宽屏任务列表与焦点摘要分栏、窄屏单栏与可见区间、详情层的摘要/命令/日志窗口与尾部保留、停止确认警示行与极小终端降级 |
| `src/render/footer/memory-surface.ts` | `renderMemorySurface`、`projectMemoryDetailRows`、`memoryPageDetailWindowSize`、`memoryDetailActionRows` | `/memory` 的共享投影与预算：卡片正文截断、页面详情行数与滚动上界读同一份折行与可见行数推导 |
| `src/render/footer/skills-surface.ts` | `renderSkillsSurface`、`skillStateLabel`、`renderSkillPolicyValue`、`SKILL_EFFORT_DEFAULT_LABEL` | `/skills` 的卡片渲染与共享措辞：启停文案、策略取值在列宽内贴齐与 `‹ ›` 强调由这一份实现给出，整屏页面复用同一组函数、只换列宽算法 |
| `src/render/footer/hooks-surface.ts` | `renderHooksSurface`、`calculateHooksDetailMaxScroll`、`hooksTestStatus`、`hookEntryStateLabel`、`projectHooksCommandRows`、`hooksPageDetailLayout` | `/hooks` 的卡片渲染与共享措辞：synthetic test 状态文案、启停词，以及页面命令正文的折行投影与可见行数由这一份实现给出，卡片与页面各自套用自己的宽度 |
| `src/render/footer/tasks-surface.ts` | `renderTasksSurface`、`taskIdOf`、`formatElapsed` | `/tasks` 的卡片渲染与共享领域投影：任务身份与耗时口径由这一份给出，卡片与页面各自套用自己的宽度与状态措辞 |
| `src/render-fullscreen/footer/choice-surface/question.ts` | `renderQuestionSurface` | fullscreen 用户问题全宽底部 footer surface：tab、问题正文、焦点说明多行预览、Other 光标、内容预算与点击候选 |
| `src/render-fullscreen/footer/choice-surface/permission.ts` | `renderPermissionSurface`、`renderPermissionReaderPage` | fullscreen 工具审批全宽底部 footer surface：标题分层、命令分区与工作目录、shell 悬挂缩进、剩余预算正文、选项窗口与反馈输入、点击候选；以及整屏全文阅读页 |
| `src/render/footer/choice-surface/text.ts` | `sanitizeChoiceSurface`、`formatChoiceSurfaceTitle` | choice surface 的共享文本净化与标题拼接：inline card、question、permission 共用同一份字段清单，来源标签显式拼接 |
| `src/render/footer/choice-surface/reader.ts` | `isPermissionReaderSurface`、`projectPermissionReaderRows`、`permissionReaderBodyHeight`、`renderPermissionReaderCard` | 审批全文阅读模式的共享投影与 inline 阅读卡片：外壳行数、正文预算、折行宽度与滚动上界同源 |
| `src/render-fullscreen/footer/choice-surface/row.ts` | `paintSurfaceRow` | 全宽 surface 的单行底色绘制：gutter 同底色、焦点行 `selectionBackground`、超宽先剥样式再截断 |
| `src/render-fullscreen/footer/choice-surface/inline-input.ts` | `formatInlineInputViewport` | 单行行内输入的光标跟随视窗与光标列偏移，供 question / permission 共用 |
| `src/render-fullscreen/footer/surface.ts` | `renderFullscreenFooterSurface` | fullscreen footer 组合入口：question-surface/permission-surface/status-surface/context-surface/effort-surface 分派、共享 command surface、composer fallback、首行槽位与 footer 预算 |
| `src/render-fullscreen/footer/status-surface.ts` | `renderFullscreenStatusSurface`、`projectStatusSurface`、`clampStatusSurfaceLines`、`statusSurfaceBodyHeight`、`calculateStatusSurfaceScrollMetrics` | fullscreen `/status` 全宽贴底 footer surface：概览宽窄布局、三页正文、tab 点击、正文滚轮、位置提示、18 行封顶与正文预算、滚动 metrics；行底色复用 `choice-surface/row.ts` |
| `src/render-fullscreen/footer/context-surface.ts` | `renderFullscreenContextSurface`、`CONTEXT_SURFACE_MAX_ROWS` | fullscreen `/context` 全宽贴底 footer surface：总览/明细宽窄布局、16 行上限、固定裁剪、无滚动/指针区域 |
| `src/render-fullscreen/footer/effort-surface.ts` | `renderFullscreenEffortSurface` | fullscreen `/effort` 全宽贴底 footer surface：标题/已应用档位、渐变轨道、短标签、说明、键位提示与轨道/标签预览区域 |
| `src/render/blocks/banner-renderer.ts` | `renderBanner` | 启动 banner：大字标题、紧凑 box、BTW 变体与宽度收缩 |
| `src/render/blocks/message-renderer.ts` | `renderUserBlock`、`renderConversationReferenceBlock`、`renderAssistantBlock`、`renderShellBlock(Lines)`、`renderErrorBlock`、`renderCompactionNoticeBlock`、`renderLocalNoticeBlock`、`renderReasoningSummaryBlock`、各 `*MessageLines`、`renderShellMessageLines` | 各 role 的消息行与 block 渲染；shell 行/block primitive 供运行期投影复用 |
| `src/render/blocks/pending-preview-renderer.ts` | `renderPendingAssistantLines` 与各 pending 子渲染 | thinking、tool call、并行子 Agent、streaming、reasoning 与 shell 输出的有界预览 |
| `src/render/blocks/streaming-text.ts` | `getCommittableStreamingText`、`getCommittableReasoningText`、`renderStreamingCommitLines` | streaming 稳定文本边界与 commit 行投影 |
| `src/render/blocks/symbol-message-renderer.ts` | `renderSymbolMessage`、`renderMessageLine`、`padToDisplayWidth`、`wrapContentLine`、`clampToDisplayWidth` | 符号消息行布局 primitives：前缀缩进、换行、补宽与显示宽度截断 |
| `src/render/subagent-renderer.ts` | `renderSubagentRunBlock`、`renderSubagentRunAppendBlock`、`renderSubagentPendingLines`、`renderSubagentViewIndex` | 子 Agent 过程 rail、footer 活动预览与会话窗口 run 索引 |
| `src/render/colors.ts` | `colorText`、`colorBackground`、`styleText`、`resolveFooterTheme` | color/style 到 ANSI 的统一应用 helper |
| `src/render/tool-message-renderer.ts`、`src/render/tool-message-renderers/` | 顶层路由、`apply-patch.ts`、`bash.ts`、`memory.ts`、`use-skill.ts`、`shared.ts` | 顶层公共入口和通用 fallback；子模块负责专属工具投影与共享换行 |
| `src/input/graphemes.ts`、`src/render/layout.ts`、`src/render/width-data.ts` | `splitGraphemes`、`charWidth`、`displayWidth`、`isPlainAsciiLine`、`isInRanges` | 字符宽度口径单点：Unicode 数据表与区间查找集中在 `width-data.ts`，`splitGraphemes` 对不含 cluster 边界码点的文本按码点切分，其余回退 `Intl.Segmenter` |

## 光标和重绘细节

footer renderer 保存两类局部状态：

- `previousHeight`: 上一次 footer 的逻辑高度
- `previousCursorRow`: 上一次光标在 footer 内的逻辑行位置

普通重绘时，`app-renderer.render` 先把当前可提交的流式前缀追加到历史区，再委托 footer renderer 清理并重绘 footer 临时区域；没有新增前缀时自然退化为纯 footer redraw。transcript 发生事实新增时，`app-renderer` 统一执行“clear footer → append block → redraw footer”，保持历史输出 append-only；相邻且同 call id 的 tool_call/tool_result 会聚合为一个渲染块。

当检测到 terminal columns 变化或 terminal rows 变小时，`app-renderer` 走 destructive recovery：重置滚动区域与样式，清可见屏幕，清 scrollback，回到左上角后再输出完整 app snapshot，并同步 footer 的局部形状；压缩主会话的 snapshot 只含压缩提示与活跃 transcript，不包含 journal 中的旧原文。行数变小时旧 footer 可能已被挤入 scrollback，因此不能只依赖 footer 局部清理；仅 rows 变大时只同步尺寸，不主动清屏重放。这个策略让 transcript 内容记录保持 append-only，同时避免依赖输出物理行数估算。

grapheme 切分与会话文本宽度判定走等价快路径，用来压低 destructive recovery、`/resume` 恢复和 resize 这类全量重绘的成本。`splitGraphemes` 只在文本不含 cluster 边界相关码点时按码点切分（保守白名单 + 零宽表守卫，未覆盖的脚本一律回退 `Intl.Segmenter`）；`displayWidth` 与消息块换行对纯可打印 ASCII 直接按长度或宽度预算处理，含 ANSI 序列、制表符、换行或非 ASCII 时回到逐 grapheme 路径。两条路径的切分结果逐元素一致，换行点与宽度结果不变：实测 32MB / 3372 条记录的会话在 120 列下全量投影耗时从 3.6s 降到 1.2s，投影输出 sha1 与优化前一致。

slash runtime 与 modal 状态接入后，footer 的重绘规则是：

- 普通输入态下，footer 渲染 composer、可选 slash suggestions 和 status line，并把光标放回 composer 的逻辑位置
- 命令会话、工具授权、用户问题、文件选择器或 MCP 诊断态下，footer 改为渲染对应 command surface；多数 surface 会隐藏光标，直到会话关闭或切回普通输入态
