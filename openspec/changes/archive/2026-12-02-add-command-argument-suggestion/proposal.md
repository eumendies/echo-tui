## Why

slash suggestion 目前只覆盖命令名：`SlashSuggestionContext` 的判定是「以 `/` 开头且不含任何空白」，候选项来自静态 `SlashCommandDescriptor` 列表，补全固定写回 `/命令名`。一旦用户敲下空格进入参数，建议列表立刻消失。

`/cd <path>` 是第一个明显受损的命令：用户必须凭记忆手打路径，打错只能在提交后看到「目录不存在」。`/mode` 的四个枚举值同样只能靠记忆，虽然代价小一些，但行为不一致。

这不是给 `/cd` 单独加一个补全就能解决的问题。候选项来源必须做成命令自己的可选能力，否则每加一个需要参数提示的命令都要改核心判定层，而核心层最终会认识每一个具体命令。

## What Changes

- 命令 handler 可以可选地声明「参数候选函数」：给定已输入的参数文本与当前工作目录，返回候选列表。未声明的命令在参数阶段不显示建议，行为与现在一致。
- `SlashSuggestionContext` 的判定从「不含空白」细化为两段：`/前缀` 仍是命令名建议；`/命令名 ` 之后若有命令声明候选，切换为参数建议。
- 新增 `/cd` 的目录候选实现：只列子目录、支持 `~` 与相对路径前缀、前缀为空时在首行提供父目录、字母序排列、目录不可读时静默不显示。
- 补全语义按阶段区分。Tab 始终补全选中项并消费事件；Enter 在命令名阶段保持「补全后提交」，在参数阶段先由命令判定「当前参数是否已是完整值」——已完整则直接提交，未完整才补全后提交。
- 补全写回完整命令文本，并保留用户输入的形式（`~` 仍写 `~`，相对路径仍写相对），不强制展开成绝对路径。
- 渲染、方向键导航、可见条目上限、高度窗口化全部复用现有 slash suggestion 实现，不新增 surface kind。
- 目录读取带缓存，同一路径在一帧内多次查询不重复读盘；渲染路径每 100ms 调用一次建议计算，不能每次都触发 `readdir`。
- `/cd` 与 `/mode` 同时接入：前者验证动态目录来源，后者验证纯静态枚举来源，两者共用同一份候选协议，不新增命令专属分支。

## Capabilities

### New Capabilities

- `command-argument-suggestion`: 命令参数候选的声明协议、参数建议的触发边界、`/cd` 的目录候选语义、Tab/Enter 的分阶段补全规则、补全文本的输入形式保留、目录读取的缓存约束。

### Modified Capabilities

- `active-input-surface-routing`: 现有 requirement 规定 slash suggestion 的 Enter 为「补全后提交」，需要细化为按阶段区分：命令名阶段保持补全后提交，参数阶段在命令判定参数已完整时直接提交而不改写用户输入。

## Impact

新增：

- `src/types/command/argument-suggestion.ts`（参数候选协议）
- `test/app/command-argument-suggestion.test.js`

修改：

- `src/types/command/surface.ts`（`SlashCommandDescriptor` 增加可选的参数候选函数）
- `src/types/command/runtime.ts`（`MatchableCommandHandler` 同步该可选能力）
- `src/app/state/slash-suggestion-context.ts`（两段判定、参数候选调用、分阶段补全）
- `src/app/state/app-context.ts`（注入 composer 与工作目录能力，收敛事件处理）
- `src/app/command/workspace-command-port.ts`（目录枚举与缓存）
- `src/types/command/host.ts`（`workspace` 域增加目录枚举与存在判定）
- `src/app/create-app.ts`（把 `commandHost.workspace` 传给建议装配）
- `src/commands/cd-command-handler.ts`（声明目录候选、路径拆解与缓存无关的候选生成）
- `src/commands/mode-command-handler.ts`（声明静态枚举候选）
- `src/commands/resolve-slash-command.ts`（descriptor 派生时透传候选函数）
- `src/app/active-input-resolver.ts`（消费点跟随 context 收敛）
- `docs/tui-architecture.md`、`README.md`

不影响：命令名建议的匹配与排序、`slashSuggestionMaxVisible` 语义、fullscreen 与 inline 的渲染实现、`@` 文件选择器的优先级。
