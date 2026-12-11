## Why

`/copy` 目前只有 footer 面板一种呈现：两栏挤在 `maxLines` 预算里，框线、标题、提示与 `↑/↓ 更多` 行要占掉相当一部分行，长消息只能看到十来行原文；fullscreen 后端已经有整屏页面分派与指针/滚轮区域，但 `copy` 仍是面板，屏幕上还留着会话窗口、composer 与状态行。把 `/copy` 迁到整屏页面，可以让复制这个「挑选并核对原文」的操作拿到全部终端高度。

## What Changes

- 新增 **fullscreen `/copy` 整屏页面**（`src/render-fullscreen/surfaces/copy-page.ts`）：首行即标题、全局汇总行（已选择数量与消息总数）、左「会话消息」/右「原文预览」双栏栏头、列表焦点行 `▌ ●/○`、右栏预览标题与元信息、折行原文、底部规则与按宽度降级的键位行；窄终端只显示活动栏。
- **页面预算与滚动上界同源**：`copy-surface` 拆成 `copy-surface/{preview,renderer}.ts`，`preview.ts` 承载面板与页面共用的「源文本 → 视觉行」折行投影、页面预览列宽、页面主体高度与页面滚动上界；`surface-metrics.ts` 的 copy 分支按呈现方式选择上界，避免滚到底早停或越界。
- **共用 handler 补分页键**：`CopyCommandHandler` 增加 `PageUp`/`PageDown`/`Home`/`End`——内容焦点按一屏/首尾滚动预览，列表焦点按固定步长移动选中项（`Home`/`End` 跳到首/末条）；inline 面板同样获得这些键位，渲染输出不变。
- **inline 提示同步分页**：`surfaceHint` 的 copy 分支在内容溢出时列出 `PgUp/PgDn 翻页`，并按面板可用列宽逐级收起次要动作（最窄一档仍保留退出键）；其余面版输出与 surface golden 基线不变。
- **修正预览偏移残留**：键盘移动选中项时补 `resetContentScroll`，与指针 hover / `surface-viewport-delegation` 的「选中项变化重置内容偏移」一致。
- **接入既有页面分派**：`isPageSurface` / `renderPageSurface` / `pageSurfaceBodyHeight` 纳入 `copy`；`app/ui/fullscreen.ts` 的呈现方式与主体预算自动跟随，surface 协议、`src/app/main.ts` 与 command handler 的装配不变。
- **保持面板基线**：`renderCopySurface` 的逐行输出与点击/滚轮区域逐字节不变（surface golden 与其他面板测试零改动），inline 后端不受页面分派影响。
- **清理原型**：删除 `copy-fullscreen-demo.js`、`scripts/demos/copy.js` 与 `test/demo/copy.test.js`。

## Capabilities

### New Capabilities

- `fullscreen-copy-page`: `/copy` 整屏页面的完整契约——外壳行号与双栏布局、列表窗口与预览折行投影、页面预算与滚动上界同源、勾选标记与焦点语言、页面键位与分页、点击与滚轮区域、notice 让行、极小终端降级，以及面板与共用 handler 不受影响。

### Modified Capabilities

- `fullscreen-page-surfaces`: 页面分派与「首行即标题」的场景列表加入 `/copy`；页面预算要求覆盖「列表与预览主体高度不同」的单页双栏。
- `copy-command`: copy surface 的键位要求增加分页与首尾跳转，并明确「键盘移动当前项同样重置预览偏移」。

## Impact

- 新增：`src/render-fullscreen/surfaces/copy-page.ts`、`src/render/footer/copy-surface/preview.ts`、`test/render-fullscreen/copy-page.test.js`。
- 修改：`src/render/footer/copy-surface.ts` → `src/render/footer/copy-surface/renderer.ts`（连同 `test/render/` 下的 import 路径）、`src/render/footer/surface-metrics.ts`、`src/render-fullscreen/surfaces/index.ts`、`src/commands/copy-command-handler.ts`、`docs/tui-architecture.md`。
- 不改：`CopyCommandSurface` 协议、`src/types/render.ts` 的指针目标（沿用 `command_copy_message`）、`src/app/main.ts` 与 `app/ui/fullscreen.ts` 的装配、inline 面板输出与 surface golden。
- 清理：删除 `copy-fullscreen-demo.js`、`scripts/demos/copy.js`、`test/demo/copy.test.js`。
