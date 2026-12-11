## Why

多题问卷的 tab strip 沿用 choice card 的缺省 `select` hover 语义：指针一进 tab 就向 `UserQuestionPrompt` 派发 hover，处理器当场把当前题切过去。用户只是想把指针移到下方选项，途中划过 tab 就会换题；每题独立的 Other 输入和已勾选状态都被留在后台，切回来还得重新确认自己写到了哪一题。

同一个后端里，status line 浮层、标签栏、标签浮层与整屏页面的列表行都已经是"hover 只高亮、点击才生效"。问卷 tab 是这条约定之外唯一的例外，而且它恰好是误触代价最高的一类控件——切题会连带换掉正文、选项与草稿。

## What Changes

- 可点候选 MAY 各自声明 hover 语义：候选自带的声明优先于布局默认，布局未声明时仍是 `select`。同一张卡片里的 tab 与选项因此可以不同。
- 多题 tab strip 的每个可见 tab 声明 `highlight`：hover 只铺一档浅底色并请求一次重绘，不切题、不清校验信息、不动焦点选项与 Other 光标；左键点击才切到该题或提交页。
- 选项保持既有 `select`：hover 仍移动焦点条。本次不改鼠标答题的点击次数。
- hover 底色只覆盖 tab 文本片段：不盖卡片边框、不盖整行底色；当前激活 tab 保持强调色，不叠加 hover 底色。
- `UserQuestionPrompt` 的指针入口不变：它本来只在 activate 阶段切题，hover 分支随语义变更自然不再被调用。

## Capabilities

### New Capabilities

无新增 capability。

### Modified Capabilities

- `interactive-choice-surface`：tab 导航条新增鼠标语义——每个可见 tab 发布独立的可点候选并声明 hover 高亮，点击才切换；两种后端共用同一约定。
- `fullscreen-user-question-surface`：tab 视觉细节补 hover 底色，明确底色只覆盖文本片段、激活 tab 不叠加。

## Impact

- `src/types/render.ts`：`FooterClickCandidate` 增加可选的 hover 语义。
- `src/render/footer-layout-utils.ts`：盖章按「候选声明 > 布局声明 > 缺省 `select`」产出区域。
- `src/render/footer/hover.ts`：新增片段级 hover 底色，复用现有 reset 分段重压逻辑。
- `src/render/footer/choice-surface/renderer.ts`：inline 卡片给 tab 候选声明 `highlight`，tab 行按 hover 身份着色。
- `src/render-fullscreen/footer/choice-surface/{chrome,question,default}.ts`：全宽 surface 的 tab 行接入 hover 上下文；`renderFullscreenFooterSurface` 传入 `hoveredRegionId` 与归属身份。
- 测试：区域声明、hover 只高亮、点击才切题、激活 tab 不叠加底色、无 hover 时输出逐字节不变。
- 不改 `UserQuestionPrompt` 的草稿、校验、提交状态机；不改 `/status` 页签、`/model` 与 `/mode` 选项的 `select` 语义；无新增配置项或持久化数据。
