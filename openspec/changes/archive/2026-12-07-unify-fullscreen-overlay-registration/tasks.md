## 当前工作区基线

原 fullscreen 登记方案及通知行为已在工作区实现，但用户已将目标扩大为跨模式共同 UI 控制器契约；旧登记方案不计入新方案完成进度。先前依次执行的 `npm run typecheck`、`npm test` 和 JS 语法检查均通过（测试 3587 项通过、35 项跳过）；临时 HOME 下普通与 `--full-access` 的 headless `--once` 均正常退出，非 TTY 的 `npm start` 发送 Ctrl+D 后正常退出。这些结果只作为改造前基线，新方案完成后必须重新验证。

原环境标准输入/输出均非 TTY，`pty.openpty()` 报 `out of pty devices`；尚未完成任何真实终端交互验收。

共享提示、fullscreen 浮层与通知的协议重构及审查修复已完成并验证。随后追加子 Agent 会话窗口范围：第 1–6 节已勾选项只记录此前范围的完成情况，不代表新增范围已经实现；新增工作和最终复验见第 7 节。

## 1. 共同协议与目录

- [x] 1.1 更新 `AGENTS.md` 中旧的 `app/modal/`、`fullscreen/modal/`、`ModalPromptPort` 与通知根目录约定，明确共享 `ui-controller/`、fullscreen `ui-controller/` 和应用级 `tabs/` 的职责与消费范围。
- [x] 1.2 在 `src/app/ui-controller/ui-controller.ts` 定义控制器共同契约：稳定身份、当前视图快照以及按需提供的键盘、语义点击和滚轮能力；保留共享提示的独立 modal 分类，区分视图候选、输入接管、实际绘制，不创建管理器、浮层栈或空实现。
- [x] 1.3 迁移共享工具审批、用户问题、文件选择和自动更新到 `src/app/ui-controller/`；迁移 fullscreen 状态栏、context、会话选择器及通知到 `src/app/fullscreen/ui-controller/`，标签控制器保持 `fullscreen/tabs/`。
- [x] 1.4 统一原有提示和浮层控制器的视图入口及纯语义目标类型，保留 `CommandSurface`、fullscreen 会话浮层和标签浮层各自的数据与呈现形态；不得将 fullscreen renderer 字段或实现引入 inline renderer。

## 2. 直接装配与生命周期

- [x] 2.1 让工具审批、用户问题、文件选择和自动更新控制器直接实现共同契约及其真实键盘/指针能力；保留审批缓存与 sidecar、问题和审批 FIFO 队列、文件引用编辑、更新检查与退出流程。
- [x] 2.2 让 fullscreen 状态栏菜单、context 用量卡、会话选择器、通知和标签栏控制器直接实现共同契约；通知不提供键盘消费者，标签浮层通过共同协议投影，标签条带保留现有帧路径并与标签浮层共用应用级 `tab-bar` owner。
- [x] 2.3 调整共享输入仲裁直接消费提示与 fullscreen 浮层控制器本身，删除 `withModal` 与这些控制器的逐项转发；保持 user question、tool approval、file picker、auto-update、fullscreen 输入浮层及后续消费者的原有优先级与 `false` 的 composer fallback 语义。子 Agent 窗口转发留待 7.3。
- [x] 2.4 删除 `fullscreen/overlay-registration.ts` 及登记/转换对象，让控制器直接接入视图与既有指针路由；保留当前 winner、owner、帧、配置和通知实例校验，不以新的登记包装取代它们。
- [x] 2.5 保持自动更新与标签控制器属于应用外壳、共享提示和 fullscreen 会话控制器属于各自会话；切标签只摘挂活动会话指针处理，关闭标签结算队列并隔离迟到回调。
- [x] 2.6 保持 `CommandRuntime` 与 handlers、inline 瞬时通知回退及 `--once` 独立生命周期不变；不为缺失能力添加占位控制器或空 handler。

## 3. 已实现通知行为基线

以下条目标记的是旧方案中已存在的工作区行为，不代表协议重构后的验证已完成；重构后仍需完成第 4、5 节。

- [x] 3.1 实现受 `ui.mouseInteractionEnabled` 控制的通知整卡左键关闭，保证卡片外拖选可穿过通知、视口滚轮与选区仍可用。
- [x] 3.2 实现实际绘制帧、共享 painter、终端尺寸、活动标签和通知实例的可见性校验，仅在实际呈现时按既有 tick 消耗驻留时间。
- [x] 3.3 实现逻辑会话切换失效旧通知，并区分切换标签、加载失败或被其他标签 claim 与空白会话首次落盘；隔离旧会话迟到剪贴板反馈。

## 4. 自动化测试

- [x] 4.1 测试共享提示、fullscreen 会话浮层、通知及标签控制器直接满足共同契约；能力缺省真实生效，无空键盘/点击/滚轮 handler，也不再构造登记包装。
- [x] 4.2 在 inline 与 fullscreen 覆盖相同共享提示控制器的 surface、键盘、指针与滚轮行为，以及共享 resolver winner、优先级、`false` fallback、旧区域不执行且不穿透。
- [x] 4.3 覆盖审批缓存的同步命中、审批与用户问题 FIFO、当前请求 Esc、审批阅读模式 Esc、父 turn 中断、关闭标签及退出应用时活跃与排队请求恰好结算一次；验证授权 sidecar 和会话隔离。
- [x] 4.4 覆盖 fullscreen 应用级自动更新在多个标签间共享，后台标签忙碌时延后、空闲后提示和切换标签不复制或丢失更新状态。
- [x] 4.5 覆盖标签浮层 Esc 与其它按键透传、遮住会话菜单时的既有行为、审批期间切换标签及应用级标签条带 owner。
- [x] 4.6 复验通知整卡关闭、设置切换、旧区域失效、卡片外拖拽穿过通知、视口滚轮与选区；复验标签浮层、输入提示、后台标签和无空间时冻结，以及后台标签瞬时反馈按既有规则投递到活动标签。
- [x] 4.7 覆盖通知替换、旧帧/尺寸/共享 painter 与不同标签、空白会话首次落盘、真实切换/失败加载/claim、迟到剪贴板回调；验证无差分成功帧和普通 composer 输入时的计时。
- [x] 4.8 复验 inline 通知回退、命令 surface 的原有边界以及 headless `--once` 默认拒绝、显式 `--full-access` 和用户问题取消。

## 5. 文档与验证

- [x] 5.1 更新 `docs/tui-architecture.md` 和相关说明，描述共同控制器协议、目录、两种模式装配、应用/会话生命周期、surface/浮层差异和现有通知语义；移除旧登记方案描述。
- [x] 5.2 依次重新运行 `npm run typecheck`、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;`，记录新方案结果。
- [x] 5.3 在可交互终端按仓库清单验证 inline 和 fullscreen：审批/用户问题/文件选择、通知开关和暂停、多标签切换、标签 Esc/键盘透传、选区拖拽与滚轮、窗口 resize、更新提示、命令面板、子 Agent 窗口 Ctrl+O/切换/审批叠加及终端 cleanup。若环境仍无 TTY/PTY，保留待验状态并记录限制。
- [x] 5.4 在新临时 HOME 下重新验证普通与 `--full-access` headless `--once`：非 TTY 纯文本输出、退出码、无 transcript session；验证默认工具拒绝和用户问题取消。

## 新方案验证记录

- 新临时 HOME 下，两种 `--once` 均以 0 退出，仅输出 fake agent 的纯文本，未创建 transcript journal；同一临时 HOME 下 `test/cli/one-shot.test.js` 22 项通过，覆盖默认拒绝、显式 `--full-access` 执行和用户问题取消。
- 非 TTY 的 `npm start` 输入 Ctrl+D 后以 0 退出；stdin/stdout 均不是 TTY，`pty.openpty()` 仍报 `out of pty devices`。这不等同真实终端验收，5.3 保持待完成。
- 审查修复前的自动验证依次通过：`npm run typecheck`；`npm test` 共 3,631 项，3,596 通过、35 跳过、0 失败；`find bin src test scripts -name '*.js' -exec node --check {} \;` 无语法错误。审查修复后需要重新执行。

## 6. 审查修复

- [x] 6.1 修复 fullscreen 配置广播中后台标签重建导致活动标签 footer 漏刷；共享会话指针点击和滚轮派发前校验实时鼠标设置，保留标签、选区与会话窗口滚轮基础交互。
- [x] 6.2 将文件选择和工具审批的单一旧指针入口并入共同 `handlePointer`，更新测试覆盖语义目标、hover、激活与内联反馈。
- [x] 6.3 让 `InputConsumer` 组合共同输入控制器能力并保留既有视图分类、owner 投影与无视图消费者。
- [x] 6.4 增加并运行多标签组合配置变更、旧审批点击与滚轮门控等回归测试，验证必要的活动标签重绘及其他基础鼠标交互不受影响。

- 审查场景在修复前经真实 fullscreen 外壳与模拟终端复现：活动帧版本未更新，点击旧审批区域得到 `allow_once`。修复后相关聚焦测试（含两种模式、指针能力与多标签）86 项通过。

- 补充真实指针路由与基础鼠标交互回归前，验证依次通过：`npm run typecheck`；`npm test` 共 3,635 项，3,600 通过、35 跳过、0 失败；全部 JS `node --check` 通过。多标签配置广播回归额外连续通过 3 次。
- 新临时 HOME 非 TTY 烟测：`npm start` 输入 Ctrl+D 退出码为 0、stderr 为空；两种 `--once` 均退出 0、输出无 ANSI、未创建 journal。stdin/stdout 仍不是 TTY，PTY 仍不可用；5.3 保持待验。
- 最终验证（含真实指针路由不穿透与 fullscreen 基础交互测试）依次通过：`npm run typecheck`；`npm test` 共 3,636 项，3,601 通过、35 跳过、0 失败；全部 JS `node --check` 通过。

## 7. 子 Agent 窗口纳入共同控制器

- [x] 7.1 将共享 `SubagentViewController` 迁入 `src/app/ui-controller/` 并直接实现 `UiInputController`：提供稳定身份、活跃判定、现有按键处理，以及打开时真实的结构化窗口视图；不伪造空视图、modal 或鼠标能力。
- [x] 7.2 定义模式无关的窗口快照，表达选中 run、列表、运行活动与终态、当前记录及可选 draft；将索引文案、单行折叠、宽度裁剪、主题和带样式文本移到渲染侧，移除控制器对具体 renderer 的依赖。
- [x] 7.3 为输入消费者增加 `session-view` 视图分类，使窗口控制器本身直接进入原优先级位置，删除现有子 Agent 输入转发对象；resolver 不得将窗口快照当成 footer surface 或 fullscreen popover，无视图消费者与 `false` fallback 保持不变。
- [x] 7.4 调整共享会话投影和两种后端以消费同一窗口快照：正文记录沿既有 `records`、draft 沿既有 `pending` 路径使用，不能重复读取或展示；正文 owner 独立于输入赢家，保留审批/用户问题覆盖窗口 footer、关闭后恢复窗口，以及索引、状态栏、模型回退、draft、光标、主题和 resize 语义。
- [x] 7.5 保留窗口打开时一次完整历史读取、主 transcript 增量摄取、当前 run 正文重绘、BTW 批次隔离和关闭释放；快照及重绘不得重读或逐帧复制整份历史，同一帧的窗口状态须一致。
- [x] 7.6 补充共同契约、真实窗口快照、直接输入接线、固定优先级和 `false` fallback 测试；覆盖 Ctrl+O、↑/↓、Esc、退出、审批/用户问题接管与 `/btw` 互斥。
- [x] 7.7 在 inline 和 fullscreen 测试窗口索引、完整 loop 正文、状态栏、draft、终态、尺寸/主题与高优先级面板叠加；覆盖 Worker 工作区及成果归属、resume/fork、控制字符处理、主历史一次读取、各 run 增量追加、缓存释放及跨标签状态隔离。
- [x] 7.8 更新 `AGENTS.md`、`docs/tui-architecture.md`、相关导入及测试引用，说明共享子 Agent 控制器、语义窗口快照、会话投影和各后端渲染的职责。
- [x] 7.9 完成新增实现后依次重新运行 `npm run typecheck`、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;`，复验 headless 边界并记录结果；真实终端交互继续由 5.3 验收。

### 追加范围验证记录

- 依次运行 `npm run typecheck`、`npm test` 与全部 JS `node --check`，均通过；全量测试 3,648 项，3,613 通过、35 跳过、0 失败。
- 新临时 HOME 下，默认与 `--full-access` 两种 `--once` 均退出 0、仅输出无 ANSI 纯文本、stderr 为空且未创建 transcript journal；`test/cli/one-shot.test.js` 的 22 项通过，覆盖默认拒绝、显式授权和用户问题取消。
- 非 TTY `npm start` 输入 Ctrl+D 退出 0、stderr 为空。stdin/stdout 均非 TTY，`pty.openpty()` 仍报 `out of pty devices`，未完成真实终端验收，5.3 保持待验。
- 审查时发现子 Agent 稳定正文与草稿的既有控制字符净化缺口；已在 rail 渲染边界修复，并增加两种后端与原始记录不变的回归测试。
- 审查还确认两个原有、未在本次改变的行为：fullscreen 窗口回看期间当前 run 追加会触发正文重建并回到尾部；子 Agent 活动工具的瞬时预览不透传参数。这两项需要时另行评估，不将其标为本次重构回归。

## 8. 后续审查修复

- [x] 8.1 在 fullscreen 通知出口统一转发后台新产生的瞬时反馈到活动标签，标明来源并保留单槽、来源旧通知、会话隔离和既有后台终态去重；覆盖主会话与 BTW 重试、通用通知、真实后台任务、迟到回调及不落盘。
- [x] 8.2 将浮层点击与滚轮的异步结果交给既有指针路由处理；通过真实帧、注册表和路由覆盖两类异步拒绝。
- [x] 8.3 收敛会话浮层渲染期重复的鼠标门控，保留标签基础交互和旧帧的派发校验；改用控制器身份的稳定性、唯一性及实际路由断言，并验证更新空闲门控。
- [x] 8.4 再次依次运行类型检查、完整测试和 JS 语法检查，记录结果；若当前环境无可交互 TTY/PTY，5.3 继续保留待验。

### 后续审查修复验证记录

- 按顺序运行 `npm run typecheck`、`npm test` 与全部 JS `node --check`，均通过；完整测试 3,651 项，3,616 通过、35 跳过、0 失败。多标签真实装配回归另连续通过 3 次。
- 新临时 HOME 下非 TTY `npm start` 输入 Ctrl+D 正常退出；默认与 `--full-access` 的 `--once` 均退出 0、仅输出无 ANSI 文本、stderr 为空且未创建 journal。
- stdin/stdout 仍非 TTY，`pty.openpty()` 仍报 `out of pty devices`；未完成真实交互验收，5.3 保持待验。已有 `src/app/fullscreen/ui.ts:217` 行尾空格未在本轮改动。

### 真实终端验收

- 用户确认已手动完成真实终端验收，5.3 据此完成；此前本助手环境无法分配 TTY/PTY 的记录保留为历史说明，非 TTY 烟测不替代该验收。
- 归档提交前清除了上述行尾空格，不涉及运行逻辑。
- 同步主规格时核对当前实现，补充校准共享目录、输入顺序、自动更新与 context/会话切换浮层的既有描述；对应需求一并保留在归档增量中，未改变运行行为。
- 归档后严格校验全部 131 份主规格及归档变更，均通过；再次按顺序运行类型检查、完整测试和 JS 语法检查，3,651 项测试中 3,616 通过、35 跳过、0 失败。
