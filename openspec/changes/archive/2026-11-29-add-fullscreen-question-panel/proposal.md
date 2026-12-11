## Why

fullscreen 后端的 `ask_user_questions` 目前复用通用 choice card：边框、分区标题和固定卡片高度会压缩长问题与选项说明，也让用户难以在回答时回看上面的会话。demo 已验证「全宽底部提问面板 + 保留 transcript + 鼠标回看」更适合提问场景；第一版先迁移视觉与鼠标滚轮回看，不引入 PgUp/PgDn。

## What Changes

- **fullscreen 新增 question-panel 呈现**：`ask_user_questions` 的题目页和提交页在 fullscreen 使用全宽底部面板，顶部为空白 padding，显示 tab、问题正文、选项 label、焦点说明单行预览、Other 内联输入和键位提示。
- **inline 与其他 choice 不变**：tool approval、auto update、MCP prompt-input 和 inline `ask_user_questions` 继续使用现有 choice card。
- **面板高度自适应**：面板高度由内容决定并设置上限，至少给 transcript 保留 `MIN_TRANSCRIPT_ROWS`；面板不占整屏，也不是遮挡型 overlay。
- **鼠标回看 transcript**：question panel 活跃时，滚轮落在 transcript 区域继续按 fullscreen 视口语义滚动；落在面板选项、tab 或提示行不改变选择或草稿。
- **明确不支持 PgUp/PgDn**：第一版不新增 PgUp/PgDn 回看，也不改变现有问题 modal 的键盘事件语义。
- **保留现有问答状态机**：多题 tab、单选/多选、Other 文本、提交 tab、Esc 取消、队列和 tool result 均不改变。

## Capabilities

### New Capabilities

- `fullscreen-user-question-panel`: fullscreen `ask_user_questions` 的全宽底部面板、内容高度预算、transcript 保留与鼠标回看契约。

### Modified Capabilities

- `interactive-choice-surface`: 允许 `ask_user_questions` 在 fullscreen 声明 question-panel 变体；默认 choice card、边框和 inline 行为保持不变。
- `footer-mouse-wheel-scrolling`: question panel 活跃时，transcript 区域仍由 fullscreen 视口处理滚轮；面板自身的选项区不响应滚轮。
- `fullscreen-transcript-viewport`: question panel 活跃时仍发布会话视口滚轮区域，且不因 modal 活跃而移除该区域。
- `active-input-surface-routing`: 未声明滚轮能力的用户问题消费者 SHALL NOT 阻断 transcript 视口滚轮。

## Impact

- 新增：`src/render-fullscreen/footer/question-panel.ts`、`src/render-fullscreen/footer/surface.ts`、`test/render-fullscreen/question-panel.test.js`（具体路径可按实现调整）。
- 修改：`src/types/command/surface.ts`（question-panel 变体）、`src/app/modal/user-question-prompt.ts`（声明变体，不改草稿/提交逻辑）、`src/render-fullscreen/frame-layout.ts`（footer 组装委托）、相关 render/app 测试。确认无需修改 `src/app/active-input-resolver.ts` 与 pointer 路由：视口滚轮由现有区域驱动路由命中，行为由测试钉住。
- 不改：`ask_user_questions` 参数校验、答案结构、队列、取消语义、tool result；inline choice card；tool approval 等其他 choice 使用方。
- 不新增 PgUp/PgDn 回看，不引入第三方 TUI 库。
