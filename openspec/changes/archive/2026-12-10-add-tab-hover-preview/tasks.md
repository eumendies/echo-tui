## 1. 协议与快照来源

- [x] 1.1 `src/types/tabs.ts`：`TabFrameRender` 增加可选的预览快照（目标标签身份、渲染列宽、已排版的尾部行），并为每个字段写中文行注释
- [x] 1.2 `src/app/fullscreen/tabs/tab-preview.ts`：`createTabPreviewSource()` 用 `parseTabHoverTarget()` 解析 hover 身份，只接受 `activate` 且目标不是活动标签
- [x] 1.3 快照按「hover 区域身份 + 活动标签身份 + 列宽 + 主题身份」记忆化现算：命中缓存直接复用，键变才重新投影；不成立时连快照一起丢掉
- [x] 1.4 `src/render-fullscreen/overlay/tab-preview.ts`：`renderTabPreviewText()` 用 `renderBudgetedTranscriptLines()`（宽度 = 卡片内宽、预算 = 预览正文行数）再取尾部若干行；外壳只提供记录与「何时重排」，装配层不出现渲染调用
- [x] 1.5 只在活动标签那次绘制里计算快照：`createTabFrame(id)` 带上本标签身份，后台标签拿到不带预览的投影

## 2. 预览渲染器

- [x] 2.1 新增 `src/render-fullscreen/overlay/tab-preview.ts`：`renderTabPreview()` 接收尾部行、目标锚点列、终端列数、可用窗口行数与主题，返回浮层矩形
- [x] 2.2 几何：宽度「终端列数 − 6」（不超过安全渲染宽度）、左右 2 列留白、正文行数随会话窗口、正文 ≥ 3 行时上下各留一空行、起始行固定在标签栏下方首行
- [x] 2.3 锚点：左边缘对齐目标槽位起始列，超出安全宽度时左移收敛；列宽不一致或取不到锚点时返回空
- [x] 2.4 裁剪：先丢上下留白、再从最旧的行丢，裁剪时首行标省略号；行宽按内宽兜底截断（正文本就按内宽排版），宽字符整字保留
- [x] 2.5 着色：局部底色打底并在快照行每次 `reset` 后补回底色；没有可预览内容时整块不画（不画空卡片、不用占位文案）
- [x] 2.6 语义位：`takesFocus: false`、`dimsTranscript: true`，不产出任何可点或滚轮区域

## 3. 浮层组合与帧层

- [x] 3.1 `src/render-fullscreen/overlay/index.ts`：`FrameOverlaySources` 增加预览来源、`FrameOverlayGeometry` 增加预览锚点列；优先级为标签栏浮层 > 会话浮层 > 标签预览
- [x] 3.2 会话浮层未绘制（列表为空、命令面板接管 footer 等）时继续落到预览，而不是直接返回空
- [x] 3.3 `src/render-fullscreen/frame-layout.ts`：从 `renderTabStrip` 的 `activate` 区域取锚点列；预览存在且 `dimsTranscript` 时投影 `transcriptDim`
- [x] 3.4 整屏页面分支不装配预览；`windowRows` 为 0 或列宽与快照不一致时不画
- [x] 3.5 更新 `overlay/index.ts` 与 `frame-layout.ts` 的模块注释：浮层来源从两类改为三类，压暗不再只属于整行覆盖的浮层
- [x] 3.6 修掉被预览暴露的渲染缺陷：Markdown 行内 `TAB` 改为按 8 列制表位展开成空格，渲染行不再留裸 TAB（否则终端展开后列数大于 `displayWidth()`，浮层按列拼接会整体右移）

## 4. 自动化测试

- [x] 4.1 渲染器测试：锚点对齐与右移收敛、宽度与行数上限、留白与降级顺序、省略号、宽字符截断、底色补回、空态文案、极窄与极矮返回空、内宽推导与窄终端铺满
- [x] 4.2 帧层测试：预览从标签栏下方首行展开、footer 与窗口高度不变、`transcriptDim` 只作用于会话行、标签栏浮层与会话浮层优先、整屏页面不出现预览、列宽不一致不出现预览
- [x] 4.3 外壳测试：悬停非活动标签出现预览，内容来自该标签的驻留记录；悬停活动标签不出现
- [x] 4.4 快照来源测试：同一段悬停只排版一次、指针移开再回来取新快照、列宽/主题/活动标签变化让快照失效
- [x] 4.5 应用级场景测试：悬停把另一个标签的会话画在标签栏下方、移开立即恢复、活动标签保持活动、退出清理正常

## 5. 文档与验证

- [x] 5.1 更新 `docs/tui-architecture.md` 的标签栏、浮层与模块表条目：预览的来源、预算、快照冻结与优先级
- [x] 5.2 把原型 `scripts/tab-hover-preview-demo.js` 与 `test/render-fullscreen/tab-hover-preview-demo.test.js` 移出仓库路径（留在 `tmp/` 作观感基准）
- [x] 5.3 运行 `npm run typecheck`
- [x] 5.4 运行 `npm test`
- [x] 5.5 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.6 手动对照原型校验观感：多标签下锚点与留白、Markdown/表格/代码样式保留、压暗范围、移出恢复
- [x] 5.7 手动校验边界：窄屏与矮屏降级、整屏页面、标签溢出列表与关闭确认打开时不出现、后台标签流式期间预览保持静止
