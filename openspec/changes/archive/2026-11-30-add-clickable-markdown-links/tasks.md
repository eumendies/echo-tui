## 1. 终端控制序列基础

- [x] 1.1 在 `src/terminal/ansi.ts` 增加 OSC 8 hyperlink open/close helper，并集中提供可复用的 ANSI/OSC token 切分能力
- [x] 1.2 扩展 `src/render/layout.ts` 的 `stripAnsi()`，让 CSI 与 OSC 8 都不参与 `displayWidth()`、裁剪和复制文本
- [x] 1.3 增加 terminal/layout 单元测试：OSC 8 被剥离、display width 不变、open/close token 可识别

## 2. Markdown hyperlink 投影

- [x] 2.1 扩展 `StyledSpan` 携带可选的已校验 URL，并让 `mergeAdjacentSpans()` 同时比较 style 与 link
- [x] 2.2 抽取 URL 安全校验：仅允许 `http:`、`https:`、`mailto:`，拒绝控制字符、空白、相对路径与非法值
- [x] 2.3 修改 `findInlineLink()` 保留 `label (url)` 可见文本并携带目标 URL；非法目标仍按普通 link 样式显示
- [x] 2.4 在 `renderPhysicalLine()` 和 table cell 最终组装处应用 OSC 8，确保每个物理行与每个 cell 独立闭合
- [x] 2.5 更新 Markdown 测试：段落、列表、引用、table cell 可点击；跨行闭合；table 对齐和可见宽度不变；非白名单 scheme 不生成 OSC 8

## 3. Heading 与裸 URL

- [x] 3.1 让 heading 复用 `parseInlineSpans()`，组合 heading 强调样式与 link 样式，保持 marker 去除、宽度和换行不变
- [x] 3.2 实现保守的裸 `http://` / `https://` URL 识别，排除代码内容、已有 Markdown link 目标和句末标点
- [x] 3.3 增加 heading inline span、heading link、裸 URL、句末标点、括号和代码块不自动链接的测试

## 4. Fullscreen 集成

- [x] 4.1 让 `src/render-fullscreen/overlay/line-slice.ts` 将 OSC 8 视为零宽 token，并在截断 open hyperlink 时补 close
- [x] 4.2 让 `src/render-fullscreen/transcript/selection.ts` 的选区高亮透传 OSC token，复制文本只保留可见字符
- [x] 4.3 审计并替换其余只处理 SGR 的裁剪/strip 点，避免 OSC 字节进入宽度、padding 或可见文本
- [x] 4.4 增加 fullscreen 回归测试：选区复制无 OSC、浮层截断不泄漏链接、包含链接的 transcript 行宽度与普通行一致

## 5. 文档与验证

- [x] 5.1 更新 `docs/tui-architecture.md` 的 Markdown 渲染与 fullscreen 行缓冲说明，记录 OSC 8 零宽、scheme 白名单和终端降级语义
- [x] 5.2 运行 `npm run typecheck`、`npm test` 与 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.3 运行 `openspec validate add-clickable-markdown-links --strict`，确认实现与 spec 一致
- [ ] 5.4 手动验证：支持 OSC 8 的终端中 Cmd/Ctrl+click 打开链接；不支持时仍显示完整文本；fullscreen 拖选复制和浮层覆盖不残留 OSC 8

## 6. Review 修复

- [x] 6.1 Markdown link 目标支持平衡圆括号，未闭合目标不生成截断链接
- [x] 6.2 裸 URL 在中文句末标点与全角右括号处结束，不吞后续正文
- [x] 6.3 inline 解析一次收集链接/裸 URL 候选，括号裁剪改为单次计数
- [x] 6.4 明确 transcript 先净化、后校验链接目标的规格并补回归测试
- [x] 6.5 超过 2048 字符的目标退化为普通文本，补长 URL 测试
- [x] 6.6 记录并测试极窄 table fallback 不生成 hyperlink 的例外
- [x] 6.7 移除 hooks 冗余 `stripAnsi` 调用，并补齐 BEL 结尾的 OSC close 识别
