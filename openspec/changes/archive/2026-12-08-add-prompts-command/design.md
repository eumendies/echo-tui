## Context

`/prompts` 的目标形态已经在 `scripts/demos/prompts.js`、`scripts/demos/prompts-layout.js` 和 `test/demo/prompts.test.js` 里做过一轮可视化验证：三层界面（列表 / 表单 / 删除确认）、键位、校验文案、两种后端的布局都跑通过。demo 是脚手架，不是实现：它把 inline 与 fullscreen 的渲染塞进同一个 layout 文件、自己画了假标签栏，也自己模拟了消息历史，这些都必须按仓库现有的分层重做。

现有可复用的形状有三条：

- **领域能力经 `CommandHost` 暴露**：`skills`、`mcp`、`memory` 都有受控端口，handler 不碰文件系统。
- **surface 只描述事实**：`/memory`、`/hooks` 的 surface 携带层级、条目 id、草稿与错误，行宽、折行、窗口全在渲染层。
- **内容型用户数据放独立文件**：`~/.echo/memories.json`、skill root 下的 `skills.json` 都不写进 `config.json`。

约束：不用第三方库；`src/render/`（inline）只修缺陷、新 surface 走 `src/render-fullscreen/pages/`；`--once` headless 不装配 command。

## Goals / Non-Goals

**Goals:**

- 用户能用 `/prompts` 新建、编辑、删除自己的预设提示词，改动立即落盘。
- 用户能用 `/<name>` 把预设正文当作一条普通 user 消息发送，并可用 `/<name> 补充说明` 在正文末尾追加一次性内容。
- 预设名出现在 `/` 补全里，与内置命令、MCP prompt、skill 并列且顺序确定。
- 名称、正文、重名冲突在保存时就给中文错误，而不是等到调用时才失败。
- inline 卡片与 fullscreen 整屏页面共享同一份 surface，两个后端都不需要 handler 感知。

**Non-Goals:**

- 不做项目级预设、不做团队共享。第一版只有 `~/.echo/prompts.json`；手工把文件放进仓库再由别人复制属于用户行为，系统不提供 scope 维度。
- 不做启停开关。要停用就删除；保留条目但不注册命令需要额外的状态轴，暂不引入。
- 不做占位符语法（`{{args}}`）。参数只做「追加到正文末尾」。
- 不监听文件变化做运行中热更新，不引入 watcher。
- 不做鼠标点击与滚轮，不引入翻页键。
- 不改变 `--once` 路径；headless 仍没有 slash command。

## Decisions

### D1 预设存在独立文件 `~/.echo/prompts.json`，不进 `config.json`

`config.json` 的读模型是「归一化设置」：`UserConfigContext` 为每个域维护指纹与草稿，`/config` 保存时按域事务提交。预设是多行长文本内容，放进配置会让 `config.json` 体积、域校验和 diff 可读性一起变差，且不需要「设置」那套 draft/apply 语义。

替代方案：写 `config.json` 的 `prompts` 节点，复用它已有的原子写与 watcher。放弃它，是因为 `memory` 已经证明「用户显式维护的内容」放独立文件更合适；而且预设不需要 watcher 传播到其它子系统。

### D2 名称即身份，数组顺序就是列表顺序

条目是 `{name, description, body, createdAt, updatedAt}`，没有 id。名称本来就要求唯一，再加 id 只会产生两份身份。列表顺序取文件数组顺序，保存时保持位置、新增追加到末尾——这样 demo 里「新增后选中新条目」「改名后仍在原位」的行为自然成立，用户也能手工调顺序。

### D3 读取时校验结构，保存时才校验重名

读取按整文件校验：`version`、`prompts` 数组、每条的名称格式 / 正文非空 / 名称唯一。任一条目无效就返回错误并让面板显示，禁止写入——与 `memory-store` 一致，避免把用户手写的文件覆盖成空列表。

「与内置命令重名」「与当前 skill 重名」**只在保存时**校验。理由是这两个集合会随版本和项目变化：今天合法的名字，明天可能因为新增内置命令而冲突。把它写进读取校验，等于让旧文件在升级后突然打不开。

运行期若出现重名（用户手工改了文件），内置命令优先——handler 列表按序匹配，预设调用 handler 排在所有内置命令之后。

替代方案：读取时就把冲突条目丢掉。放弃它，因为静默丢用户数据，也拿不到可解释的错误。

### D4 端口内做「文件签名缓存」，只为补全这类高频读取

补全清单在每次渲染时求值（`AppContext.createRenderState` → `SlashSuggestionContext.getState`），不能每次都读盘解析。端口内部缓存最近一次**成功**读取的结果，签名为 `mtimeMs + size`（文件不存在是独立状态）。签名变化即重读，因此 fullscreen 多标签下「A 标签保存、B 标签补全就能看到」自然成立，不需要跨会话广播。

保存与删除成功后主动失效缓存，因为同一秒内的两次写入可能拿到相同的 `mtimeMs`。

替代方案：只缓存一次、进程内不刷新（`skills` 的做法）。放弃它，因为 `mtimeMs + size` 的代价只有一次 `statSync`，而多标签一致性带来的收益是可见的。

### D5 参数以空行追加到正文末尾

`/<name> 补充说明` 生成 `body + "\n\n" + argumentsText`。用空行而不是单换行，是为了让「模板段落」与「本次补充」在模型看来是两个自然段；这也和 `conversationReference` 等既有注入的分块风格一致。

保存时正文按 `\r\n? → \n` 归一并去掉首尾空白，使拼接结果确定。参数自身 `trim()` 后为空则完全等价于 `/<name>`。

替代方案：占位符替换。表达力更强，但要引入一套语法、校验和「没有占位符时参数去哪」的歧义，第一版不做。

### D6 拆成两个 handler，注册位置由优先级决定

- `PromptsCommandHandler`（有 `name` / `description`）只做管理界面，`match` 精确等于 `/prompts`。
- `PromptInvocationCommandHandler`（没有 `name`）只做 `/<name>` 调用，命中集合来自 `host.prompts`。它不产生 descriptor，补全项由端口的 `listDescriptors()` 提供——与 `SkillInvocationCommandHandler` + `listEnabledSkillDescriptors()` 同构。

顺序：`/prompts` 在常规命令区；调用 handler 放在所有内置命令、内置 workflow 与 MCP prompt 之后，**在 skill 万能 fallback 之前**。否则 `/<name>` 会被 skill fallback 吞掉。

内置命令名的保留集合通过构造参数以 getter 形式注入（`createDefaultSlashCommandHandlers` 内部在已建好的 handler 数组上现读），避免 handler 反向 import 注册表造成循环依赖；skill 名集合从 `host.skills.listSkills()` 现读。

### D7 两种后端各一份渲染器，共享一份 surface

`prompts` surface 携带：`mode`（`list` / `edit` / `deleteConfirm`）、列表数据、选中下标、表单草稿与光标、最近错误、可选 notice。渲染层负责行宽、折行、窗口、列布局。

- inline：`src/render/footer/prompts-surface.ts`，卡片外壳 + 行内编辑 + 真实光标（复用车 `cells.ts` / `config-panel-rows.ts` 的既有行原语）。
- fullscreen：`src/render-fullscreen/pages/prompts-page.ts`，整屏页面（宽屏双栏、窄屏堆叠），并由 `pages/index.ts` 注册到 `PAGE_SURFACE_KINDS`、`pageSurfaceBodyHeight` 与分派表。

demo 的单一 layout 文件不能直接搬，因为它同时扮演渲染器、页面外壳与假标签栏；正式实现里标签栏由整帧布局统一提供。

### D8 调用走 `submit_user_message`，靠 `displayText` 保持界面可读

handler 返回 `{kind:'submit_user_message', text: body(+args), displayText: 原始命令文本, metadata: {promptInvocation}}`。界面与输入历史看到 `/<name> 补充说明`，模型看到正文；正文因此仍会经过常规提交路径的 `@path` 文件 mention 展开、图片附件等既有处理，不需要在预设里另造一套。

不写入任何 tool record：这与 `/init`、`/review`、slash skill 的语义一致，避免让模型以为发生了一次工具调用。

### D9 保存/删除反馈用 surface.notice，不用 `host.notice`

`host.notice` 在 fullscreen 是浮层、在 inline 退化成 transcript `local_notice` 记录。保存一条预设属于面板内操作，写进 transcript 会污染会话历史、也会进 `/copy` 与历史重绘预算。因此反馈作为 surface 字段由列表层显示，下一次切换层级即清除。

### D10 `promptInvocation` 纳入 journal 校验

metadata 新字段写进 `UserTranscriptMetadata`，并在 `transcript-journal.ts` 的 `isUserTranscriptMetadata` 中校验形状（`name` 为非空字符串，`argumentsText` 可选字符串）。规则与既有 `skillInvocation` / `mcpPrompt` 一致：非法形状使该 session 判定为不可恢复，而不是静默丢弃字段。

## Risks / Trade-offs

- **[新会话标题被命令名占据]** 会话标题取第一条 user record 的 `displayText`，因此以 `/<name>` 开头的会话标题就是 `/<name>`。→ 与 slash skill 完全一致，不额外处理；文档里说明可以用 `/clear` 或直接输入正文得到可读标题。
- **[手改文件导致面板打不开]** 任一条目结构无效会让 `/prompts` 只显示错误。→ 错误文案带文件路径与具体条目序号，与 `/memory` 的诊断风格一致；这是 fail-closed 的有意代价，避免覆盖用户文件。
- **[同一秒内两次写盘]** `mtimeMs + size` 可能不变而缓存陈旧。→ 保存/删除后显式失效缓存，签名只用于发现**外部**改动。
- **[补全读取失败时静默]** 文件损坏时补全不显示任何预设名，用户可能以为数据丢了。→ 打开 `/prompts` 会显示错误；补全不弹错是为了不打断输入。
- **[保留字随版本变化]** 升级后新增内置命令可能与既有预设重名。→ 运行期内置优先、手改文件不被拒绝；不额外做迁移或自动改名。
- **[正文注入不受限]** 预设正文没有 MCP prompt 那类 20,000 字节截断（那是对外部 server 的防护）。→ 保存时限制正文长度上限并在表单里给中文错误，避免误粘贴整份文件。
- **[删除 demo 脚手架]** `scripts/demos/prompts*.js` 与 `test/demo/prompts.test.js` 只是视觉验证稿，正式实现落地后冗余。→ 在任务的最后一步删除；若要保留可视化稿可以跳过该步，不影响产品代码。

## Migration Plan

无需迁移：默认路径下没有旧文件时读取返回空列表，`/prompts` 显示空态。回滚只需删掉命令注册与新增文件，用户数据文件与既有 transcript 的其它字段不受影响；带 `promptInvocation` 的旧会话在回滚后的严格校验下会变成不可恢复——这是与其它新增 metadata 字段相同的取舍，若在意可在回滚前不写入该字段。

## Open Questions

无。存储范围、参数语义、是否加启停三项已在提案阶段与用户确认（用户级、追加参数、不加启停）。
