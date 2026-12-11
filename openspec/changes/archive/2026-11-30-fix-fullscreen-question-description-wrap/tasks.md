## 1. 渲染实现

- [x] 1.1 删除 `renderFocusedDescriptionPreview()` 的单行与首句截断逻辑，改为按 `innerWidth` 折行的 description 行列表。
- [x] 1.2 在 header、tab、问题正文和可见 option 排版后，按剩余 `bodyBudget` 追加 description 行。
- [x] 1.3 说明超过剩余预算时保留前若干行，并在最后可见行追加省略号且保持安全宽度；无剩余行时省略说明。
- [x] 1.4 保持 option 单元、点击区域、Other 光标和提示行计算不变，description 仍为纯展示内容。

## 2. 测试

- [x] 2.1 更新 fullscreen question surface 测试：高度充足时长 description 的开头和结尾都显示。
- [x] 2.2 增加高度不足场景：说明出现省略号、结尾不显示、footer 不越界。
- [x] 2.3 增加选项占满预算场景：说明被省略，焦点 option 与提示行仍可见。

## 3. 文档与验证

- [x] 3.1 更新 `docs/tui-architecture.md` 中 fullscreen question surface 的“单行预览”描述。
- [x] 3.2 运行 `npm run typecheck`、针对性测试、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;` 和 `git diff --check`。
- [x] 3.3 运行 `openspec validate fix-fullscreen-question-description-wrap --strict`，确认 spec 与实现一致。
