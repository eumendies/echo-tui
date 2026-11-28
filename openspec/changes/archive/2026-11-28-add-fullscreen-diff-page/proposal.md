## Why

`/diff` 目前只有 footer 面板一种呈现：文件列表、来源提示、详情和键位提示都挤在有限行预算里，宽终端也无法把「文件列表 + 完整 diff」铺开；同时 unified / split 只能由宽度自动决定，用户无法在宽屏上主动选择更适合阅读的布局。fullscreen 后端已有整屏页面与指针/滚轮基础设施，`diff-fullscreen-demo.js` 也验证了整屏 + 目录分组 + 类型字母 + `v` 切视图的形态。

## What Changes

- 新增 **fullscreen `/diff` 整屏页面**（`src/render-fullscreen/surfaces/diff-page.ts`）：首行即标题、汇总行（来源 + 文件数 + 增删总量）、`文件` / `差异` 双栏栏头、按目录分组的文件列表（`M/A/D/R` 类型字母、增删统计、`▌` 焦点）、详情头部（文件名、中文类型、目录行）与 unified/split 详情、notice 与按宽度降级的键位行。
- **`v` 切换 unified / split，两种后端都生效**：布局偏好进入视图态（`SurfaceViewSnapshot.diffView = auto | unified | split`），由 `SurfaceViewStore` 持有、`CommandViewPort` 暴露切换意图；`/diff` handler 只处理 `v` 按键，不读取宽度。详情宽度足够并排时提示才出现 `v 视图`，宽度不足时强制回退 unified 且保留偏好。
- **共享投影与预算拆分**：`src/render/footer/diff-surface.ts` 拆为 `diff-surface/{projection,renderer}.ts`；`projection.ts` 提供详情行投影、布局解析、面板/页面详情列宽、页面主体高度与滚动上界，面板、页面与视图端口共用同一份推导。
- **inline 面板同步 `v`**：面板提示改为走 `surfaceHint`（文案不变处逐字节一致），新增 `diffViewSwitch` 上下文与按列宽降级的候选链；除提示行外面板输出不变。surface golden 记录 `/diff` 提示行的两处显式差异：120 列新增 `v 视图`、48 列由截断改为降级链。
- **保持不变**：diff source、文件统计、change history fallback、选中标识与指针目标；不做跳 hunk、搜索、PgUp/PgDn 或 hjkl。
- **清理原型**：删除 `diff-fullscreen-demo.js`。

## Capabilities

### New Capabilities

- `fullscreen-diff-page`: `/diff` 整屏页面的完整契约——外壳行号、目录分组文件列表、详情头部与 unified/split 投影、页面预算与滚动上界同源、`v` 视图切换、页面指针与滚轮、notice 让行、极小终端降级，以及 inline 面板不回归。

### Modified Capabilities

- `diff-command`: 区分 inline 面板与 fullscreen 页面（原先「SHALL NOT 使用 alternate screen」只约束 inline）；交互要求补 `v` 为可选视图偏好，基本查看仍只依赖方向键、Enter 与 Esc。
- `fullscreen-page-surfaces`: 页面预算要求覆盖「同一文件在不同视图模式下可见行数不同」，页面外壳场景列表加入 `/diff`。
- `surface-viewport-delegation`: 呈现布局偏好由视图层持有，handler 通过受控端口表达切换意图，surface 与 session data 不存储该偏好。

## Impact

- 新增：`src/render-fullscreen/surfaces/diff-page.ts`、`src/render/footer/diff-surface/projection.ts`、`test/render-fullscreen/diff-page.test.js`。
- 修改：`src/render/footer/diff-surface.ts` → `diff-surface/renderer.ts`（连同 import 路径）、`src/render-fullscreen/surfaces/index.ts`、`src/render/footer/surface-metrics.ts`、`src/render/footer/surface-hints.ts`、`src/render/footer/command-surfaces.ts`、`src/types/command/view.ts`、`src/app/command/surface-view-store.ts`、`src/app/command/view-command-port.ts`、`src/commands/diff-command-handler.ts`、`docs/tui-architecture.md`。
- 测试：新增页面用例；补 `v` 切换、store/port、提示降级用例；更新 `test/render/surface-golden.snapshot.js` 中 `/diff` 120 列指纹（`v 视图` 进入提示）。
- 不改：`DiffCommandSurface` / `DiffFile` 协议、diff source 读取、剪贴板与存储、其他 command surface。
- 清理：删除 `diff-fullscreen-demo.js`。
