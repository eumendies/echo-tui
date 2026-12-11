## Why

inline 与 fullscreen 的差异已经超出「共享装配 + 模式能力包」能承载的范围：改一处 fullscreen 渲染，就要在共享的 `UiMode`、`RenderState`、`AppRenderer` 上开可选字段或让 inline 补空实现，`inline.ts` 44 行里有 10 行是纯占位。现在渲染模式在启动时固定、运行期不热切换，两条路径本可以彻底分开，继续绑在一起只会让 fullscreen 的每次演进都付出跨后端的编译与测试代价。

## What Changes

- `src/app/main.ts` 只保留一次有效渲染模式判定，并据此分派到两个独立 app 外壳（按模式目录分组：`src/app/inline/` 与 `src/app/fullscreen/`，各自含外壳、视图装配与绘制协调器）；终端初始化、renderer、渲染协调器、输入控制器与退出收尾各自装配。
- 删除共享的 `UiMode` 能力接口：两个外壳各自持有自己的能力类型，fullscreen 新增能力时 inline 不再需要提供空实现。
- 渲染协调器按后端拆分：`render-projection.ts` 保留唯一一份会话投影（owner 判定、surface 派生、驻留快照同步），两个协调器只各自决定怎么发帧——inline 只有「就地追加 + 发布 footer 自身的命中区域」，fullscreen 另有整帧发布、标签快照、视口滚动与 resize 恢复，且这两项是必选输入而不是可选能力。
- 渲染状态类型分层：`AppContext` 继续产出与后端无关的基础投影，fullscreen 在自己的协调器里扩展标签栏、标签浮层、hover 身份与鼠标交互开关（`FullscreenRenderState`）。
- `AppRenderer` 契约按后端拆分：`InlineAppRenderer` 每次调用都写出一帧且不返回 null，`FullscreenAppRenderer` 契约独立并允许「非活动标签不产出帧」的 null。inline 的 footer 命中区域保留——它是 inline 的鼠标契约，不属于 fullscreen 的整帧几何。
- 会话运行时保持唯一一份，去模式参数化：不再接收渲染模式标识，也不再自行创建任一模式的 UI 装配，改为接受外壳注入的端口。
- **接受装配层重复**：终端初始化/收尾、activity tick、配置与 MCP 广播允许在两个外壳各写一遍；会话领域逻辑（agent turn、审批、提问、shell、通知、后台任务）禁止复制。
- **行为变化**：无。inline 与 fullscreen 的可见输出、键位、鼠标语义与退出行为 SHALL 保持不变；`--once` headless 路径不受影响。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `app-module-organization`: `main.ts` 的职责从「承担全部生产装配」收窄为「模式分派」，生产装配下沉到两个外壳文件；新增外壳分叉、会话运行时中立化与后端契约独立三条要求。

## Impact

- 受影响代码：`src/app/main.ts`（收窄为分派）、新增 `src/app/inline/app.ts` 与 `src/app/fullscreen/app.ts`、`src/app/create-app.ts`（拆分后消失）、`src/app/session-runtime.ts`（去模式参数化）、有效模式判定并入 `src/app/main.ts`（唯一消费方）、`src/app/inline/ui.ts` 与 `src/app/fullscreen/ui.ts`（由各自外壳调用）、`src/app/render-coordinator.ts`（按后端拆成两份协调器 + 共享投影）、`src/types/render.ts`（`RenderState` / `AppRenderer` 分层）、`src/app/input-event-controller.ts`（`InputPorts` 拆分）。
- 受影响测试：`test/app/ui-mode-composition.test.js` 拆成 `ui-inline.test.js` 与 `ui-fullscreen.test.js`、新增 `render-coordinator-{inline,fullscreen}.test.js` 与共享脚手架、`test/app/main.test.js` 增加「运行中改配置不重建外壳」断言、`test/app/session-runtime.test.js` 改用注入端口并覆盖端口缺省语义、新增 `inline-output-golden.test.js` 锁定 inline 逐字节输出。
- 兼容性：不引入第三方依赖；不改变终端协议；不改变 transcript 追加顺序、response lock、surface 优先级与 shell 记录语义；inline 的终端字节输出 SHALL 逐字节不变。
