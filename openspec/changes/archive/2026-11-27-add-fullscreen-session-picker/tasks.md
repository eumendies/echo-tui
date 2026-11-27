## 1. 快照与渲染器泛化

- [x] 1.1 `src/types/fullscreen-popover.ts`：把模型/effort 专用快照泛化为列表快照（`title`、`items[{label, meta?, badge?}]`、`selectedIndex`），会话切换复用同一变体
- [x] 1.2 `src/render-fullscreen/overlay/status-line-popover.ts`：标题、右栏信息（provider / 更新时间）与「当前」徽标改由快照驱动；溢出提示统一为 `start+1–end / total` 区间行
- [x] 1.3 `src/render-fullscreen/frame-layout.ts`：`selectFramePopover` / `renderFramePopover` 分派新变体，命令面板活跃时仍不投影菜单
- [x] 1.4 测试：三种列表（模型 / 推理强度 / 会话）共用渲染器的区间行、徽标与右栏信息；模型与 effort 的既有断言按区间行更新

## 2. 状态行入口

- [x] 2.1 `src/types/pointer.ts`：`ComposerControlId` 增加会话入口
- [x] 2.2 `src/render-fullscreen/footer/status-line.ts`：会话标题段纳入 `STATUS_LINE_TARGETS`，按段可见文本区间产出可点区域；不追加 `▾`
- [x] 2.3 `src/app/main.ts`：composer 指针处理器按 `control` 分派——会话入口在 `turnContext.responding` 时只发本地提示，否则打开会话浮层；陈旧区域护栏与状态行浮层一致
- [x] 2.4 测试：标题段区域的门控（关闭设置 / 关闭该段 / 模型调节态 / 命令面板接管）与 hover 高亮

## 3. 会话切换控制器

- [x] 3.1 新增 `src/app/modal/session-picker-controller.ts`：打开时同步读取当前 cwd 的会话摘要，焦点落在当前会话（不在列表时落首项），导出列表快照
- [x] 3.2 键盘语义：`↑↓` 边界停止、`Home/End` 首尾、`Enter` 提交、`Esc` 关闭、非导航键先关闭再透传（不做按屏翻页）
- [x] 3.3 鼠标语义：点击项提交、点击遮罩关闭、滚轮移动焦点不提交
- [x] 3.4 空列表不打开并以提示说明；`getCurrentSessionId()` 为空时不标「当前」
- [x] 3.5 测试：`test/app/session-picker-controller.test.js` 覆盖焦点初始化、首尾跳转、提交意图、空列表、时区无关的时间列与关闭语义

## 4. 装配与切换事务

- [x] 4.1 `src/app/active-input-resolver.ts`：注册会话浮层消费者（`popover` + `handleEvent`），保持既有优先级位置
- [x] 4.2 `src/app/main.ts`：装配控制器，`onSwitch` 复用 `commandHost.transcript` 端口（`loadSession` + `stopSessionTasks`）完成切换；加载失败保持原会话并提示
- [x] 4.3 确认切换后清空排队消息与历史会话引用（`loadTranscriptSession` 既有语义），且不自动开始新的助手回合
- [x] 4.4 测试：新增 `main.test.js` + `fixtures/main-session-picker-scenario.js`——运行中点击不打开且出提示、空闲点击打开、Enter 经端口提交后浮层关闭、加载失败保持原会话；浮层渲染与控制器语义另由 overlay / controller 用例覆盖

## 5. 文档与收尾

- [x] 5.1 `docs/tui-architecture.md`：补状态行浮层族（模型 / 推理强度 / 会话切换）与切换事务，注明入口依赖 `ui.mouseInteractionEnabled`
- [x] 5.2 `npm run typecheck`
- [x] 5.3 `npm test`
- [x] 5.4 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.5 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 5.6 真实终端手工走查：开启 `ui.mouseInteractionEnabled` 后点标题打开/关闭、方向键与首尾跳转、Enter 切换、点遮罩、滚轮、运行中点击提示、窄终端与多会话溢出；inline 状态行回归
