## Why

ROADMAP 第 52 项「添加 alt full screen ui render」需要一个由应用自己拥有整块屏幕的输出形态。现有 inline 模式把已提交内容写进终端 scrollback：应用无法知道屏幕上有哪些行、无法回溯绘制、无法在视口内做块折叠、多标签页或整屏鼠标交互，后续所有视图能力都被这一约束卡住。

上一轮 `refactor-command-surface-model` 已经把 command 层与 render 层解耦：surface 只产语义 entries，布局、键位提示、滚动偏移全部归 render 层。21 个 handler 不再需要为视图形态改动买单，因此现在可以在 render 层内独立引入第二种输出后端。

第一版刻意保守：UI 与 inline 完全一致，只把「写终端 scrollback」换成「写应用自己的行缓冲 + 整帧绘制」。这一步先验证两套后端同源、退出清理与鼠标定位正确，为后续逐个 surface 大改打地基。

## What Changes

- 新增 `ui.renderMode` 配置项，取值 `inline`（默认）与 `fullscreen`；非法值回退 `inline`。切换在下次启动生效。
- 新增 `src/render-fullscreen/` 独立分叉树（顶层，与 `src/render/` 平级）：行缓冲、整帧绘制器、视口、全屏 footer 组装入口与 `AppRenderer` 实现。inline 渲染路径保持原样，不迁不改。
- 终端生命周期增加 alternate screen：`setupTerminal` 在 fullscreen 模式下进入 `?1049h`，`cleanup()` 在既有恢复序列中退出 `?1049l`，覆盖正常退出、`Ctrl+C`/`Ctrl+D`、信号与前台更新流程。
- 已提交投影的目标由终端 scrollback 变为行缓冲；既有 streaming/shell 增量确定逻辑、transcript 投影与主题渲染全部复用，仅替换输出 sink。
- 全屏垂直预算由 fullscreen 自己分配：会话窗口保底行数 + footer 预算，不再沿用 inline 的 `rows - 2`。
- 新增视口回看：鼠标滚轮在会话窗口内上下滚动已提交行，底部为跟随模式，新内容不打断回看。
- 鼠标交互在 fullscreen 模式下常开滚轮报告能力（`1000 + 1006`），存在可点击区域时才升级到移动追踪（`1003`）。

**Non-Goals**

- 不改变任何用户可见的视觉、文案、键位、surface 布局或交互语义（v1 要求与 inline 逐行等价）。
- 不重做 transcript 块、tool 渲染、Markdown、pending preview 与 command surface；只在 `src/render-fullscreen/` 预留替换点。
- 不新增键盘滚动键（PgUp/PgDn）、块折叠、多标签页、滚动条或行缓冲丢行提示。
- 不修改 `src/commands/`、`src/types/command/`、transcript records、provider 协议、持久化格式和 headless `--once`。
- 不支持运行中切换后端；不改变 inline 模式的任何既有行为。

## Capabilities

### New Capabilities

- `fullscreen-render-mode`: 全屏渲染模式的模式选择与生效时机、alternate screen 生命周期与终端恢复、整帧行缓冲绘制、全屏垂直预算、提交投影目标映射、光标/鼠标定位与 owner 切换行为。
- `fullscreen-transcript-viewport`: 行缓冲上限与丢弃策略、会话窗口视口高度与跟随/回看语义、滚轮区域与命中优先级、fullscreen 鼠标 tracking 模式、投影重建后的视口状态。

### Modified Capabilities

- `terminal-tui-prototype`: 「当前终端执行」「destructive resize recovery」「footer 临时区域高度受限」需要把既有条款限定为 inline 模式语义，并声明 fullscreen 模式由新 capability 接管。
- `config-surface-settings`: 「常规设置草稿与持久化」「历史重绘预算配置」需要纳入 `ui.renderMode` 与全屏回看上限，并新增渲染模式设置行。
- `footer-mouse-wheel-scrolling`: 「滚轮沿用当前鼠标能力及终端原生滚动边界」需要允许 fullscreen 模式下未命中 footer 区域的滚轮用于会话视口滚动。
- `terminal-mouse-list-interaction`: 「鼠标能力按交互列表生命周期启停」需要允许 fullscreen 模式在无可点击区域时仍保持滚轮报告。
- `status-line-segments`: 「输出速率 segment」的窄终端降级规则需要改为按展示优先级逐段放弃，并禁止把整行压成单一颜色。

## Impact

- 新增：`src/render-fullscreen/`（行缓冲、整帧绘制、视口、footer 组装、`AppRenderer` 实现）；fullscreen 侧的 projection bookkeeping 按 D11 复制在自有目录内。
- 修改：`src/terminal/tty.ts`（alternate screen 进入/退出）、`src/terminal/ansi.ts`（`?1049h` / `?1049l`）、`src/types/app.ts`（若需暴露屏幕模式）、`src/types/render.ts`（视口滚轮区域与可选的绝对定位字段）、`src/app/main.ts`（后端选择、组合根接线）、`src/app/footer-pointer-controller.ts`（视口滚轮路由与免 CPR 定位）、`src/config/app-settings-config.ts`、`src/commands/config/{state,handler}.ts`、`src/render/footer/config-surface.ts`。
- 测试：新增 `test/render-fullscreen/`（行缓冲、整帧绘制、视口、两后端等价断言）；更新 `test/config/app-settings-config.test.js`、`test/terminal/tty.test.js`、`test/app/render-coordinator.test.js`、`test/app/footer-pointer-controller.test.js`、`test/render/config-surface.test.js`、`test/render/surface-golden.test.js`（若指纹受新增配置行影响）。
- 文档：`AGENTS.md`（允许 fullscreen 模式使用 alternate screen）、`docs/tui-architecture.md`（render 分层与 fullscreen 后端）、`docs/configuration.md`（`ui.renderMode` 与回看上限）。
- 不涉及：provider adapter、agent loop、tool 执行、MCP、hooks、持久化、`--once`。
