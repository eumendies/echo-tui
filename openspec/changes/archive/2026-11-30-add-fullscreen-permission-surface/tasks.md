## 1. Surface 协议与投影

- [x] 1.1 为 `ChoiceCommandSurface` 扩展 `variant` 联合（`question-surface` | `permission-surface`），并新增可选展示字段 `messageMeta`、`messageSyntax`
- [x] 1.2 在 `ToolApprovalPrompt.getSurface()` 声明 `permission-surface` 变体，并按需投影工作目录与 shell 语法；不改变选项、默认焦点、键位与决议路径
- [x] 1.3 确认 inline `renderChoiceSurface` 忽略新增字段，输出与改动前一致

## 2. Renderer 与分派

- [x] 2.1 抽取全宽 surface 的行底色绘制与行内输入光标视窗为共享原语，并把 `question-surface` 改为引用同一实现
- [x] 2.2 新增 `renderPermissionSurface`：主题底色、gutter、标题分层、`命令` 分区头 + 右对齐工作目录、shell `$ ` 与悬挂缩进、正文 4 行上限与省略号
- [x] 2.3 实现选项窗口与焦点行：`▌`、`●/○`、整行 `selectionBackground`、`n/total` 计数、反馈输入同行/换行两种排布、光标列换算、`choice_option` 点击候选
- [x] 2.4 实现高度预算口径与极小终端降级，保证面板行数不超过 footer 预算且 transcript 保留 `MIN_TRANSCRIPT_ROWS`
- [x] 2.5 在 `renderFullscreenFooterSurface` 按变体分派 permission surface：全宽预算、不插「回到底部」首行、不叠加浮层

## 3. 测试

- [x] 3.1 新增 permission surface 尺寸矩阵测试：28/40/70/120 列 × 10/12/16/24 行，断言无边框、行宽不越界、面板行数 + transcript 行数 = 终端行数
- [x] 3.2 覆盖标题分层、命令头与工作目录、shell 与非 shell 正文、长命令省略号、无正文审批
- [x] 3.3 覆盖五项选项与默认焦点、选项窗口 `n/total`、焦点行背景、反馈输入同行/换行与光标行列
- [x] 3.4 覆盖极小终端单行提示与 `choice_option` 点击候选（含 inline input 标记）
- [x] 3.5 回归：inline choice card、`question-surface`、auto update、MCP prompt-input 的可见输出不变；审批选项集合、默认焦点与单击决议不变

## 4. 文档与验证

- [x] 4.1 更新 `docs/tui-architecture.md` 中 fullscreen footer surface 分派与审批 surface 的职责说明
- [x] 4.2 运行 `npm run typecheck`
- [x] 4.3 运行 `npm test`
- [x] 4.4 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 4.5 运行 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 4.6 真实终端手工走查：fullscreen 审批面板（宽屏/窄屏/长命令/多行命令/子 Agent 来源/反馈输入）、inline 回归、Esc 与 Enter 决议

## 5. 全文阅读模式

- [x] 5.1 取消正文固定 4 行上限：正文改用剩余预算，截断标记改为剩余行数，共享提示行加入 `i 查看完整`
- [x] 5.2 在 `permission-surface` 上新增只读阅读模式标记；滚动偏移放入 `SurfaceViewStore` 的 `preview` 域，新增 `surfaceScrollDomain` / `surfaceScrollMetrics` 分支
- [x] 5.3 抽取共享折行投影与外壳行数常量，供 metrics、fullscreen 整屏阅读页与 inline 阅读卡片三处共用
- [x] 5.4 fullscreen 整屏阅读页：标题、上下分隔线、正文窗口、键位/位置行；不发布选项区域，正文发布滚轮区域
- [x] 5.5 inline 阅读卡片：占满 footer 预算、圆角边框与 `── command` 分区、正文窗口与位置提示
- [x] 5.6 `ToolApprovalPrompt`：`i` 开关阅读模式（内联输入聚焦时除外）、阅读模式下 Esc/i 返回不决议、↑↓/PgUp/PgDn/滚轮滚动、决议时清理状态；组合根惰性注入视图端口
- [x] 5.7 测试：阅读模式开关与只读语义、滚动上下界与位置指示、两种呈现的行预算、极小终端、inline 回归

## 6. 审批工作目录

- [x] 6.1 `ToolApprovalRequest.origin` 增加可选执行目录，子运行在构造审批来源时填入实际执行目录
- [x] 6.2 审批面板按"执行目录 → 会话目录 → 省略"的优先级投影工作目录
- [x] 6.3 测试：worktree 执行子目录、共享目录、主 Agent、请求未携带执行目录
