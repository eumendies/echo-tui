## Why

fullscreen 整屏页面的列表行目前声明 `hover: 'select'`：鼠标一移动，路由就把 hover 派发给 command handler，handler 立刻改写选中项、重置预览偏移并触发防抖预览加载。划过列表会连串改写会话状态、反复重建预览，用户只是想把指针移到某一行也会被顺手改掉选中项。

同一个后端里，status line 浮层、标签栏与会话切换浮层用的是另一套语义：hover 只记录元素身份并请求重绘，业务状态不动，点击才提交。两套手感并存，用户在页面与浮层之间切换时必须先记住"这里划过会不会选中"。

## What Changes

- fullscreen 整屏页面的列表行（`/resume`、`@` 文件选择器、`/copy`、`/diff`、`/usage`）改为 hover 只高亮：不派发处理器、不改选中项、不加载或刷新预览、不重置滚动偏移、不写 command session。
- 页面 hover 高亮复用 status line 浮层现有的"轻微底色"口径，抽成共享渲染 helper；选中行仍使用焦点条与 `selectionBackground`，选中视觉优先于 hover。
- 页面与面板左栏列表列发布 `list` 滚轮区域：滚轮与方向键走同一条路径逐项移动当前项（列表窗口跟随选中项），因此鼠标不再需要靠点击下方条目来滚动列表；边界上完全无副作用，右栏预览/详情仍只滚动自身内容。
- 页面与面板列表行的左键点击改为两级：首次点击未选中行 = 选中并刷新预览/详情；再次点击当前已选中行 = 执行该 surface 原本的提交动作。判定用 handler 的实时选中项，渲染层只提供实体 ID。
- hover 身份进入共享渲染状态，hover 语义由布局自己声明：命令面板与整屏页面的可选中列表行都声明 `highlight`，其余控件保持 `select`。inline 与 fullscreen 的 `/resume`、`@`、`/copy`、`/diff` 因此共用同一套指针语义；指针路由按最后坐标重新命中，高亮跟随指针而非元素身份。
- **BREAKING**（页面与面板的鼠标交互）：hover 不再移动选中项。原来"划过即预览、点击即提交"变成"点一次看预览、再点一次提交"，左栏滚轮承担逐项移动。

各页面的提交动作：

| 页面 | 首次点击（未选中项） | 再次点击（已选中项） |
| --- | --- | --- |
| `/resume` | 选中会话并请求预览 | 恢复该会话 |
| `@` 文件选择器 | 选中条目并刷新预览 | 目录：进入；可选文件：切换多选；不可选文件：保持打开并提示 |
| `/copy` | 选中消息并刷新预览 | 执行与 `Space` 相同的勾选切换 |
| `/diff` | 选中文件并从详情顶部展示 | 把焦点交给详情栏 |
| `/usage` | 选中日期并刷新模型栏，回到日期视图 | 在日期视图与当日模型视图之间切换 |

## Capabilities

### New Capabilities

无新增 capability：本次只调整既有页面的指针语义、渲染状态输入与共享高亮口径。

### Modified Capabilities

- `fullscreen-page-surfaces`：页面指针与焦点语言新增 hover 只高亮、共享轻微底色与两级点击的通用约定。
- `fullscreen-resume-browser`：新增 `/resume` 页面指针与两级点击要求（选中 → 恢复）。
- `fullscreen-usage-page`：日期行的指针语义改为 hover 只高亮 + 两级点击（选中 → 下钻/收起）。
- `fullscreen-copy-page`：消息行的指针语义改为 hover 只高亮 + 两级点击（选中 → 勾选切换）。
- `fullscreen-diff-page`：文件行的指针语义改为 hover 只高亮 + 两级点击（选中 → 焦点交给详情）。
- `fullscreen-file-picker`：条目行的指针语义改为 hover 只高亮 + 两级点击（选中 → 进入目录/切换多选）。
- `command-surface-pointer-interaction`：`/resume`、`/copy`、`/diff` 三条要求限定为 footer 面板呈现语义，并指向整屏页面的页面要求。
- `terminal-mouse-list-interaction`：文件选择器的 hover 选中要求限定为 footer 面板呈现，整屏页面改由页面要求约束。
- `footer-mouse-wheel-scrolling`：「列表滚轮不改变选择」被「列表列滚轮逐项移动当前项」取代，右栏滚轮与滚轮门控要求按两栏分工重写。

## Impact

- `src/render/footer-layout-utils.ts`：区域盖章增加 hover 语义入参；页面分支传 `highlight`，footer 面板缺省保持 `select`。
- `src/render-fullscreen/frame-layout.ts`、`src/render-fullscreen/pages/index.ts`、`pages/page.ts`：页面渲染输入新增 hover 身份与区域归属身份，页面外壳提供共享 hover 判定。
- `src/render/footer/hover.ts`：列表行的 hover 判定与底色，两种后端的列表渲染器共用。
- `src/render-fullscreen/pages/{resume,copy,diff,usage,file-picker}-page.ts` 与 `src/render/footer/{resume-surface,copy-surface,diff-surface,file-picker-surface}`：列表行增加 hover 高亮、两级点击与列表列滚轮区域。
- `src/render/footer.ts`、`src/render/footer/command-surfaces.ts`、`src/render/footer-layout-utils.ts`：面板把 hover 上下文传给列表渲染器，盖章按布局声明的 hover 语义产出区域。
- `src/types/render.ts`、`src/types/pointer.ts`：`hoveredRegionId` 进入共享渲染状态；footer 滚轮栏位新增 `list`；`FooterLayout` 声明 hover 语义。
- `src/app/render-projection.ts`、`src/app/{inline,fullscreen}/ui.ts`：两种后端的渲染状态都带上指针 hover 身份。
- `src/app/session-runtime.ts`、`src/app/active-input-resolver.ts`：command 滚轮派发放行 `list` 栏位。
- `src/render-fullscreen/overlay/status-line-popover.ts`、`src/render/colors.ts`：把浮层 hover 底色抽成共享 helper，浮层改为调用它。
- `src/commands/{resume,copy,diff}-command-handler.ts`、`src/commands/fullscreen/usage-command-handler.ts`、`src/app/ui-controller/file-picker-controller.ts`：点击改为两级语义；hover 分支保留给 footer 面板。
- `docs/tui-architecture.md`：更新 hover 两种语义的分工描述。
- 测试：页面区域 hover 语义、页面 hover 高亮不改变业务状态、两级点击、footer 面板与 inline 回归。
- 无新增配置项、持久化数据、依赖或后台任务；headless 路径不受影响。
