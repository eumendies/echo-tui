## Context

两种 renderer 已经分开，但 `src/app/main.ts` 仍同时负责共享运行时和两种 UI 的装配。现有 `fullscreenBackend` 同时影响终端 setup、renderer、surface 预算、命令表、通知出口和退出换行；状态栏浮层、会话切换浮层、瞬时通知浮层和选区自动滚动器则在 inline 也被创建，仅靠没有对应指针区域而保持闲置。只抽 renderer 工厂无法解决这些对象的归属问题。

## Goals / Non-Goals

**Goals:**

- 从共享装配和 `inline.ts` 就能看出有效模式为 inline 时会创建哪些对象；fullscreen 专属交互有单独的装配入口。
- 保留统一的应用生命周期、输入优先级、帧发布与终端清理，保持两种模式各自的既有行为。

**Non-Goals:**

- 不改两种 renderer 的绘制算法、布局、命令语义、配置或 headless 路径，不支持热切换。
- 不借机拆分 shell、assistant turn、MCP 或自动更新流程，也不搬迁现有 renderer 目录。

## Decisions

### 1. 两个 UI 装配入口，一个共享 app runtime

`src/app/main.ts` 保留启动职责：创建进程级依赖并启动 app；保留现有 `run` 和 `createApp` 调用入口，后者的实际装配放入 `src/app/create-app.ts`。共享装配在初始化终端前读取一次 `ui.renderMode`，结合双端 TTY 状态选择有效模式，之后不再读取配置来做模式分支。

| 模块 | 职责 |
| --- | --- |
| `app/create-app.ts` | 按有效模式调用共享的终端 setup；创建会话上下文、命令 host/runtime、审批/提问/文件选择、BTW/子 Agent 视图、通知分发、输入路由和应用生命周期。 |
| `app/ui/inline.ts` | 创建 inline renderer，提供 panel 呈现与高度策略，沿用默认命令表；没有额外输入消费者、瞬时通知 sink 或选区控制器。 |
| `app/ui/fullscreen.ts` | 创建 fullscreen renderer，提供 page/panel 呈现与高度策略、命令覆盖；创建状态栏/会话切换/瞬时通知浮层，并装配视口及选区交互。 |

模式装配通过窄接口提供 surface 策略和实际需要的交互接线，不接收整个 app 容器。先创建共享上下文和模式对象，再装配输入与渲染之间的延迟回调；组装时只接线，不触发绘制或开始输入消费。相比复制两套 `createApp`，这样不会让会话、更新和关闭流程分叉；相比只抽 renderer 工厂，专属对象也能从共享装配移出。

### 2. 呈现与命令选择归模式，语义运行时继续共享

同一模式的 surface 呈现判定与高度预算一起提供给 `ViewCommandPort`。inline 沿用顶部预留与 panel 预算；fullscreen page 使用全屏布局同一判定与主体预算，fullscreen panel 使用会话窗口预留行数。命令覆盖在模式装配中合并一次，有效命令表同时供执行、识别和 slash 建议使用，handler 无须检查后端。`SurfaceViewStore`、命令 runtime 和 `/resume` 的会话加载端口继续共享；状态栏会话切换复用该端口，不复制加载和停止旧会话任务的事务。

### 3. 专属交互接进现有仲裁和帧发布，而不是再建一套

- 共享 resolver 保有唯一优先级。fullscreen 提供状态栏与会话切换消费者，插在既有位置：审批、提问、文件选择、更新提示之后，子 Agent 视图和命令会话之前。共享 resolver 不再依赖这些具体控制器。fullscreen 从同一仲裁结果选择浮层；瞬时通知只参与绘制，输入被接管时隐藏并冻结计时。共享通知分发器只在 fullscreen 接到瞬时通知 sink，inline 仍走 transcript 回退。
- 共享 `PointerRouter` 保留 command/surface 处理；fullscreen 装配注册视口、选区、composer 控件及浮层处理。共享 `AppRenderer` 只描述两种后端共有的绘制与投影契约，视口和选区能力用 fullscreen 内部类型表达。视口发起的绘制仍通过 `RenderCoordinator` 的同一帧发布出口更新指针区域和已绘制尺寸，并沿用停止后的写入门控。没有新帧时不发布。viewport 与拖选仍不受可选 UI 鼠标开关限制。
- 选区清除通过现有 composer fallback 的 Esc 位置接入，不越过活跃输入消费者，也不改变引用清理或 turn/shell 中断的相对顺序。fullscreen 持有自动滚动器，释放、清除及应用退出时仍按既有规则停表。

### 4. 应用收尾仍由共享生命周期编排

`src/terminal/tty.ts` 继续独占 alternate screen 及其他 ANSI/raw-mode 的进出，模式装配不重复实现。共享关闭先封住迟到回调、摘除输入与 resize 监听、停止指针与模式资源，再按现有顺序清理后台任务、清帧和恢复终端。终端恢复后的显示策略由模式提供：inline 保留换行，fullscreen 不写宿主屏幕。立即更新仍等待同一个 shutdown 完成才启动前台子进程。

## Risks / Trade-offs

- **[模式部分降级]** 只切 inline renderer 仍可能误用 fullscreen 命令和预算 → 用 stdin、stdout 分别非 TTY 的场景验证整套装配，不只断言 alternate screen 标志。
- **[绘制与命中不同步]** 把选区或视口代码移出共享根后可能绕开帧发布 → 用滚动、边缘自动滚动和回到底部后的下一次指针事件验证当前帧。
- **[优先级或关闭次序漂移]** 浮层仍打开时可能收到已过期命中，或更新在屏幕恢复前接管 → 复用当前消费者身份校验、共享关闭门控和既有生命周期测试，并覆盖 fullscreen 收尾。

## Migration Plan

无需迁移配置或数据。先保护现有可观察行为，再提取模式策略和专属接线；审阅时以装配可辨识和回归结果为准，不设行数目标。
