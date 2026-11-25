## Why

fullscreen 目前没有任何独占的交互能力，回看态（视口偏移大于 0）只能靠继续向下滚轮才能回到尾部，缺少显式入口；而 v1 遗留的「fullscreen footer 与 inline 逐行等价」约束已经完成历史使命，会阻碍后续 fullscreen 逐面分化（下一步的 fullscreen composer、status line 交互与上拉浮层）。

本变更交付第一个 fullscreen 自有控件，并同时退休那条已经过期的一致性约束。

## What Changes

- 回看态在 footer 首行（原有固定 spacer 槽位）显示居中的「回到底部」胶囊按钮；跟随态保持原样空 spacer。
- 按钮的文本区间是唯一可命中范围；hover 只改视觉（`highlight` 语义，不改变任何业务状态），激活后视口回到偏移 0 并重绘。
- 按钮行与区域由 `src/render-fullscreen/` 自有模块产出，fullscreen 拥有 footer 首行的堆叠；共享层只做与视觉无关的抽取与改名（`renderFooterInputSurface`、"画哪种输入区"三分支），inline 输出保持不变。
- 区域模型收敛为「单一列表 + 两个标签」：`PointerRegion` 只分 `click` / `wheel` 两类，坐标空间由每条区域的 `space` 字段表达，不再用两个数组承载；身份由布局层统一补齐，帧构造只做版本包装。
- footer 行数不因按钮变化，`windowRows`、`footerTopRow` 与光标校准语义保持不变，切换态不引起视口跳动。
- `ui.mouseInteractionEnabled` 为 false 时只显示按钮文本，不产出可命中区域。
- **BREAKING（规格层）**：退休「fullscreen footer 与 inline 逐行等价」。footer SHALL 允许与 inline 分面不同，仅保留 transcript 投影原语的复用约束。

## Capabilities

### New Capabilities

（无新增 capability。）

### Modified Capabilities

- `fullscreen-transcript-viewport`: 新增回看态的「回到底部」控件——显示位置与视觉、命中范围、hover 与激活语义、与 `ui.mouseInteractionEnabled` 的关系、以及 footer 高度与窗口高度不受影响。
- `fullscreen-render-mode`: 把「会话投影与 inline 等价」收窄为 transcript 投影原语复用，删除 footer 逐行等价要求与对应 scenario。

## Impact

- 新增：`src/render-fullscreen/scroll-bottom-slot.ts`。
- 修改：`src/render-fullscreen/footer-layout.ts`（拼接槽位行并返回可命中区域）、`src/render-fullscreen/app-renderer.ts`（传入回看态、发布按钮区域、新增回到尾部的重绘入口）、`src/types/render.ts`（`AppRenderer` 增加回到尾部的可选方法）。
- 修改：`src/app/render-coordinator.ts`（帧发布口）、`src/app/main.ts`（注册 `composer` 指针处理器）、`src/app/pointer/pointer-router.ts`（改为复用共享区域身份派生，并让同元素按下不再重复请求重绘）。
- 修改：`src/types/pointer.ts`、`src/types/render.ts`（区域改为 kind × space 判别联合；`FooterLayout` 输出完整 `regions`）、`src/render/pointer-frame.ts`（只做版本包装并导出共享身份派生）、`src/render/footer.ts`（裁剪后统一盖章）。
- 测试：新增槽位用例；`test/render-fullscreen/inline-parity.test.js` 收窄为帧与预算用例并改名；指针路由与 fixtures 的区域字面量按新形状更新。
- 不涉及：transcript 记录、持久化、provider 请求、配置 schema、inline 渲染与 inline 鼠标行为。
