## Why

用户反复输入同一段长指令的成本很高：`/init`、`/review` 这类内置工作流只覆盖固定场景，skill 又是面向「带资源的多段流程」，两者都无法承载「一段可以随时改动、随手补一句就发送」的个人常用提示词。ROADMAP 第 58 项已经排入该能力，`scripts/demos/prompts.js` 也把列表、表单、删除确认三层界面和键位语义做过一轮可视化验证，现在具备把它落成正式命令的条件。

## What Changes

- 新增 `/prompts` 本地命令：查看、新建、编辑、删除用户自己的预设提示词，不触发 provider 请求、不写 transcript。
- 新增 `/<name>` 预设调用：命中已保存预设时，把正文作为一条 user 消息交给普通提交路径；transcript 与输入历史展示 `/<name>` 而不是正文。
- 预设正文后追加参数：`/<name> 额外说明` 把参数以空行分隔拼到正文末尾，使模板可以带一次性的补充说明。
- 预设存储在独立文件 `~/.echo/prompts.json`（用户级、可手工编辑），不写入 `~/.echo/config.json`。
- 预设名进入 `/` 补全列表，与内置命令、MCP prompt、skill 并列。
- 保存时校验名称格式、必填正文、与内置命令 / 当前 skill / 既有预设的重名冲突。
- 新增 `prompts` command surface：inline 渲染既有卡片，fullscreen 渲染整屏管理页面（宽终端双栏、窄终端堆叠）。
- `CommandHost` 扩展受控 prompts 能力（列出、保存、删除、命令描述符），handler 不直接读写文件。
- user transcript metadata 增加 `promptInvocation` 溯源字段，并纳入 journal 恢复校验。

## Capabilities

### New Capabilities

- `user-prompt-presets`: 预设提示词的领域模型与持久化（文件格式、原子写、校验规则、读取失败语义、签名缓存），以及 `/<name> [args]` 的匹配、正文拼装、`displayText` / metadata 与 transcript 行为。
- `prompts-command`: `/prompts` 管理命令本身的交互语义（三层结构、选中与焦点、行内编辑、校验错误反馈、保存与删除确认、键位提示、inline 卡片表现）。
- `fullscreen-prompts-page`: fullscreen 后端把 `prompts` surface 呈现为整屏页面时的外壳、双栏 / 堆叠布局、主体预算、空态与极小终端降级。

### Modified Capabilities

- `command-host-runtime`: `CommandHost` 新增受控 prompts 能力，供 `/prompts` 与预设调用 handler 使用，命名与既有的 skill / MCP / memory 能力一致。
- `transcript-journal-persistence`: user record 的 metadata 校验新增 `promptInvocation`，使带该字段的会话可正常 replay，非法取值被拒绝。

## Impact

- 新增：`src/persistence/prompt-store.ts`、`src/types/prompt.ts`、`src/types/command/prompt-surface.ts`、`src/commands/prompts-command-handler.ts`、`src/commands/prompt-invocation-command-handler.ts`、`src/app/command/prompts-command-port.ts`、`src/render/footer/prompts-surface.ts`、`src/render-fullscreen/pages/prompts-page.ts`。
- 修改：`src/commands/resolve-slash-command.ts`（注册与顺序）、`src/app/session-runtime.ts`（补全清单拼接）、`src/app/command/command-host.ts`（装配端口）、`src/types/command/{host,index}.ts`、`src/types/transcript.ts`、`src/persistence/transcript-journal.ts`、`src/render/footer/command-surfaces.ts`、`src/render/footer/surface-hints.ts`、`src/render/footer/surface-metrics.ts`、`src/render-fullscreen/pages/index.ts`、`src/commands/help-command-handler.ts`。
- 文档：`README.md` 命令表、`docs/tui-architecture.md` 的 surface 表与命令分层、`ROADMAP.md` 第 58 项；`scripts/demos/prompts.js`、`prompts-layout.js`、`test/demo/prompts.test.js` 在正式实现落地后删除（它们只是视觉验证脚手架，不进入 `tsc` 构建）。
- 不影响：`--once` headless 路径不装配 command，因此不支持预设；`/clear`、`/resume`、`/fork` 不改变预设；不改动 inline 既有任何其他 surface 的可见输出。
