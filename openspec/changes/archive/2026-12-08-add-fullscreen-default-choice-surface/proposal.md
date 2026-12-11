## Why

fullscreen 后端已经为工具审批和用户提问各提供了一套全宽贴底 choice surface，但默认 choice——启动更新提示、MCP prompt 参数收集——仍然回退到 inline 后端的圆角卡片：在整屏后端里突然出现带边框的居中卡片，和其它 surface 的语言不一致，还会占用 footer 首行「回到底部」槽位。同时，两个既有变体的排版代码已经高度重复，再照抄一份就会变成三份并行维护。

## What Changes

- fullscreen footer 分派新增默认 choice 分支：没有 `question-surface` / `permission-surface` 变体的 choice surface 改由新的全宽贴底 surface 渲染，不再委托 inline card 渲染器。
- 新增默认 surface 的排版契约：标题（可带来源）、可选正文分区（分区标签、普通文本或 shell 排版、工作目录 meta）、可选 tab 条、选项列表（焦点条、单选/多选 marker、行内输入、description 在 label 下一行）、底部共享键位提示；预算不足时围绕焦点窗口化，极小终端降级为单行提示。
- 抽取 fullscreen choice surface 公共排版内核（尺寸与内区、标题、提示行、tab 行与点击区域、选项前缀、行内输入占位符、正文投影、焦点窗口化、布局收尾），由默认 surface 与两个既有变体共用。
- 既有 `question-surface` / `permission-surface` 的可见输出与交互语义保持不变；本次改造对它们是纯重构。
- inline 后端保持不变，继续使用既有圆角 choice card。

## Capabilities

### New Capabilities
- `fullscreen-default-choice-surface`: fullscreen 默认 choice 的全宽贴底呈现、字段投影、预算与窗口化、极小终端降级，以及 inline 后端的隔离边界。

### Modified Capabilities
- `interactive-choice-surface`: 默认 choice 的呈现分派不再只有 card 一种；fullscreen 走全宽 surface，inline 保持 card。
- `startup-auto-update`: 更新提示在 fullscreen 下的 surface 形态改为全宽贴底，文案、选项、默认焦点与键位语义不变。

## Impact

- 渲染层：`src/render-fullscreen/footer/surface.ts` 的分派、`src/render-fullscreen/footer/choice-surface/` 新增默认 surface 与公共内核，`question.ts` / `permission.ts` 改为消费内核。
- 交互层：无变化。自动更新、MCP 参数收集的控制器与键位语义不变。
- inline 后端：无变化。
- 测试：新增渲染层纯函数测试；`npm run typecheck`、`npm test`、JS 语法检查。
- 文档：`docs/tui-architecture.md` 的渲染层分派描述需要补充默认 surface。
