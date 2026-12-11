## 1. 协议与扩展点

- [x] 1.1 在 `src/types/command/` 定义参数候选协议：候选结构（显示文本、可选说明、完整命令文本）、候选请求（参数文本、工作目录能力）、候选结果（候选列表与参数完整性判定），每个字段写中文注释
- [x] 1.2 在 `src/types/command/runtime.ts` 与 `src/types/command/surface.ts` 给 handler 与 descriptor 增加可选的参数候选声明
- [x] 1.3 在 `src/commands/resolve-slash-command.ts` 的 descriptor 派生中透传该声明，确认未声明时 descriptor 结构不变

## 2. 建议状态重构（行为不变）

- [x] 2.1 把 `SlashSuggestionContext` 改为接收 composer 与候选能力，暴露状态求值、事件处理与鼠标处理，删除 `AppContext` 中的两个转发方法
- [x] 2.2 `AppContext` 只保留 `readonly slashSuggestionContext`，`createRenderState` 与输入仲裁链改为直接读取；`configureSlashSuggestions` 保留为一次性装配入口
- [x] 2.3 更新 `test/app/app-context.test.js`、`test/app/active-input-resolver.test.js` 中受影响的调用点，确认重构后行为完全一致

## 3. 参数阶段判定与补全

- [x] 3.1 把「以 `/` 开头且不含空白」改为「按首个空白切分命令名与参数」，参数文本允许包含空白且可为空串
- [x] 3.2 参数阶段只在对应命令声明候选时求值；未声明、候选为空或高优先级状态活跃时返回 null
- [x] 3.3 补全写回改用候选自带的完整命令文本，Tab 直接整体写回并消费事件，不再追加分隔符
- [x] 3.4 Enter 按参数完整性分叉：完整则原样提交，不完整则先补全再提交；命令名阶段保持既有语义
- [x] 3.5 确认方向键、鼠标点击、可见上限与高度窗口化对参数候选继续生效
- [x] 3.6 在 `test/app/command-argument-suggestion.test.js` 覆盖两段判定、空白参数、`/cdx` 不误判、Tab 消费与不提交、Enter 两种结果、鼠标补全、高优先级抑制

## 4. 目录候选实现

- [x] 4.1 在 `src/commands/cd-command-handler.ts` 实现路径拆解：把参数文本拆成基目录与名称前缀，基目录交给 `workspace.resolvePath` 解析
- [x] 4.2 只枚举目录、按前缀过滤、字母序排列；前缀为空时首项提供父目录条目
- [x] 4.3 生成候选时把末尾 `/` 放进显示文本、不附加无区分度的说明，并写回保留用户输入形式的完整命令文本
- [x] 4.4 在 `workspace-command-port.ts` 实现按绝对路径的目录缓存：同帧内复用、过期后重读、读取失败不写缓存
- [x] 4.5 实现参数完整性判定：当前参数解析为已存在目录时为完整
- [x] 4.6 在 `test/app/workspace-command-port.test.js` 与 `test/commands/cd-command-handler.test.js` 覆盖相对与绝对与 `~` 解析、只列目录、前缀过滤、父目录条目出现条件、不可读目录、缓存复用与过期、完整性判定
- [x] 4.7 把 `~` 解析收敛到 `workspace.resolvePath` 一个实现：`/cd` 执行与参数建议都调用它，执行层拒绝的写法（`~user/`）不产生候选

## 5. `/cd` 接入

- [x] 5.1 在 `src/commands/cd-command-handler.ts` 声明目录参数候选，能力取自 `CommandHost.workspace`
- [x] 5.2 在 `src/types/command/host.ts` 与 `workspace-command-port.ts` 扩展工作目录能力（`resolvePath`、`listDirectories`、`isDirectory`），装配处直接传 `commandHost.workspace`
- [x] 5.3 确认 `/cd` 无参数时仍显示用法、带参数提交时仍走既有工作目录切换事务

## 6. `/mode` 接入

- [x] 6.1 在 `src/commands/mode-command-handler.ts` 声明静态枚举候选，复用同一份 `MODE_OPTIONS`，不另存枚举值
- [x] 6.2 确认 `/mode` 的匹配、无参数选择面板与非法参数用法提示均不受影响
- [x] 6.3 在 `test/app/command-argument-suggestion.test.js` 覆盖 `/mode` 的全量候选、前缀过滤、完整值 Enter 与不完整值 Enter、非枚举参数

## 7. 文档与验证

- [x] 7.1 更新 `docs/tui-architecture.md`：slash suggestion 的两段判定、候选来源协议、补全语义与缓存约束
- [x] 7.2 更新 `README.md` 的命令说明，标注 `/cd` 与 `/mode` 支持参数提示
- [x] 7.3 在 `/help` 补充 Tab 补全对参数阶段的含义
- [x] 7.4 运行 `npm run typecheck`
- [x] 7.5 运行 `npm test`
- [x] 7.6 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 7.7 手动验证：`/cd ` 列出子目录、`/cd ~/` 列 home、前缀过滤、Tab 补全后继续输入、`/cd /tmp/` 按 Enter 直接切换、`/cd /tm` 按 Enter 补全后切换、`/mode ` 列出四个模式、方向键与鼠标补全、可见上限与窗口化、命令名阶段行为不变
