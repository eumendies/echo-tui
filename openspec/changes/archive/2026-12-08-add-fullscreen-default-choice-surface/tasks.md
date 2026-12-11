## 1. 抽取 choice surface 公共内核

- [x] 1.1 新建 `src/render-fullscreen/footer/choice-surface/chrome.ts`，提供尺寸与内区计算、最小尺寸判定、极小终端降级布局。
- [x] 1.2 在内核中提供标题行（主标题 + 弱化来源）、提示行、tab 行与 `choice_tab` 点击区域。
- [x] 1.3 在内核中提供选项前缀（焦点条、单选/多选 marker、label 着色）与行内输入占位符解析。
- [x] 1.4 在内核中提供正文投影（普通折行、shell 提示符与悬挂缩进、工作目录 meta 右对齐）与同行/堆叠输入阈值判定。
- [x] 1.5 在内核中提供按焦点的选项单元窗口化与布局收尾（底色绘制、光标列 clamp、无光标时的行回退）。

## 2. 让既有两个变体消费内核（行为不变）

- [x] 2.1 改造 `question.ts` 使用内核，删除与内核重复的本地实现。
- [x] 2.2 改造 `permission.ts` 使用内核，删除与内核重复的本地实现；审批的行内输入双态、计数与阅读页保持本地。
- [x] 2.3 逐项核对 question / permission 的可见输出：gutter、光标行列、窗口化起点、tab 与选项点击区域、极小终端文案均与改造前一致。

## 3. 实现默认全宽 surface

- [x] 3.1 新建 `src/render-fullscreen/footer/choice-surface/default.ts`，按 spec 实现标题、tab、正文分区与选项单元的排版。
- [x] 3.2 实现选项的 label + description 两行呈现，以及行内输入的同行/堆叠与光标列换算。
- [x] 3.3 实现预算分配：固定行优先、正文截断标注剩余行数、选项围绕焦点窗口化、极小终端降级。
- [x] 3.4 复用共享 `surfaceHint` 生成底部键位提示，覆盖 `snooze` 与 `prompt-input` 两种 keymap。

## 4. 接入 fullscreen footer 分派

- [x] 4.1 在 `src/render-fullscreen/footer/surface.ts` 为无变体的 choice 增加默认分支，独占 footer 预算、不插入「回到底部」首行、不叠加浮层。
- [x] 4.2 确认整屏阅读模式仍由 `frame-layout` 的页面分派处理，默认分支不会截走 `messageExpanded` 的审批。
- [x] 4.3 确认 inline 后端仍走 `renderChoiceSurface`，两条路径互不影响。

## 5. 测试

- [x] 5.1 新增默认 surface 的纯函数测试：标题与来源、正文分区、选项 description、tab 点击区域。
- [x] 5.2 覆盖预算与裁剪：长正文截断标注、选项围绕焦点窗口化、矮终端保留焦点与提示。
- [x] 5.3 覆盖行内输入：宽屏同行、窄屏堆叠、长输入尾部省略时的光标列。
- [x] 5.4 覆盖极小终端降级与安全宽度约束。
- [x] 5.5 回归既有 question / permission 渲染测试，确认行为不变。

## 6. 验证与文档

- [x] 6.1 运行 `npm run typecheck`。
- [x] 6.2 运行 `npm test`。
- [x] 6.3 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`。
- [ ] 6.4 手工验证 MCP 参数收集在 fullscreen 下的输入、光标与 Esc 取消。
- [ ] 6.5 手工验证自动更新提示的文案、默认焦点、Esc 语义与关闭后恢复 composer。
- [x] 6.6 更新 `docs/tui-architecture.md` 中 fullscreen footer 的 surface 分派说明。

## 7. Review 修正

- [x] 7.1 正文保底：存在正文时至少保留一行；预算不足时切紧凑布局，把正文标题并入首行。
- [x] 7.2 正文截断标注先预留显示宽度，末行接近满宽时标注仍可见。
- [x] 7.3 完整布局显示选项分区标题（弱化、无分隔线），紧凑布局省略，保留 MCP 剩余数量信息。
- [x] 7.4 选项前缀宽度按主题实际焦点条宽度计算，修复双列宽焦点条下的光标偏移。
- [x] 7.5 选项 description 按实际预算折行，取消固定两行上限。
- [x] 7.6 收窄 spec 中 tab 溢出与 `messageStyle` 的承诺，与实现和既有 question 行为一致。
- [x] 7.7 默认 surface 复用选项单元已有的点击 target，去掉重复构造。
