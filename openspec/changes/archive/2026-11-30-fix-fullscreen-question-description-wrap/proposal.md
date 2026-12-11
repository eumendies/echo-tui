## Why

fullscreen `ask_user_questions` 的焦点 option description 当前被渲染成单行预览：先按宽度折行，再只取第一行；若折出多行，还会截到第一个句号、问号或感叹号。长 description 因此经常只显示开头一句，而 inline choice card 已经会按宽度完整折行。

## What Changes

- fullscreen question surface 的焦点 description 改为按内区宽度折行的多行预览。
- description 使用 header、tab、问题正文和选项完成排版后的剩余高度预算；空间不足时保留前若干行，并在最后可见行加省略号。
- 不新增滚动、详情页、快捷键或点击区域；没有剩余预算时继续省略 description，保持焦点选项、Other 光标、tab 和提示行优先。
- 更新 fullscreen question surface 与 interactive choice surface 的 spec、渲染测试和架构文档。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `fullscreen-user-question-surface`: 焦点说明从单行/首句预览改为多行折行预览，并明确剩余预算不足时的截断与省略行为。
- `interactive-choice-surface`: fullscreen question-surface 变体的 description 从单行预览改为按宽度折行的多行预览。

## Impact

- 修改：`src/render-fullscreen/footer/question-surface.ts`、`test/render-fullscreen/question-surface.test.js`、`docs/tui-architecture.md`。
- 不修改：`UserQuestionPrompt` 状态机、选项顺序、焦点/选择/多选语义、Other 输入、鼠标点击区域、tool result、provider 输入和会话持久化。
