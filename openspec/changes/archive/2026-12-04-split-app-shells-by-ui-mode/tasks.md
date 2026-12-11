## 1. 顶层分叉与外壳骨架

- [x] 1.1 新增两个外壳文件（第 6 组按模式重排后位于 `src/app/inline/app.ts` 与 `src/app/fullscreen/app.ts`），把现有 `create-app.ts` 中两套装配分别迁入，终端初始化各自负责
- [x] 1.2 收窄 `src/app/main.ts`：只保留有效渲染模式判定与到两个外壳之一的分派，删除其余装配
- [x] 1.3 删除共享的 `UiMode` 能力接口，两个外壳各自声明自己的能力类型；有效模式判定收成一个独立函数（第 6.3 项进一步并入 `main.ts`）
- [x] 1.4 会话运行时去模式参数化：去掉 `uiMode` 入参与 UI 装配导入，改为接受外壳注入的绘制、预算、命令覆盖与收尾端口
- [x] 1.5 确认 `create-app.ts` 拆分后没有任何残留装配逻辑，删除该文件
- [x] 1.6 处理 `test/app/main.test.js` 与 5 个依赖 `renderMode` 的 fixture，保证拆分前后终端字节输出一致

## 2. 拆分渲染协调器

- [x] 2.1 把 `src/app/render-coordinator.ts` 拆成 inline 与 fullscreen 两份，各自的输入类型独立：共用的会话投影下沉到 `src/app/render-projection.ts`（owner 判定、surface 派生、驻留快照同步），两份协调器只各自决定怎么发帧
- [x] 2.2 inline 协调器不再参与整帧与视口语义：没有 `tabFrame`、`viewport`、hover 回填与 `scrollTranscript`，只保留「就地追加 + 发布 footer 自身命中区域」。**修正**：原计划让 `PointerFrame` 对 inline 彻底消失，但 footer 的鼠标区域正是 inline 的真实契约（`ui.mouseInteractionEnabled` 打开后 command/choice 候选可点），删除它属于用户可见行为变更，与「行为变化：无」冲突；实际达成的是「inline 不产出屏幕绝对坐标与整帧几何」
- [x] 2.3 fullscreen 协调器保留整帧发布、视口滚动与 resize 恢复，并把 `tabFrame` 与 `viewport` 变成必选输入（不再是可选能力）
- [x] 2.4 绘制路径的装配权移进各自 UI 装配：`ui/inline.ts` 与 `ui/fullscreen.ts` 建立自己的协调器，会话运行时只推动时机。顺带删掉 `SessionViewPorts` 中 `render`/`renderRecords`/`renderResizeRecovery`/`scrollTranscript`/`scrollTranscriptToBottom` 五个转发端口

## 3. 渲染状态分层

- [x] 3.1 把 `RenderState` 中 fullscreen 专属字段（标签栏、标签浮层、hover 身份、鼠标交互开关）移出共享类型，落到新的 `FullscreenRenderState`。**修正**：`rows` 保留在共享类型——inline 用它推导 footer 上限（`rows - 2`），fullscreen 用它推导整帧（`rows - 3`），两者都读，不属于后端专属
- [x] 3.2 `AppContext.createRenderState` 只产出与后端无关的基础投影，不再注入 `mouseInteractionEnabled`
- [x] 3.3 `src/render-fullscreen/` 内部统一改用 `FullscreenRenderState` 与三个 fullscreen 选项类型
- [x] 3.4 确认 `src/render/`（inline 渲染层）不再看到任何 fullscreen 字段（`src/render/` 内 `RenderState` 的引用已全部与后端无关）

## 4. 拆分 renderer 契约

- [x] 4.1 `src/render/app-renderer.ts` 声明 `InlineAppRenderer`：每次调用都写出一个 footer 帧，没有「本帧不可见」的 null。**修正**：原计划「不再返回命中帧」与 2.2 同一处前提不成立，已改为「不返回空帧、不产出屏幕绝对区域」
- [x] 4.2 inline 实现与调用方切到新契约；`finishFrame` 不再需要空帧判定
- [x] 4.3 `src/render-fullscreen/app-renderer.ts` 不再用 `AppRenderer & {...}`，`FullscreenAppRenderer` 独立声明，且共享 `AppRenderer` 类型删除
- [x] 4.4 共享投影只需要 `ProjectionRenderer`（`syncMainTranscript`）；`SessionView` 与 `InputPorts` 中只在一种后端有意义的端口改为可选，inline 侧的空实现全部删除（`registerPointerHandlers`/`tickNotices`/`clearSelection`/`stopInteractions`/`clearTranscriptSelection`）

## 5. 测试与文档

- [x] 5.1 `test/app/ui-mode-composition.test.js` 拆成 `test/app/ui-inline.test.js` 与 `test/app/ui-fullscreen.test.js`，断言总数不减少；协调器替换只在构造期间生效（`test/index.ts` 会把所有测试文件 `require` 进同一进程，模块级替换会污染其他文件）
- [x] 5.2 `test/app/session-runtime.test.js` 通过注入端口装配，并新增「最小会话视图」用例覆盖端口缺省时的语义
- [x] 5.3 新增外壳分叉回归：非 TTY 分派到 inline（既有 3 组 TTY 组合）、`main-render-mode` fixture 增加「运行中改 `ui.renderMode` 不重建外壳」（`shellCountAfterModeSwitch: 1`）
- [x] 5.4 新增 `test/app/inline-output-golden.test.js` + `fixtures/inline-output-golden.json`：在拆分前采样 logo 之后的 8 段字节（首帧、`/help` 候选、帮助面板、Esc 收尾、clearFooter），拆分后逐字节一致
- [x] 5.5 更新 `docs/tui-architecture.md`（架构图、模块表、三张契约的共享/分叉对照表、装配可重复与领域不可重复的判据）与 `README.md`（代码分层摘要）
- [x] 5.6 运行 `npm run typecheck`、`npm test`、`node --check` 与 `openspec validate --all --strict`

## 6. 按模式重排目录

- [x] 6.1 新增 `src/app/inline/` 与 `src/app/fullscreen/`：各含 `app.ts`（进程外壳）、`ui.ts`（视图装配）、`render-coordinator.ts`（发帧策略），原 `app-{inline,fullscreen}.ts`、`render-coordinator-{inline,fullscreen}.ts`、`ui/{inline,fullscreen}.ts` 全部迁入
- [x] 6.2 把 fullscreen 独占的控制器收进 `src/app/fullscreen/`：`tabs/`（标签注册表与标签栏交互）、四个浮层控制器（通知、context 卡、会话切换、状态行；其中三个接入输入优先级链，后续在 6.7 再分层进 `modal/`）、`selection-autoscroll.ts`
- [x] 6.3 有效模式判定并入 `src/app/main.ts`（唯一消费方、无独立测试，单开文件只是跳转），删除 `ui/` 与 `tabs/` 两个空目录
- [x] 6.4 判定规则落文档：模块只被一个模式引用才进该模式目录；`clipboard.ts`（`/copy` 两种模式都用）与 `types/{tabs,fullscreen-popover}.ts`（`render-fullscreen/` 也消费）留在原位
- [x] 6.5 测试目录镜像源码：`test/app/inline/`、`test/app/fullscreen/`；共享的 `render-coordinator-harness.js` 与 `fixtures/` 留在 `test/app/`
- [x] 6.6 重算全部相对导入（369 处移动 + 47 处规范化）；纯移动重构，`npm test` 与 inline 逐字节基线证明零行为变化
- [x] 6.7 浮层控制器按输入身份再分层：`status-line-popover-controller.ts`、`context-popover-controller.ts`、`session-picker-controller.ts` 进 `src/app/fullscreen/modal/`（三者都注册为输入消费者）；`notice-popover-controller.ts` 不进 `modal/`，因为它是 tick 驱动的瞬态通知、`isActive`/`handleEvent` 均为零，留在 fullscreen 根目录。同步修正 `app-module-organization` 的「阻塞式提示面板归类」scenario——它在 HEAD 时是真的（三个浮层当时住在 `src/app/modal/`），按模式拆目录后失效

## 7. 领域语言收敛

- [x] 7.1 外壳交出的东西按用途分组，取消 17 成员的 `SessionView`：绘制入口 `RenderCoordinator`（8 个方法，两后端协调器共同实现，声明在 `src/types/app.ts`）、呈现与命令 `UiSurfaces`、瞬时通知 `UiNotices`、输入与指针 `UiInteraction`；装配结果命名 `UiComponents`，取消 `writeFinalNewline` 的运行时往返。`session-runtime` 的 44 处 `view.xxx` 按组改写
- [x] 7.2 render 层去掉 app 层概念：`session-view.ts` 的类降级为 `app-renderer.ts` 的私有字段 + 公开方法直接实现（与 inline 渲染器同形）；`SessionRenderInput` 消失；`isActiveView` → `shouldPaint`；删除从未使用的 `renderer.view` 字段
- [x] 7.3 `RenderOwner` 移到 `src/types/render.ts`：它描述可见投影的归属，属于渲染契约，两个协调器与运行时都从 types 层读取
- [x] 7.4 判据落文档：一组既有状态的组合不配拥有名字；render 层只说「帧」，会话与标签概念留在 app 层
- [x] 7.5 撤回 7.2 的 `frame-content.ts` 拆分：那 10 个导出函数只有渲染器一个消费者、没有自己的测试面（`frame-content.test.js` 全文未出现 `frame-content`），4 个公开方法退化成一行的 `this.paint(applyX(...))` 转发。内容并回 `app-renderer.ts`（411 行），两个测试并入 `app-renderer.test.js`，模块文件删除；模块边界判据改为「有没有能脱离协作对象单独验证的算法」
