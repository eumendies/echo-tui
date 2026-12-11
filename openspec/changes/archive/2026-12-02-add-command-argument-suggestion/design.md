## Context

`SlashSuggestionContext` 是 composer 编辑态的派生状态：`getState(composerText)` 每次渲染都重新求值，判定只有两句——必须以 `/` 开头、不能含任何空白；候选项来自静态 `SlashCommandDescriptor` 列表的 `name.startsWith(prefix)`；`completeSelection` 固定返回 `/命令名`。

渲染侧完全复用：inline 与 fullscreen 都调用同一个 `renderSlashSuggestionLines`，读的是 `RenderState.slashSuggestions = {options, selectedIndex}`。方向键、可见条目上限、高度窗口化和鼠标命中都已就位。

输入侧由一个低优先级 interceptor 承接：`active-input-resolver` 的 `slash-suggestion` 消费者 → `AppContext.handleSlashSuggestionEvent`，Up/Down 移动、Tab/Enter 补全、鼠标按 index 分发。现有 spec 已经固定了两个语义：Tab 补全并消费事件；Enter 补全后继续进入提交路径。

因此本变更的重心是「候选从哪来」和「补全往哪写」，渲染与导航不需要动。

## Goals / Non-Goals

**Goals:**

- 参数候选做成命令自己的可选能力；新增一个支持参数建议的命令不需要改核心判定、补全或渲染。
- `/cd` 在参数阶段列出目录，支持 `~` 与相对路径前缀，补全后可以直接继续往里敲。
- `/mode` 用同一协议提供静态枚举候选，证明该扩展点对「无 I/O」的命令同样成立。
- Tab 与 Enter 的差异由命令自己判定，能区分「我还差几个字」和「我已经敲完了」。
- 目录读取带缓存，渲染高频调用不会变成高频 I/O。

**Non-Goals:**

- 不给 `/cd` 与 `/mode` 之外的其他命令加参数建议。
- 不新增 surface kind、独立面板或命令式选择器。参数建议是 composer 内的候选行，不是面板。
- 不支持 `~user` 形式。
- 不改变命令名阶段的匹配、排序与补全行为。
- 不把 `SlashSuggestionContext` 迁到 `src/app/modal/`（见决策 6）。

## Decisions

### 决策 1：候选函数挂在命令 handler 上，只读能力由上下文注入

handler 可选声明一个参数候选函数，签名收敛为「已输入参数文本 + 工作目录能力 → 候选列表」。工作目录能力复用 `CommandHost.workspace`，命令执行与参数提示拿到的是同一份能力，不另造一套。

这样命令层不直接 `import fs`，也不需要认识终端或渲染；`SlashCommandDescriptor` 保持纯数据，候选函数跟着 handler 走，`createSlashCommandDescriptors` 只做透传。

替代方案（未采用）：descriptor 声明 `argumentKind: 'directory'` 之类的字符串标识，app 层按标识注册实现。看似更松耦合，但命令的领域知识会被拆到两处——`/mode` 的枚举值本来就在 handler 里，拆出去就得重复定义一份，且新增 kind 仍需改 app 层映射表。

替代方案（未采用）：为参数候选单独定义一套注入能力（`capabilities: {listDirectories, isDirectory}`）。这样同一个 handler 会有两条取能力的路——`start()` 走 host、`suggestArguments()` 走注入，而 `src/commands/` 全目录本来就没有直接 `import node:fs` 的先例。能力应当只有一个来源。

替代方案（未采用）：handler 直接读文件系统。会让命令层出现平台依赖，也和「handler 只通过 host 调用受控能力」的既有分层冲突。

### 决策 2：判定从「不含空白」改为「按首个空白切分」

旧判定是 `/\s/u.test(text)` 直接返回空。新判定把文本切成命令名与参数两段：首个空白之前是命令名，之后全部是参数，参数可以为空串。

参数文本必须允许内含空白，否则 `/cd /Users/me/My Project` 这类路径永远得不到提示。代价是 `/cdx ` 这类前缀相近的输入也会进入参数阶段——由「该命令是否声明候选」挡住，`/cdx` 没有对应命令，自然不显示。

### 决策 3：`argumentComplete` 由命令判定，决定 Enter 是否补全

这是本次最关键的一条。两种用户意图必须能区分：

- `/cd /usr/lo` + Enter：少打了几个字，必须补全成 `/usr/local/` 才能切换成功。
- `/cd /tmp/` + Enter：已经敲完了，此时若按「补全再提交」，提交的会是选中子目录，用户被送进一个他没打算去的地方。

所以候选结果除列表外还要带一个「当前参数是否已是完整可提交值」的判定。`/cd` 用 `statSync(...).isDirectory()` 判断，将来的 `/mode` 用枚举成员判断。

Enter 逻辑因此变成：参数完整 → 原样提交；参数不完整 → 补全后提交。命令名阶段完全不变。

替代方案（未采用）：Enter 一律不补全。`/cd /usr/lo` 会直接报「目录不存在」，而提示明明就在屏幕上。

替代方案（未采用）：Enter 一律补全。`/cd /tmp/` 会跳进子目录，这是更糟的意外。

替代方案（未采用）：只在补全结果是「纯追加」时补全。规则不可预测，用户无法建立稳定预期。

### 决策 4：候选自带完整命令文本，核心层不做拼接

每个候选携带的是写回 composer 的完整文本（含 `/cd ` 前缀与目录末尾的 `/`），不是参数片段。Tab 直接整体写回，不再追加空格或分隔符。

目录候选以 `/` 结尾，正好支持「补全后继续往里敲」；将来的枚举型命令自己决定结尾形态。核心层不需要理解「补全后该追加什么」这类命令语义。

### 决策 5：目录缓存以绝对路径为键，前缀过滤在内存完成

渲染路径每 100ms 求值一次建议状态，输入一个字符也会求值。若每次都 `readdir`，在慢盘或大目录上会有可感知卡顿。

缓存键是解析后的绝对目录路径，值是目录名列表；换前缀不重新读盘，只重新过滤。缓存过期后重新读取，读取失败不写入缓存，避免不可读目录永久停留在成功状态。

替代方案（未采用）：缓存整个候选结果（含前缀）。前缀每敲一个字符变一次，命中率极低。

### 决策 6：不迁到 `src/app/modal/`，但把事件处理收敛进 context

`ModalPromptPort` 的契约是「阻塞式：挂起期间独占键盘，并向 footer 投影一个 surface」。slash suggestion 三条都不满足：普通字符必须继续进 composer；没有 `CommandSurface`，只有 composer 内部的候选行；活跃状态是派生的，不是持有的。`modal-prompt-contracts` 还有一条明确规定「无 surface 的浮层 SHALL NOT 为满足端口伪造空面板」。

但事件处理确实该从 `AppContext` 收回去。现在 `handleSlashSuggestionEvent` 与 `handleSlashSuggestionPointer` 里有真逻辑，而且已经在写 composer——这些本该属于 context。`FilePickerController` 的 `(composer, options)` 构造就是先例。

收敛后 `AppContext` 只保留一个只读引用，`createRenderState` 与输入仲裁链直接读它。

放在本变更里的理由是顺序：参数阶段要往补全逻辑里加「按阶段分叉」和「完整性判定」，在旧的转发结构上改会让 `AppContext` 继续膨胀。先收敛再做功能，diff 更小也更容易审。

### 决策 7：参数建议沿用同一个 `SlashSuggestionState`

渲染层零改动。`options` 是 `CommandSurfaceOption`，`description` 本就是可选的；目录候选把末尾 `/` 放进 `label`，说明放进 `description`，不需要新字段。

## Risks / Trade-offs

- **每帧求值 + 一次 statSync** → 目录列表走 `workspace` 端口内缓存，完整性判定每次一次 `statSync`，成本远低于 `readdir`；失败即视为不完整，不会阻塞提交。
- **大目录的候选体积** → 过滤在内存完成，但几千个条目仍会生成一个大数组。候选行由既有可见上限与高度预算窗口化，渲染不随之膨胀；内存侧接受一次性数组开销。
- **路径含空格** → 参数阶段允许空白，补全写回的是完整命令文本，提交时由 `/cd` 自己解析，不会被切词。
- **`~` 形式保留** → 补全写回 `~/code/` 而非绝对路径，与用户输入一致，但复制出去在别的程序里不一定可用。接受这个取舍，因为一致性优先。
- **缓存过期策略** → 缓存不主动监听目录变化，只按时间失效；刚创建的目录可能要等一次过期才出现。`/cd` 是低频操作，可以接受。
- **`argumentComplete` 语义漏实现** → 若某命令忘记实现，默认按「不完整」处理，退化成「Enter 总是补全」，与旧行为一致而不是报错。

## Migration Plan

无数据迁移。建议落地顺序：

1. 先做纯重构：把事件处理与 composer 注入收敛到 `SlashSuggestionContext`，`AppContext` 只留只读引用，行为不变、测试只改调用点。
2. 再加参数阶段：判定切分、候选调用、补全写回、`argumentComplete`。
3. 最后接 `/cd` 与目录 provider。

回滚只需移除 `/cd` 的候选声明；其余命令未声明能力时行为与变更前完全一致。

## Open Questions

- `/mode` 是否值得跟进。协议已能承载，但枚举候选的收益小于路径，留待用户确认。
- 是否需要为参数建议提供独立的可见条目上限。当前复用 `slashSuggestionMaxVisible`，目录候选可能比命令名候选更需要更大的窗口。
- 是否需要为参数阶段提供独立的可见条目上限。已确认不做：复用 `ui.slashSuggestionMaxVisible`，避免同一个列表出现两套可见规则。
