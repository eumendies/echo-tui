## Why

fullscreen 下的 `/status` 仍使用居中的通用 choice 卡片，浪费横向空间；长运行信息、账户配额和详情正文在卡片里容易被截断。`status-fullscreen-demo.js` 已验证「贴底全宽 status surface + 保留 transcript」更适合状态查看，适合作为 question-surface 之后的第二个 fullscreen footer surface。

同时，status surface 原来用左右键切页，和 demo 以及新的 Tab 导航语言不一致；本次统一改为 `Tab` / `Shift+Tab`，不再保留左右键切页。

## What Changes

- **fullscreen 新增 status surface 呈现**：`/status` 的概览、压缩摘要和 Todo 页面在 fullscreen 使用全宽贴底 surface，transcript 保持可见；surface 不显示 choice card 边框，提供 `/status` 标题、无括号页签、正文和键位提示。
- **概览布局自适应**：宽终端把运行信息与账户用量并排，窄终端改为上下堆叠；字段和异步账户状态继续来自现有 `StatusCommandSurface`。
- **三页与滚动**：概览、压缩摘要和 Todo 共用 surface 正文窗口；各页保留独立阅读位置，概览在 fullscreen 也支持滚动，正文位置与滚动上界由同一份 surface 投影推导。
- **键盘换页改为 Tab**：`Tab` / `Shift+Tab` 在所有 status surface 中循环切页；`←` / `→` **BREAKING** 不再切页。
- **指针与滚轮**：页签支持点击，surface 正文支持滚轮；落在 transcript 的滚轮仍由 fullscreen 视口处理，落在 surface 的滚轮不改变 page/tab。
- **inline 保持卡片**：inline 的 `/status` 继续使用现有卡片和内容，只同步 `Tab` / `Shift+Tab` 换页语义。

## Capabilities

### New Capabilities

- `fullscreen-status-surface`: fullscreen `/status` 的全宽贴底 surface、概览宽窄布局、三页正文与滚动、Tab 键位、页签点击、surface 滚轮和极小终端降级。

### Modified Capabilities

- `status-command`: `/status` 的页面导航从 `←` / `→` 改为 `Tab` / `Shift+Tab`，不再使用左右键切页；其余只读、刷新和关闭语义保持不变。

## Impact

- 新增：`src/render-fullscreen/footer/status-surface.ts`、对应渲染与交互测试。
- 修改：`src/render-fullscreen/footer/surface.ts`（status 分派）、`src/commands/status-command-handler.ts`（Tab/Shift+Tab、页签点击、surface 滚轮、概览滚动）、`src/render/footer/status-surface.ts` 或共享状态投影的导出边界、`src/render/footer/surface-hints.ts`、`src/types/render.ts`（status 页签指针目标）、fullscreen 的 status 滚动 metrics 接线、`docs/tui-architecture.md`。
- 不改：`StatusCommandSurface` 的账户查询、snapshot 结构、队列/取消/transcript 写入语义；inline status 卡片的视觉布局；其他 command surface。
- 不新增 surface kind，不引入第三方 TUI 库。
