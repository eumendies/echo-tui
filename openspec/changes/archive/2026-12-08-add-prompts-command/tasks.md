## 1. 领域类型与存储

- [x] 1.1 新建 `src/types/prompt.ts`：定义 `UserPrompt`（`name` / 可选 `description` / `body` / `createdAt` / `updatedAt`）与读取、写入、删除结果类型（成功携带最新列表，失败携带可展示中文原因），每个字段写中文域注释
- [x] 1.2 新建 `src/persistence/prompt-store.ts`：默认路径 `~/.echo/prompts.json`，读取缺失文件返回空列表、`ENOENT` 之外失败返回诊断；写入创建父目录并以临时文件 rename 原子替换，替换失败时清理临时文件；只保留有真实测试用途的注入缝（`storagePath` / `readFile` / `writeFile` / `rename` / `getNow`），`homedir` / `mkdir` / `stat` / `createTempPath` 与端口的 store 注入均不提供
- [x] 1.3 在同一模块内实现名称校验（`^[a-z0-9]+(?:-[a-z0-9]+)*$`、≤32 字符）、正文非空且 ≤20000 字符、描述 ≤120 字符，写入前把正文换行归一为 `\n` 并去除首尾空白；校验与存储合并为一个文件，避免 `prompts/` 顶层目录被持久化代码占用
- [x] 1.4 实现整文件结构校验：`version` 必须为 1、`prompts` 必须是数组、任一条目无效或名称重复即返回诊断，并且只用于读取判定，不得用空列表覆盖原文件
- [x] 1.5 实现保存（新增追加到末尾、编辑按名称保持位置、改名移除旧名）与删除，均返回写入后的最新列表
- [x] 1.6 实现供补全使用的内容缓存：以 `mtimeMs + size`（含文件不存在状态）为签名，签名不变时复用上次**成功**读取的结果；读取失败不写缓存，使权限恢复后可以直接重试；保存与删除成功后显式失效
- [x] 1.7 新建 `test/persistence/prompt-store.test.js`：覆盖首次写入建目录、缺失文件返回空、编辑保位、改名删旧名、名称非法 / 正文空 / 超长被拒、无效 JSON 与 `version` 不符不被覆盖、名称重复诊断、签名不变不重读、保存后签名变化触发重读、写盘失败保留原文件

## 2. CommandHost 端口与装配

- [x] 2.1 在 `src/types/command/host.ts` 的 `CommandHostApp` 加入 `prompts` 域：`list()`、`save(input)`、`remove(name)`、`listDescriptors()`、`createSubmission(name, argumentsText)`，每个成员写中文注释说明返回语义与失败形态
- [x] 2.2 新建 `src/app/command/prompts-command-port.ts`：构造 store、把保存与删除的失败折算成中文原因、把条目投影成 `SlashCommandDescriptor`（描述缺省时给出稳定的兜底文案）、在 `createSubmission` 内完成「正文 + 空行 + trim 后的参数」拼装与 `promptInvocation` metadata 组装
- [x] 2.3 在 `src/app/command/command-host.ts` 装配 `prompts` 端口，与既有 `skills` / `memory` 端口并列
- [x] 2.4 在 `test/app/command-host.test.js` 增补一条：host 暴露 prompts 能力且失败结果被折算成中文原因

## 3. 命令注册与调用

- [x] 3.1 新建 `src/types/command/prompt-surface.ts`：定义 `PromptsCommandSurface`（`kind`、`mode`、`title`、`prompts`、`selectedIndex`、`confirmIndex`、可选 `draft`（字段文本、焦点、当前编辑字段与光标）、可选 `editingName`、可选 `error` / `errorField`、可选 `notice`）并在 `src/types/command/index.ts` 聚合导出，为每个字段写中文域注释
- [x] 3.2 在 `src/types/command/surface.ts` 的 `CommandSurface` 联合里加入 `prompts`
- [x] 3.3 新建 `src/commands/prompts-command-handler.ts`：`name = 'prompts'`、`description = '管理预设提示词'`，`match` 只接受 `/prompts` 与尾随空白；实现三层状态机（列表 / 表单 / 删除确认）、↑↓ 走位、Enter 激活、Esc 逐级返回、字段行内编辑与 Ctrl+J 换行、保存前校验顺序（名称 → 正文）与失败保留草稿
- [x] 3.4 在 handler 内实现保存后的选中定位与 notice 文案（含改名时提示旧名不再可用）、删除确认默认焦点落在「取消」、删除后焦点回退到邻居、删除唯一一条后回到空态
- [x] 3.5 实现重名校验：内置命令名由构造函数注入的保留集合判定，skill 名从 `host.skills.listSkills()` 现读，两类错误文案区分
- [x] 3.6 新建 `src/commands/prompt-invocation-command-handler.ts`：无 `name` / `description`，`match` 解析 `/<name> [args]` 并询问 `host.prompts`，命中时返回 `{kind:'submit_user_message'}`，未命中返回 `{kind:'not_matched'}`
- [x] 3.7 在 `src/commands/resolve-slash-command.ts` 注册 `/prompts`，并把预设调用 handler 排在所有内置命令、内置 workflow 与 MCP prompt handler 之后、`SkillInvocationCommandHandler` 之前；内置命令名集合在数组构造完成后派生并注入 `/prompts`
- [x] 3.8 在 `src/app/session-runtime.ts` 的 slash 建议清单拼接中加入 `commandHost.prompts.listDescriptors()`，保持既有同名去重顺序（内置命令 → 预设 → MCP prompt → skill）
- [x] 3.9 在 `src/commands/help-command-handler.ts` 增加一行说明 `/prompts` 与 `/<name>` 的用法
- [x] 3.10 新建 `test/commands/prompts-command-handler.test.js`：覆盖三层返回、空列表进入新建、保存后焦点与 notice、改名 notice、删除确认默认焦点、删除后回退、名称非法 / 必填 / 超长 / 与内置命令重名 / 与 skill 重名 / 与自身以外的既有预设重名、Esc 丢弃字段编辑但保留其它字段、写盘失败草稿保留
- [x] 3.11 新建 `test/commands/prompt-invocation-command-handler.test.js`：覆盖无参数调用、带参数拼装（正文 + 空行 + 参数）、参数全空白等价无参数、未命中返回 `not_matched`、`displayText` 为原始命令文本、metadata 形状
- [x] 3.12 在 `test/commands/slash-command.test.js` 增补：`/prompts` 出现在默认 handlers 与 descriptors 中、`/<name>` 命中优先于同名 skill fallback、内置命令优先于同名预设

## 4. metadata 与 journal 校验

- [x] 4.1 在 `src/types/transcript.ts` 的 `UserTranscriptMetadata` 加入 `promptInvocation`（非空 `name` 与可选 `argumentsText`），写中文注释说明它标识一次预设调用
- [x] 4.2 在 `src/persistence/transcript-journal.ts` 的 `isUserTranscriptMetadata` 增加该字段校验：缺省合法、存在时必须是非空 `name` 且 `argumentsText` 为字符串
- [x] 4.3 在 `test/persistence/transcript-journal.test.js` 增补：合法字段恢复后保留、`name` 为空判为不可恢复、缺少该字段的旧会话仍可恢复

## 5. inline 卡片渲染

- [x] 5.1 新建 `src/render/footer/prompts-surface.ts`：渲染列表（含末尾新增入口、空态、窗口化与「↑/↓ N 更多」）、表单（标签列 + 值列、行内编辑光标、多行正文窗口与上方省略行数、动作行）、删除确认层、错误行与 notice 行，外壳复用 `config-panel-rows` 行原语
- [x] 5.2 在 `src/render/footer/command-surfaces.ts` 的 `renderCommandSurface` 加入 `prompts` 分支，沿用 `constrainLayoutTail` 的预算裁剪
- [x] 5.3 在 `src/render/footer/surface-hints.ts` 加入 `prompts` 分支：分层给键位（列表 / 表单 / 字段编辑 / 删除确认），正文编辑额外给出换行键，并按可用宽度逐级降级；确认 `HintedCommandSurface` 自动覆盖新 kind
- [x] 5.4 在 `src/render/footer/surface-metrics.ts` 确认 `prompts` 走默认不滚动分支（`maxScroll` 为 0、`windowSize` 为 1），不新增滚动域
- [x] 5.5 新建 `test/render/prompts-surface.test.js`：覆盖列表与新增入口、空态、表单三类值列截断、多行正文窗口与光标行、错误行与 notice 行、删除确认两层焦点，并断言所有行不超过给定宽度

## 6. fullscreen 整屏页面

- [x] 6.1 新建 `src/render-fullscreen/pages/prompts-page.ts`：实现 `promptsPageBodyHeight(rows)` 与 `renderPromptsPage`，外壳固定行号复用 `page.ts` 常量，标题按层级生成，副标题给出条目数或层级说明，反馈行从主体预算中扣除
- [x] 6.2 实现列表层的宽屏双栏（左列表 + 焦点预设的名称与折行正文预览，焦点在新增入口时右栏不留上一条正文）与窄屏单栏堆叠（预览压到列表下方，为列表保留最小行数）
- [x] 6.3 实现表单层与删除确认层：标签列 + 值列、单行字段真实光标、正文逻辑行窗口与省略行数、动作行贴底、删除动作使用危险语气、错误紧跟出错字段
- [x] 6.4 实现空态与极小终端降级（单行尺寸提示且帧长仍等于终端行数），最后一行键位提示来自 `surfaceHint` 并按宽度降级
- [x] 6.5 在 `src/render-fullscreen/pages/index.ts` 把 `prompts` 加入 `PAGE_SURFACE_KINDS`、`pageSurfaceBodyHeight` 与 `renderPageSurface` 分派
- [x] 6.6 新建 `test/render-fullscreen/prompts-page.test.js`：覆盖帧长等于终端行数、宽屏分栏与窄屏堆叠、焦点在新增项时右栏留白、反馈行占用预算、表单光标位置、正文窗口与省略行数、空态、极小终端降级、键位提示降级

## 7. 文档与收尾

- [x] 7.1 更新 `README.md`：命令表加入 `/prompts` 与 `/<name> [args]`，并补一段说明存储位置、参数追加语义与 transcript 展示形态
- [x] 7.2 更新 `docs/tui-architecture.md`：surface 表加入 `prompts`，命令分层说明预设调用 fallback 的位置与预设存储不属于 config 域的原因
- [x] 7.3 勾选 `ROADMAP.md` 第 58 项
- [x] 7.4 删除 demo 脚手架 `scripts/demos/prompts.js`、`scripts/demos/prompts-layout.js` 与 `test/demo/prompts.test.js`，确认 `test/demo` 其余用例不受影响
- [x] 7.5 运行 `npm run typecheck`、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;` 并全部通过
- [x] 7.6 交互式手动验证：`npm start` 后覆盖新建 / 编辑 / 改名 / 删除 / 空列表、`/<name>` 与 `/<name> args` 发送、`@path` 在正文中展开、`/` 补全搜到预设、两个后端分别打开面板、终端 resize 到极窄与极矮、Esc 逐级返回与 Ctrl+C 清理
