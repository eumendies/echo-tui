## Context

fullscreen question surface 由 `renderQuestionSurface()` 组合 header、tab、问题正文、选项单元、焦点说明和提示行。当前 `renderFocusedDescriptionPreview()` 先调用 `wrapTextToWidth()`，然后只取第一行；只要折出多行，还会尝试截到第一个中文句末标点。随后主流程只在 body 尚有余量时追加一行 preview。

inline 的 choice card 在 `renderChoiceCardOptionUnit()` 中把 description 的全部折行追加到 option 单元之后，因此 inline 没有同样的问题。

现有 spec 明确要求 fullscreen 使用“单行预览”，测试也断言长说明的结尾不出现；本次需要同时改变实现和契约。

## Goals / Non-Goals

**Goals**

- 在 fullscreen 中让焦点 option 的 description 按内区宽度完整折行显示。
- 使用选项排版后的剩余高度预算，避免为了 description 挤掉焦点选项、Other 光标、tab 或提示行。
- 高度不足时给出明确截断提示，而不是静默丢掉第一句之后的内容。

**Non-Goals**

- 不新增 description 滚动、展开/收起、详情页或新的快捷键。
- 不改变 option 顺序、焦点、选择、多选、Other 输入或 tool result。
- 不为 description 发布点击区域，也不改变鼠标滚轮回看 transcript 的语义。
- 不改变 inline choice card 的渲染。

## Decisions

### D1. description 使用选项之后的剩余预算

先按现有逻辑完成 header、tab、问题正文和可见 option 的 `fitBody()`，再计算 `bodyBudget - bodyRows.length`。只有剩余行数大于 0 时才渲染 description。这样 description 不会反向挤压高优先级内容，符合现有 surface 高度契约。

如果选项已经填满 body 预算，description 仍然省略；这是确认过的取舍，避免为了说明隐藏可操作选项。

### D2. 按内区宽度折行，不做首句截断

使用 `wrapTextToWidth(description, innerWidth)` 获取全部折行，删除 `lines[0]` 和首个句末标点截断逻辑。显式换行继续由 `wrapTextToWidth()` 保留。

### D3. 超出预算时保留前几行并加省略号

若折行数大于剩余行数，只取前 `remainingRows` 行，并对最后一行追加 `…`，再用 `clampPlainText()` 保证不超过内区宽度。这样用户能知道还有未显示内容，而不是把半句话当成完整说明。

### D4. description 仍是纯展示内容

description 行追加在 option 单元之后，不改变 `unitRow`、点击候选或光标行列的计算。它使用与当前预览一致的强调色，不新增 focus、hover 或点击语义。

### D5. 测试覆盖“完整显示”和“预算截断”两端

保留现有长选项列表、窄终端和极小终端断言；新增：

- 高度充足时，长 description 的开头和结尾都出现。
- 高度不足时，description 出现省略号，结尾不出现，footer 仍不越界。
- 选项占满预算时，description 被省略但焦点选项与提示行仍在。

## Risks / Trade-offs

- [风险] 很长的 description 会占满 footer 的剩余行，使 transcript 接近最小保底 → surface 总高度仍受 `MIN_TRANSCRIPT_ROWS` 约束，且 description 只在选项之后使用剩余预算。
- [风险] 极矮窗口仍可能完全不显示 description → 这是有意的优先级取舍；焦点选项、Other、tab 和操作提示不可被说明挤掉。
- [风险] 多行说明让 question surface 变高，选项窗口可能变少 → 仍由现有 `fitBody()` 先保证焦点 option，description 不参与选项窗口计算。

## Migration Plan

- 无数据迁移、无配置变更、无依赖变更。
- 先改纯渲染函数与测试，再更新 docs 和 OpenSpec 主 spec。
