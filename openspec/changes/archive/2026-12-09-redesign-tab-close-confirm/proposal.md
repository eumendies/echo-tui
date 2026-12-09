## Why

fullscreen 的标签关闭确认现在是一条**通栏确认条**：贴在会话窗口底部、占满安全渲染宽度，内容是加粗标题、一行原因和两个只有前景色的文字按钮。它是整帧里唯一一条横贯全屏的色带，读者看到的是「一条横幅」，而不是「关掉这一个标签」这个动作；它离触发它的 `×` 隔着整个会话窗口，也没有任何位置上的归属感。危险动作与取消动作挤在同一行，仅靠颜色区分，也没有可点的矩形边界。

同时它只能在鼠标下操作：标签的新建与切换都已有键盘入口，唯独关闭标签必须先移开手去点 `×`，再点按钮。原设计把「关闭确认只由鼠标操作」写成 v1 的明确取舍，但那张卡片恰恰是需要看仔细、按键应当有默认安全值的场景。

## What Changes

- 关闭确认改为**贴住触发入口的卡片**（视觉基准为原型 demo `tmp/tab-close-confirm-demo.js`）：从标签栏下方首行展开，右边缘对齐目标标签关闭按钮的右沿，宽度收敛在安全渲染宽度内最多 36 列；只覆盖自有列区间，不压暗会话，不覆盖标签栏、footer 与 composer。
- 内容行重排：去掉原来的「关闭「标题」？」标题行（卡片贴着 `×` 展开，目标由位置表达）；风险原因改为**逐条一行**，最多 3 条，第 4 条起以省略标记收尾；按钮行固定为 `取消` / `关闭` 两个等宽按钮，居中排列、各自带整块底色，`关闭` 使用危险色。
- 焦点与悬停分离：新增键盘焦点（默认落在 `取消`），`Tab` / `Shift+Tab` / `←` / `→` 切换，`Enter` 执行焦点动作，`Esc` 取消；指针悬停只做视觉强调，弱于焦点，且不改变 `Enter` 的含义。
- **BREAKING（交互行为）**：关闭确认打开期间，外壳消费除进程退出键以外的全部按键，行为从「除 `Esc` 外全部透传给会话输入链」改为模态。原因是一旦 `Enter` 有了确认语义，透传会让同一个按键同时可能是「提交 composer」。标签溢出列表**不受影响**，继续按原规则透传。
- 卡片尺寸不足时按固定顺序降级（先丢留白、再丢原因行），按钮行始终保留；连按钮行都放不下时不绘制卡片正文，只保留遮罩与 `Esc` 取消。
- 关闭风险协议从「外壳拼接好的一段原因字符串」改为「风险条目数组」，渲染层才能逐条排版。

## Capabilities

### New Capabilities

无新增能力。

### Modified Capabilities

- `session-tabs`：标签关闭确认的投影形态、锚点、内容行、按钮文案与键盘操作全部变更；「标签关闭确认只由鼠标操作」的约束被取消；标签浮层的键盘边界按「列表透传、确认模态」区分；移除「通栏确认条」的措辞。

## Impact

- `src/render-fullscreen/tab-bar/tab-overlay.ts` 的 close-confirm 分支重写；`src/render-fullscreen/frame-layout.ts` 需要把目标标签 `×` 的右沿作为浮层锚点（现在只传 `⋯` 入口列）。
- `src/types/tabs.ts`、`src/app/fullscreen/tabs/tab-bar-controller.ts`、`src/app/fullscreen/app.ts`、`src/app/session-runtime.ts` 的关闭风险表达与键盘状态；`src/app/fullscreen/ui.ts` 的输入门控需要按新的模态规则调整。
- 测试：`test/render-fullscreen/tab-overlay.test.js`、`test/render-fullscreen/frame-layout.test.js`、`test/render-fullscreen/app-renderer.test.js`、`test/app/fullscreen/tab-bar-controller.test.js`、`test/app/fullscreen/ui.test.js` 中所有「通栏、贴顶/贴底、第 1 列起」的断言。
- 文档：`docs/tui-architecture.md`、`docs/configuration.md` 的关闭确认描述与键盘清单。
- inline 后端与 `--once` headless 路径不受影响；不新增配置项、持久化数据或依赖。
