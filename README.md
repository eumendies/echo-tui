# echo-tui

![echo-tui](docs/example.gif)

`@eumendies/echo-tui` 是一个运行在终端里的 AI 助手，支持流式回答、Markdown 与代码高亮、会话恢复、Skills、MCP 和本地工具调用。除了日常对话，还可以用它阅读项目、制定方案、修改代码或直接执行 shell 命令。

## 前置要求

- Node.js >= 20.3
- macOS、Linux，或 Windows Terminal + WSL2
- 建议安装 [ripgrep](https://github.com/BurntSushi/ripgrep)，用于文件搜索
- 使用真实模型时，需要相应服务的 API key；未配置时可先使用内置的 fake agent 体验界面

## 快速开始

```bash
npm install -g @eumendies/echo-tui
cd your-project
echo-tui
```

首次启动后，输入 `/config` 配置模型和界面偏好。Echo TUI 支持 OpenAI Responses、OpenAI Chat Completions、Anthropic Messages 兼容服务，以及 DeepSeek、Kimi、Z.ai、Minimax、StepFun、OpenRouter、Xiaomi 等内置 Provider 预设。

如果希望使用 Codex 订阅模型，也可以选择 `openai-codex-oauth`。该方式会使用本机已有的 Codex/ChatGPT 登录状态；Echo TUI 不负责发起登录，登录失效时需要通过 Codex 或 OpenAI 重新登录。

配置保存在 `~/.echo/config.json`。请勿把 API key 提交到代码仓库。需要手动配置 Provider、模型或 MCP 时，可在 Echo TUI 中调用内置的 `echo-tui-setup` Skill 获取说明。

更新或查看当前版本：

```bash
npm install -g @eumendies/echo-tui@latest
echo-tui --version
```

通过包管理器（如 `npm install -g`）安装的 echo-tui 会在启动时静默检查 npm registry 是否有新版本。发现新版本且你正处于空闲时，footer 会弹出「更新可用」提示：选择「立即更新」会退出 TUI、在前台运行 `npm install -g @eumendies/echo-tui@latest`（输出直通终端）并在完成后自动重启新版本；也可以选择「稍后提醒」（本次会话不再提示）或「忽略此版本」（出现更高版本时恢复提示）。检查每 24 小时最多联网一次，网络失败静默降级；源码运行（`npm start`）与 npx 运行不参与检查。

- 可在 `/config` → 常规关闭「启动时检查更新」。
- 检查缓存与忽略版本保存在 `~/.echo/update-state.json`；删除该文件会重置忽略状态。

## 单轮 CLI 对话

`--once` 适合脚本或命令行管道。它只输出本次回答，不进入交互界面，也不会保存为可恢复会话：

```bash
echo-tui --once "解释当前项目"
echo-tui --once explain this project
```

单轮模式默认只允许无需审批的安全操作。如果明确允许本次任务修改文件或执行其他受控工具，可以使用：

```bash
echo-tui --once --full-access "按要求修改文件并运行检查"
```

`--full-access` 仅对当前命令生效，可能执行破坏性操作，并且不提供 `/undo` 回滚。请只在信任当前项目和任务内容时使用。

## 交互模式

底部状态行会显示当前模式。按 Tab 可以循环切换，也可以使用 `/mode`：

| 模式 | 用途 |
| --- | --- |
| `normal` | 普通对话，允许模型按授权使用工具 |
| `plan` | 只读分析和制定方案，不修改文件 |
| `shell` | 执行 shell 命令，并把结果提供给模型 |
| `shell-local` | 只在本地执行和显示 shell 命令 |

## 常用按键

| 按键 | 行为 |
| --- | --- |
| Enter / Ctrl+J | 发送 / 插入换行 |
| Up / Down | 浏览历史、移动光标或选择候选 |
| Tab | 补全命令或 Skill；无候选时切换模式 |
| `@` | 在普通/计划模式的开头或空白后键入，打开文件/目录选择器 |
| Esc | 关闭当前面板或中断正在执行的任务 |
| Ctrl+C / Ctrl+D | 退出 |
| Ctrl+A / Ctrl+E | 光标移到当前逻辑行首 / 行尾 |
| Ctrl+U / Ctrl+K / Ctrl+W | 删除到行首 / 删除到行尾 / 删除前一个词 |
| Ctrl+← / → 或 Alt+← / → | 光标按词向前 / 向后移动 |
| Ctrl+Delete 或 Alt+Delete | 删除后一个词 |

macOS 上 `Option` 即 `Alt`：iTerm2 与 Terminal.app 默认把 `Option+←/→` 发送成 readline 风格的 `ESC b`/`ESC f`，这两类编码都已支持，无需改动终端设置。`Command`（⌘）默认被终端自身占用，不参与上述快捷键。

文件选择器中可查询、浏览目录，用 Space 或鼠标多选；只有 **Enter 确认**才建立文件引用并高亮，支持目录、文本、PDF 和图片。Esc 取消并保留 `@query` 普通文本。邮箱、版本号、紧邻中文的 `@` 不打开选择器，中文描述可写成 `请看 @`；shell 模式保持字面输入。

手写或粘贴的 `@path`（包括带引号路径）不会自动高亮或附带文件；终端支持 bracketed paste 时，粘贴单个 `@` 也不打开选择器。编辑已确认引用内部或删除其任意部分会撤销引用，改回原文也不会自动恢复，需重新选择确认；仅编辑范围外正文不影响引用。当前会话的输入历史保留各条目的确认状态，旧会话恢复的纯文本历史不会推断文件引用。

模型回答期间仍可编辑下一条消息，也可以使用 `/help`、`/status`、`/context`、`/usage` 和 `/copy`。提交的新消息会在当前回答结束后自动发送；同一时间最多保留一条待发送消息。

## 常用命令

| 命令 | 行为 |
| --- | --- |
| `/help` | 查看帮助 |
| `/config` | 配置常规偏好、模型、主 Agent 工具、沙箱和主题 |
| `/model` `/effort` | 切换当前会话的模型和推理等级 |
| `/mode` | 切换交互模式（支持 `normal`\|`plan`\|`shell`\|`shell-local` 参数提示） |
| `/status` | 查看当前项目、模型和会话状态 |
| `/context` `/usage` | 查看上下文占用和本地 Token 用量 |
| `/clear` `/compact` `/resume` | 开始新会话、压缩上下文、恢复历史会话 |
| `/fork` | 从当前会话创建一个独立的对话分支 |
| `/cd` | 切换工作目录并把当前会话迁移过去（输入路径时提示子目录） |
| `/reference` | 把一个历史会话作为下一条消息的参考 |
| `/diff` `/undo` | 查看文件改动、回退上一轮改动 |
| `/tasks` | 查看后台任务 |
| `/mcp` `/hooks` `/skills` | `/mcp` 启停、编辑 MCP Server 配置并浏览其 tools/resources/prompts，管理 Hooks 和 Skills |
| `/agents` | 查看和管理内置、用户级与项目级 Subagent |
| `/prompts` | 查看、新建、编辑和删除预设提示词 |
| `/init` `/review` | 初始化项目指令、审查当前 Git 改动 |
| `/<skill-name> [args]` | 调用已启用的 Skill |
| `/<preset-name> [补充说明]` | 发送一条预设提示词；补充说明以空行追加到正文末尾 |

### 上下文压缩与历史

自动压缩或 `/compact` 成功后，模型使用摘要与近期记录，模型上下文的记录区释放已压缩原文；完整原文仍保存在会话 JSONL journal 中，不因压缩删除。压缩本身不清除终端已有 scrollback；resize、主题切换或恢复后的主会话重绘展示压缩提示与当前可见的活跃后缀。

**全屏主会话可持续向上滚动到最早可用的消息，包括压缩前原文。** 先折叠已结束的过程，再按窗口需要排版消息；回看时按需读取并保留已访问的内容，内存随浏览量增长。点击「回到底部」直接显示内存中的最新输出，恢复跟随后释放远处的缓存。首次跨过压缩边界时，较大的日志可能需要等待建立索引。

全屏的 BTW 和子 Agent 窗口也能滚动、跨屏选择和复制，不再限制为最近 2,000 行。BTW 只能回看当前旁路会话仍保留的记录，已压缩释放的原文无法恢复。子 Agent 窗口显示当前选中运行的完整过程。

**只有 inline 模式提供历史重绘预算设置**，默认约 **1,000 行**，可在 `/config` → 常规选择 500/1000/2000/5000/10000 行或不限（`ui.historyRenderLineLimit: 0`），保存或外部配置更新后即时生效。完整消息/关联块可能超出软预算；被省略的历史未删除、不影响模型上下文。初始重绘即使选不限也不越过压缩驻留边界；普通增量输出的 scrollback 仍可继续增长，独立视图和 headless 输出不受影响。详见[历史重绘预算配置](docs/configuration.md#历史重绘预算)。

`/undo` 可回退上一轮对话和助手记录的文件修改，也支持连续回退多轮。Shell 操作不会完整撤销；文件存在冲突或命令仍可能写入时，会阻止回退并提示原因。

`/copy` 仍可复制旧消息原文，`/fork` 保存完整有效历史为独立分支，`/undo` 仍可跨压缩边界回退。这些历史操作及恢复可能临时全量读取 journal，存在内存峰值；压缩不是整个进程的内存上限，也不限制 Undo 文件快照、输入历史或 shell-local 输出。详见[驻留语义与验证边界](docs/compacted-transcript-memory.md)。

## 项目指令与扩展

### 项目指令

Echo TUI 默认读取 `AGENTS.md`，也可以在 `/config` 中改为 `CLAUDE.md`。把文件放在项目目录中，可以告诉助手项目结构、编码规范和验证方式；把文件放在 `~/.echo/` 下，则可以设置个人通用习惯。

如需完全替换默认的基础 System Prompt，可以在 `/config` → 常规 → 系统提示词中查看当前生效来源、编辑项目或用户级 `SYSTEM.md`，或删除覆盖文件以恢复内置默认。项目级 `SYSTEM.md` 优先于 `~/.echo/SYSTEM.md`；覆盖只替换基础文本，cwd、`AGENTS.md`、Skills 与 memory 段落仍由运行时追加。修改在下一轮 assistant run 生效。

### Skills

项目级 Skill 放在 `.echo/skills/<name>/SKILL.md`，个人 Skill 放在 `~/.echo/skills/<name>/SKILL.md`。使用 `/skills` 可以启用、停用 Skill，并为显式调用选择模型。

### 自定义 Subagent

自定义 Subagent 是主 Agent 可通过 `run_subagent` 委派的有界角色。个人定义放在 `~/.echo/agents/<name>.md`，项目定义放在项目根目录的 `.echo/agents/<name>.md`；同名时项目级优先，`explorer` 和 `worker` 保留给内置定义。

定义使用严格、受限的 frontmatter，不执行完整 YAML、模板或环境变量替换。以下示例可保存为 `.echo/agents/security-reviewer.md`：

```markdown
---
description: Review authentication code and report concrete security risks.
capability: readonly
model: reviewer-model
effort: high
tools:
  - read_files
  - glob
  - grep
  - run_bash_command
skills:
  - security-playbook
mcp: false
---

# Security reviewer

Inspect only authentication-related code. Cite file paths and return prioritized findings.
```

- `description`、`capability`、`tools` 必填；`model`、`effort`、`skills`、`mcp` 可选。`model` 引用 `/config` 中的模型 profile ID。
- `capability: readonly` 只能从只读工具中选择能力（含 MCP 资源读取工具），不能启用 MCP tools；严格白名单外的 Bash 在交互模式需要人工批准，在 headless 模式中即使使用 `--full-access` 也会拒绝。`capability: general` 使用普通工具风险策略，并可通过 `mcp: true` 使用父运行已经初始化的 MCP 工具。
- `effort` 缺省或设为 `inherit` 时继承父 turn 的 effort，也可固定为 `none`、`low`、`medium`、`high`、`xhigh` 或 `max`。
- `skills` 限制该 Subagent 能加载的 Skill：缺省不写时允许加载全部 enabled Skills，写成空列表明确禁止加载，写名称列表时只允许加载列出的 enabled Skills。
- 使用 `/agents` 可以创建、编辑或删除定义，也可以为内置 `explorer`、`worker` 设置 model/effort/Skills override。

自定义 Subagent 不支持覆盖内置名称、嵌套委派、绕过审批或提升 manifest 声明之外的权限；它也不是独立会话、插件沙箱或会话迁移机制。

### MCP、Hooks 与主题

- 使用 `/mcp` 管理 MCP：总览里 Space 启停、Enter 进入某个 server 编辑配置（transport/url/command/args/cwd/env/headers/timeoutMs，密钥掩码且留空表示不改），也可只读浏览该 server 的 tools、resources（含 templates）与 prompts；改动只在「保存并重载」时写盘。
- 配置并启用了至少一个 MCP Server 时，可通过 `list_mcp_resources` 与 `read_mcp_resource` 读取 server 声明 `resources` capability 的资源：读取是只读操作、不请求审批，在 plan 模式、BTW 与 `/review` 只读运行、子 Agent 和 headless `--once` 中都可用；二进制内容只返回 mimeType 与字节数占位符，超限文本沿用落盘预览。
- Server 声明 `prompts` capability 时，其 prompt 会注册成斜杠命令 `/<server>:<prompt>`（`/` 补全可搜到）：参数按声明顺序用空格传入，也支持 `name=value`，缺必填参数会弹出输入面板；提交后 messages 按序拼成一条用户消息注入对话，正文带 `[user]` / `[assistant]` 角色标签，超长内容截断并追加 marker。
- Server 在 `tools/list` 中声明 `readOnlyHint: true` 的工具按只读放行，调用时不请求审批；该注解由 Server 提供、属于不可信提示，只应连接你信任的 MCP Server。
- 使用 `/hooks` 在回答、工具调用或上下文压缩等事件发生时运行本地命令 (比如使用terminal-notifier在完成回答、需要审批时发送通知)。
- 使用 `/config` 的“外观”页面切换主题；自定义主题保存在 `~/.echo/theme.json`。

### 预设提示词

用 `/prompts` 维护自己的常用指令，保存在 `~/.echo/prompts.json`，可以直接手工编辑；与内置命令或当前 skill 重名会在保存时被拒绝。

保存后输入 `/<preset-name>` 就能直接发送，命令后追加的补充说明会用空行拼在正文末尾，例如 `/pr-notes 这次只写风险和测试`。

未知的 `/<name>` 不会被拦截：它和以前一样作为普通消息发给模型。

## 工具与授权

Echo TUI 可以读取和搜索文件、访问公开网页、执行 shell 命令、修改文件，并调用已配置的 MCP 工具。涉及文件修改、高风险命令或未声明只读的 MCP 工具时，交互模式会先请求授权（声明 `readOnlyHint: true` 的 MCP 工具免审批）；`plan` 模式始终拒绝写操作。

在 `/config` → **工具** 中选择主 Agent 可用的内置与 MCP 工具，显式保存后下一轮生效；TUI 与 `--once` 使用同一份 `tools.mainAgent.disabledTools` 配置，不影响 Subagent。`apply_patch` 与 `edit_file` 独立开关，可同时开启或关闭；名单缺失时默认 `[]`，两个编辑工具及其他可用工具默认开启，后续新工具也默认开启。常规页不再提供“文件编辑方式”二选一设置，旧 `tools.fileEdit.mode` 不再读取。Worker 的 definition 仅允许 `apply_patch`，不暴露或执行 `edit_file`，Explorer 仍无编辑工具，自定义 Agent 继续遵守自身白名单。详见[工具配置与旧字段处理](docs/configuration.md#主-agent-工具)。

`run_bash_command` 必需且不可关闭；工具选择不是安全权限隔离，关闭编辑或网络工具仍不能阻止 Bash 执行相应操作，实际限制继续由模式、审批和沙箱负责。审批授权及 `--full-access` 不能重新启用禁用工具。

工具审批策略独立于 interaction mode，配置在 `~/.echo/config.json` 的 `tools.approval`：

```json
{
  "tools": {
    "approval": {
      "mode": "auto",
      "modelProfileId": "fast-reviewer"
    }
  }
}
```

- `manual` 是默认值，保持现有人工审批。
- `auto` 使用指定的现有 `llm.models[].id` 发起无工具、无 reasoning 的独立判断；只有去除首尾空白并忽略大小写后精确为 `yes` 才允许当前一次。
- `no`、其他输出、配置错误或 Provider 错误都会回退现有人工审批。人工授予的当前会话权限优先，不会重复调用审批模型。
- `--once` 仍按默认 deny 或显式 `--full-access` 执行，不调用自动审批模型。

这些工具不在沙箱中运行。授权前请检查操作内容，并确保你信任当前工作目录、模型服务和 MCP Server。

## 会话与本地数据

交互会话会按工作目录保存在 `~/.echo/echo_tui/` 下，方便通过 `/resume` 继续之前的对话。会话内容是本地明文，请不要在对话中输入不希望保存在磁盘上的敏感信息。

- `/clear` 会开始新会话，但不会删除历史会话。
- `/fork` 只创建对话分支，不会创建 Git 分支、worktree 或文件快照；不同对话分支仍共享同一个工作目录。
- `/cd` 会把当前会话迁移到新目录的项目分区，之后只有新目录能 `/resume` 到它；文件系统、Git 状态和已产生的用量记录都不迁移。
- `--once` 不保存可恢复会话。
- 如需清理全部配置和历史数据，请先备份，再删除 `~/.echo`。

## 卸载

```bash
npm uninstall -g @eumendies/echo-tui
```

卸载只移除程序，不会删除 `~/.echo` 下的配置和会话。

## 从源码运行

```bash
npm install
npm run build
npm start
```

开发检查：

```bash
npm run lint
npm run typecheck
npm test
```

实现与架构说明见 [docs/tui-architecture.md](./docs/tui-architecture.md)。
