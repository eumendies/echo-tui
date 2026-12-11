## Context

上一轮重构已经把 `src/app/` 拆成了「进程外壳 `create-app.ts` + 每标签会话运行时 `session-runtime.ts` + 模式装配 `ui/`」。当时的目标是让单标签行为保持不变，因此保留了共享的 `UiMode` 能力接口，让两种模式走同一条装配路径。

多标签落地之后，这个共享接口开始反噬：

- `ui/inline.ts` 只有 44 行，其中 10 行是为满足接口写的 `() => {}`；
- 全仓按模式分支的地方只剩 3 处，真正的耦合不在分支，而在三张共享契约：`UiMode`（65 行）、`RenderState`（324 行）、`AppRenderer`；
- 改 fullscreen 的渲染状态或绘制入口，就必须在共享类型上开可选字段，或让 inline 补一个空实现；
- `render-coordinator.ts`（213 行）一半是 inline 语义（追加、footer 原位重绘），一半是 fullscreen 语义（整帧、命中帧发布、视口、resize 恢复），靠 `viewport?` 这类可选参数共处一室。

关键前提：有效渲染模式在启动时判定一次，运行期不热切换（`ui.renderMode` 改动只提示需要重启）。这让「启动时分叉成两条互不相干的路径」成为安全选择——如果是热切换，两个后端就必须同时存在并互相迁移状态，那才真的必须共享。

## Goals / Non-Goals

**Goals:**

- 让 fullscreen 的后续演进不再受 inline 约束：加字段、加能力、改绘制入口都只动自己那一侧。
- inline 还是那个 inline：可见输出、键位、退出行为、终端字节流逐字节不变。
- 会话领域逻辑保持唯一一份，不因为拆外壳而出现两份 bug 修复点。
- 每一步都能独立验证，避免一次性大迁移。

**Non-Goals:**

- 不改变任何用户可见行为，包括渲染结果、surface 优先级、键位与鼠标语义。
- 不做渲染模式热切换，也不在运行期重建外壳。
- 不重写 `src/render/` 与 `src/render-fullscreen/` 内部的渲染算法；两者各自的模块边界保持不变。
- 不把 `--once` headless 路径纳入本次拆分（它不经过 app 外壳，也不经过会话运行时）。

## Decisions

### Decision: 分叉点放在 `main.ts`，而不是更深处

`main.ts` 读一次有效渲染模式，然后调用两个外壳之一。分叉必须早于终端初始化，因为 `setupTerminal` 的 `fullscreen` 参数决定是否进入 alternate screen；分叉晚于模式判定则两个外壳都得接受"可能不该由我初始化终端"的分支，等于把歧义往下传。

备选方案是保留 `createApp` 单入口，在内部 `if` 决定装配哪套。放弃原因：这正是当前形态，`createApp` 里 664 行有一大半是 fullscreen 的标签机制，inline 每次读它都要在脑子里过滤一半无关代码；而且入口不拆，`UiMode` 就仍然只是"同一条流水线上的参数"。

### Decision: 按模式分目录，而不是平铺

最初落地时选了平铺（`app-inline.ts` / `app-fullscreen.ts` / `render-coordinator-*.ts` / `ui/{inline,fullscreen}.ts`），理由是「只有几个文件时建目录只是多一层跳转」。实际读代码后这个判断不成立：

- 每个模式不止一个文件。加上协调器之后是 3 个，而 fullscreen 还额外独占标签注册表、标签栏交互、四个浮层控制器与拖选自动滚动——**删掉 fullscreen 需要动 5 个目录**，删掉 inline 只需要删一个文件夹里的三个文件。
- 平铺到「每个模式一个目录」还不够：fullscreen 根目录里仍有 4/8 个文件是浮层控制器（548 行，占该目录 32%），读者分不清哪个是外壳、哪个是浮层特性。
- 平铺把「这两套东西是平行的」这个最重要的结构事实藏进了文件名后缀，读者要在 `src/app/` 的 14 个文件里按后缀筛。

因此改为：

```
src/app/            main.ts（含模式判定）、session-runtime.ts、render-projection.ts 等共享领域代码
src/app/inline/     app.ts、ui.ts、render-coordinator.ts
src/app/fullscreen/ app.ts、ui.ts、render-coordinator.ts、selection-autoscroll.ts、notice-popover-controller.ts
src/app/fullscreen/tabs/  标签注册表与标签栏交互
src/app/fullscreen/modal/ 三个只由本模式注入输入优先级链的浮层控制器
```

判断规则只有一条：**只被这一个模式引用的，进该模式目录；两种模式都用的，留在 `src/app/` 根。** 按引用关系判断而不是按直觉判断——例如 `clipboard.ts` 看着像 fullscreen 的（拖选复制用它），但 `/copy` 命令在 inline 下也走它，所以留在根。

`modal/` 这个词原先指「独占键盘的交互实现」，HEAD 时 `src/app/modal/` 里同时住着工具审批这类阻塞面板和 status line 浮层。拆分后这条桶按消费者归属一分为二：两种模式都装配的留在 `src/app/modal/`，只由 fullscreen 装配的进 `src/app/fullscreen/modal/`。判定依据不是「叫不叫 modal」，而是有没有挂起请求、是否接入输入优先级链——瞬时通知浮层由 activity tick 驱动、`isActive`/`handleEvent` 一个都没有、只作为 `noticeSink` 存在，因此它不进任何一个 `modal/`，留在 fullscreen 根目录。这条边界原先只写在 spec 的 scenario 里、代码没照着走（`notice-popover-controller.ts` 本来就在 `src/app/` 根），拆分时一并纠正。

刻意不动的两处：`src/types/tabs.ts` 与 `src/types/fullscreen-popover.ts` 留在 `src/types/`，因为它们被 `src/render-fullscreen/` 消费，挪进 `src/app/` 会让渲染层反过来依赖 app 层；`src/render-fullscreen/` 与 `src/commands/fullscreen/` 保持现状，它们是分层维度的分叉，不并入 app 层。

备选方案是只把三个装配文件收进 `src/app/shell/`。放弃原因是它只解决了文件距离，没解决「fullscreen 专属代码散在 5 个目录」这个真问题。

### Decision: 会话运行时只保留一份，改为接受注入端口

`session-runtime.ts` 687 行里只有 3 处按模式分叉，装的是 turn 生命周期、审批、提问、shell、通知与后台任务收尾——这是整个 app 里最常改的部分。复制它等于把最贵的逻辑翻倍，与"接受重复"的初衷相反。

改法：去掉 `uiMode` 参数，去掉对 `createInlineUiComponents` / `createFullscreenUiComponents` 的导入，改由外壳把绘制出口、surface 预算、命令覆盖、收尾策略、指针注册表等作为端口注入。fullscreen 专属的注入（标签快照、视图可见性、turn 收尾通知）保持可选，缺省即"没有该能力"。

判断标准由此明确：**可以重复的是装配顺序，不能重复的是会话领域逻辑。**

### Decision: 契约按「协调器 → 渲染状态 → renderer」的顺序拆

三张契约有依赖关系，一次性同时改会让 diff 无法阅读，也无法定位回归来源：

1. **渲染协调器**先拆：两份协调器各自决定怎么发帧。这里把「共用投影」与「发帧策略」分开——owner 判定、surface 派生与驻留快照同步下沉到 `render-projection.ts`，两份协调器只剩发帧差异。
2. **渲染状态**再分层：`AppContext` 继续产出与后端无关的基础投影，fullscreen 在自己壳内扩展成后端专属状态。这样以后加全屏字段不需要动 `AppContext`。
3. **`AppRenderer`** 最后拆：两份绘制契约各自声明（`InlineAppRenderer` 恒返回一个 footer 帧，`FullscreenAppRenderer` 允许「非活动标签不产出帧」的 null），共享部分收窄成投影所需的驻留边界同步。它是 1、2 的自然结果，放最后风险最低。

### Decision: 允许重复的白名单

明确允许在两个外壳各写一遍的只有：终端初始化与收尾序列、activity tick 循环、配置变更广播、MCP bootstrap 广播、输入控制器的接线。合计预估 150–250 行。

落地后的实测口径（含两份协调器）：

- 两个外壳共 997 行（inline 328 / fullscreen 669）；inline 的 216 条有效语句中有 171 条与 fullscreen 逐字相同（79%），全部是终端初始化与收尾、activity tick、配置与 MCP 广播、输入接线。
- 两份协调器：inline 101 有效行、fullscreen 125 有效行，其中 80 行逐字相同（inline 侧 79%），全部是「退出守卫 → 调哪个绘制入口 → 发布帧」的骨架与各自的方法签名。
- 真正被复制掉的领域逻辑为 0：owner 判定、footer surface 派生、驻留快照同步、turn 生命周期、审批、通知都只有一份（`render-projection.ts` 120 行 + `session-runtime.ts`）。

判断口径因此收紧成一句话：**重复的必须是「调用顺序」，不能是「决定调用什么」。**

分叉之后还有一条随之而来的结论：**两个外壳不再需要为了「看起来一致」而保持同构。** fullscreen 需要 `activeRuntime()` 是因为每次要按 `activeTabId` 查当前标签的运行时，值会变；inline 的运行时只赋值一次，复制这个间接层只是把非空类型降成非空，因此改成一个常量槽位直接使用。同理，`UpdateAppDependencies` 曾在外壳里各写一遍、由 `main.ts` 从 fullscreen 侧引用——inline 的签名当时只靠「结构恰好一致」编过，这类共享端口现在统一放在 `src/types/app.ts`。review 时看到「两边写法一样但只有一边需要理由」，就应当消掉其中一边。


白名单之外一律不允许重复；review 时以"这段是不是会话领域逻辑"作为判据。

### Decision: 不修改 `fullscreen-render-mode` 的 UI 装配要求

该 capability 中的「有效渲染模式决定整套 UI 装配」要求"两种模式使用各自的 UI 装配入口和同一个共享 app runtime"。拆分之后这条要求仍然成立且更彻底，只是"共享 app runtime"从 `createApp` 变成了会话运行时。改它只会引入与尚未归档的 `add-session-tabs` 变更的文本冲突，却不增加任何约束力，因此本次不动。

新约束统一写进 `app-module-organization`——它本来就是"模块组织与拆分边界"的归属处。

## Risks / Trade-offs

- ~~**inline 行为回归** → 拆分前后对比 fixture 的终端字节输出~~ → 已落地：`test/app/inline-output-golden.test.js` 逐字节锁定 banner 之后的 8 段输出，拆分全过程保持不变。
- **重复代码蔓延** → 用白名单约束，并在 `docs/tui-architecture.md` 里写明"装配可重复、领域不可重复"。若出现第三份相似装配，说明白名单该重新划定。
- **inline 行为回归** → 拆分前后对比 `main-render-mode`、`history-render-budget` 等 fixture 的终端字节输出；inline 是纯追加输出，适合做逐字节比对。
- **终端清理被调用两次** → 每个外壳内部收敛成单个幂等 `shutdown`，沿用现有 `terminal.cleanup()` 只调用一次的断言。
- **fixture 与 `createApp` 签名打架** → `test/app/main.test.js` 下 15 个 fixture 里有 5 个依赖 `renderMode` 和 `createApp`；保留一个同签名的兼容入口做过渡，或统一改这 5 个 fixture。
- **两个外壳的 tick 逻辑漂移** → tick 只做进程级广播，不含会话语义；漂移最坏结果是通知计时或更新提示节奏不同，不涉及数据正确性。
- **拆分后测试覆盖真空** → `ui-mode-composition.test.js` 现有 303 行同时测两套，拆分时必须同步拆成两个文件，并保证两边断言总数不减少。

## Migration Plan

分五步，每步独立可 `npm test`：

1. 顶层分叉 + 删 `UiMode`：两个外壳就位，会话运行时改为注入端口，其余不动。
2. 拆渲染协调器：inline 侧去掉 `PointerFrame`。
3. 渲染状态分层：fullscreen 专属字段移出共享类型。
4. 拆 `AppRenderer`：inline 绘制入口去掉返回值。
5. 拆测试与文档：`ui-mode-composition.test.js` 一分为二，`docs/tui-architecture.md` 与 `README` 同步。

任一步出现无法解释的渲染差异即回退该步，不带着问题进入下一步。

### Decision: 绘制路径的装配权归外壳，运行时只推动时机

原计划是给会话运行时再开一个 `sessionCoordinator` 注入口。实现时发现更彻底、也更简单的做法是让外壳的 UI 装配直接返回绘制入口：协调器需要 `renderer` 与视口，而这两者恰好都在外壳的 UI 装配里创建，注入式协调器反而要再传一遍 `btwConversation`/`subagentView`/`viewStore` 等内部件，并重新引入「fullscreen 的滚动方法算不算可选能力」这个问题。

第一版把外壳交出的东西收成一个 17 成员的 `SessionView`。这个做法有两个问题：**「会话视图」是一个并不存在的领域对象**——它只是 5 个既有状态的组合（行缓冲、视口、投影缓存、两条 live 通道、选区），10 个方法全是把输入喂给这些原语；而 `src/render-fullscreen/` 里除它以外的模块（`frame-diff`、`frame-layout`、`line-buffer`、`viewport`、`projection`）都是「状态记录 + 自由函数」，inline 的渲染器也是用私有字段持有同类状态、没有起名字。多出一个名词改变了领域语言，而且只改变了一侧。

于是改成两组拆分：

- **按用途分组的注入端口**：绘制入口（`RenderCoordinator`，8 个方法，两个后端的协调器共同实现）+ 呈现与命令（`UiSurfaces`）+ 瞬时通知（`UiNotices`）+ 输入与指针（`UiInteraction`）。三组各自对应真实子系统，不存在需要取伞形名字的袋子。装配结果叫 `UiComponents`——`ui.ts` 干的正是「创建本后端的 UI」，模式由文件路径 `inline/`/`fullscreen/` 表达，不在类型名里重复一遍。名字取「组成部分」而非光秃秃的 `Ui`：后者在 `import type` 处读起来像整块 UI，与 `ui` 配置节、`ui.ts` 模块名也撞。原先的 `writeFinalNewline` 不再穿过运行时：它是 per-backend 常量，外壳自己的 teardown 就知道要不要补换行。
- **render 层去掉 app 层概念**：`session-view.ts` 的类降级为 `app-renderer.ts` 自己的私有字段（`buffer`/`viewport`/`projection`/`streamingLive`/`shellLive`/`selectionController`），公开方法直接是实现，和 inline 的渲染器同形。`SessionRenderInput` 随之消失（推进参数直接用 `FullscreenRenderState`）；`isActiveView` 改为 `shouldPaint`（render 层只关心「这一帧要不要画出去」，不关心「哪个标签活动」）；删掉从未被使用的 `renderer.view` 字段。

  这里第一版做错了一次，值得留下记录：当时把降级结果抽成了 `frame-content.ts`（`createFrameContentState` + `applyInitial`/`applyRender`/`applyRecords`/`applyDestructive` 等自由函数），理由是「与 `frame-diff.ts` 的 `FrameDiffState` 同构」。但两者共享的只是「第一个参数是状态记录」这个**形状**：`diffFrame(state, lines, cursor)` 是能脱离终端断言字节的纯算法，有自己的测试面；而 `applyRender` 一进门就要 `streaming`/`projection`/`viewport`/`selection` 四个活的协作对象，10 个导出函数只有渲染器一个消费者，`frame-content.test.js` 里连 `frame-content` 都没出现过（测试全部经 `createFullscreenAppRenderer` 进入）。结果是四个公开方法退化成一行的 `this.paint(applyX(this.content, ...), bool)`，等于给一个不存在的对象换了个新家。撤回后 `app-renderer.ts` 为 411 行（多标签前身为 440 行）。

判据：**一组既有状态的组合不配拥有名字；只有「每进程唯一」的东西才需要独立名词**（`frame-painter` 承载「一块屏幕」这条真实约束，`session-view` 不承载任何约束）。同一判据也适用于模块边界：不按「状态 vs 逻辑」划，而按「有没有一个能脱离协作对象单独验证的算法」划——被同一个消费者按顺序调用的推进步骤应该留在消费者内部，而不是搬到一个只有它导入的文件里。同理，render 层只说「帧」，「会话」「标签」「活动」留给 app 层。

### Decision: `PointerFrame` 保留在 inline（修正原计划）

原计划写的是「inline 的协调器不再产出鼠标命中帧，`PointerFrame` 对 inline 彻底消失」。落地时验证到这是错的：inline 的 footer 确实有鼠标交互——`ui.mouseInteractionEnabled` 打开后，slash 建议、choice 选项、file picker、`/usage` 日期等候选都是可点区域，`main-ui-mouse-interaction` fixture 断言的正是「打开开关后 `terminal.setMouseTracking('move')`」。去掉帧发布等于删掉一个用户可见功能，与「行为变化：无」直接冲突。

因此实际边界划在「谁需要屏幕几何」上：inline 的帧只描述 footer 自身区域（footer 相对行），不产出标签栏、视口、浮层等屏幕绝对区域，也不返回 null；fullscreen 的帧是整帧几何。`PointerFrame` 本身是 footer 的指针契约，两种后端共享，不属于后端专属类型。

同一个前提也适用于 `rows`：它留在共享 `RenderState` 上，因为 inline 用 `rows - 2` 推 footer 上限，fullscreen 用 `rows - 3` 推整帧，两边都读。

## Open Questions

- ~~`create-app.ts` 拆分后是否保留同名兼容入口~~ → 已解决：不需要兼容层。`main.ts` 自身就是模式分派入口，保留 `createApp` 同名导出后，15 个 fixture 与 `main.test.js` 全部零改动通过。
- ~~`src/app/ui/` 目录是否只剩 `selectUiMode`~~ → 已解决：`UiMode` 接口删除后只剩 18 行的有效模式判定，它只有一个消费方（`main.ts`）且无独立测试，因此直接并入 `main.ts` 的模块私有函数，`ui/` 目录随第 6 组重排一并消失。
