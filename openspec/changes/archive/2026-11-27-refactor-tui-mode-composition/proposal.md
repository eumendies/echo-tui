## Why

fullscreen 的专属对象和模式判断散落在 `src/app/main.ts` 的渲染、输入和退出装配中，读 inline 路径也得分辨哪些对象只是被创建、不会被使用。随着两种 UI 继续分化，需要把模式专属对象的创建和接线集中起来，同时避免复制应用运行时。

## What Changes

- 保留一个共享 app runtime，将 inline 与 fullscreen 的 UI 装配分开；入口只在启动时选择一次有效模式。
- 将 renderer、surface 呈现与高度、命令覆盖和退出显示策略交给相应模式；仅在 fullscreen 创建并接线浮层、选区和视口交互。
- 保留统一的输入优先级、指针帧发布和终端清理路径。此次只调整装配，不改变用户可见行为；shell、agent、MCP 和更新流程的进一步拆分不纳入本次变更。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `fullscreen-render-mode`：补充有效模式必须决定整套 UI 装配的约束，并明确两种模式共用运行时、输入仲裁和终端清理的边界。

## Impact

- 影响 `src/app/main.ts`、共享 app 装配、新增的模式装配模块、输入/渲染协调接口及两种 renderer 的类型边界。
- 扩展应用装配回归，包括非 TTY 降级、fullscreen 输入与指针接线、退出和前台更新交还终端。
- 不新增依赖，不改变配置、CLI、键位、布局、持久化格式或 headless `--once`。
