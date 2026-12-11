## Why

fullscreen 的 status line 已经有四个可点段：模型段、推理强度段、会话标题段和 `ctx` 段，点一下就能在原地换掉对应的运行参数。唯独 `dir` 段还是纯展示——它只显示当前目录的 basename，想换目录只能记住完整路径再手敲 `/cd`。`/cd` 虽然有目录参数补全，但那是「边打边补」，用户得先知道要去哪儿，没有「看看有什么、再决定去哪」的浏览过程。

已有能力刚好够用：目录切换事务（journal 迁移、sidecar 跟随、迁移 notice、整屏重建）在 `/cd` 里已经完整，目录枚举与缓存也已经由命令端口提供，fullscreen 也已有可复用的通栏列表浮层与输入仲裁。因此不需要新增第二套目录切换实现，也不需要第二种浮层渲染。

## What Changes

- `dir` 段产出 footer 坐标空间的可点区域并声明 hover 高亮语义，与模型段、推理强度段、会话标题段共用同一条鼠标门控：`ui.mouseInteractionEnabled` 关闭、该段被配置关闭、命令面板接管 footer、或显示只读子 Agent 视图时不产出区域。
- 点击 `dir` 段在 composer 上方打开「目录浏览浮层」：通栏无边框卡片，标题为「选择目录」并带当前浏览路径。列表首行固定为「切换到此目录」动作行，其后是 `../` 上级入口（文件系统根目录时省略）与当前浏览目录的直接子目录。
- 浏览与提交分开：`↑`/`↓`、滚轮移动焦点；回车与鼠标点击都按行类型执行——动作行提交工作目录切换并关闭浮层，子目录进入浏览（刷新列表，不切工作目录），`../` 回退上级浏览；`→`/`←` 分别下钻与回退；`Esc` 或点击遮罩关闭且不改变任何状态。打开与下钻后焦点优先落在第一个子目录（其次上级入口，最后才是动作行），回退后焦点落在刚离开的子目录行。
- 提交 SHALL 复用 `cd-command` 规定的目录切换事务：解析与目录校验在端口内完成，journal 迁到目标分区、sidecar 尽力跟随、成功且真的换目录时追加一条迁移 `local_notice` 并整屏重建，失败时保持原目录与原会话并通过既有本地提示通道报告。
- 助手回合进行中点击 `dir` 段 SHALL NOT 打开浮层，只给出一条中文提示；子 Agent 视图、工具审批、用户提问、文件选择器等接管输入时不打开；`/btw` 视图的 `dir` 段保持纯展示，因为切目录会迁移主会话 journal 并整屏重建。
- 目录来源复用命令端口已有的目录枚举能力（含缓存与读取失败降级），浮层不直接读盘；一次打开期间不监听文件系统变化，进入目录时重新读取。
- 浮层复用现有列表浮层机制与输入仲裁：与模型、effort、会话切换、context 用量卡互斥，同一帧仍至多一个浮层。
- inline 后端不受影响：`dir` 段保持纯展示，目录切换在 inline 仍只通过 `/cd` 完成。
- 不新增配置项、持久化数据、依赖或新的鼠标报告模式。

## Capabilities

### New Capabilities

- `fullscreen-dir-picker`: 定义 fullscreen 目录浏览浮层的打开入口与门控、列表内容与呈现、键盘与鼠标语义、与 `/cd` 共享的切换事务与反馈、与既有浮层的互斥、空目录与读取失败的降级，以及 inline 后端不受影响。

### Modified Capabilities

- `fullscreen-status-line-interaction`: 把 `dir` 段纳入可点段集合——新增其 hover 语义、点击打开目录浮层、运行中拒绝并提示、段被配置关闭或显示只读视图时不产出区域；同时更新「点击打开对应浮层」与「菜单导航与提交」中对段的枚举。

## Impact

- `src/types/pointer.ts`：`ComposerControlId` 增加 `dir`。
- `src/render-fullscreen/footer/status-line.ts`：`STATUS_LINE_TARGETS` 增加 `dir` 段入口，命中范围沿用既有的段可见列区间与宽度降级顺序。
- `src/app/fullscreen/ui-controller/dir-picker-controller.ts`（新增）：持有浏览路径与焦点，产出既有列表浮层快照，提交走组合根给的目录切换端口。
- `src/app/fullscreen/ui.ts`：构造控制器、加入输入消费者顺序、在 composer 指针分支处理 `dir` 点击与运行中/模态门控。
- `src/app/session-runtime.ts`：`UiPorts` 增加惰性读取的工作目录端口（装配顺序上命令宿主晚于 UI 装配，因此只能按需取用），端口值复用 `CommandHostApp.workspace`。
- 渲染层零改动：目录浮层直接产出既有列表浮层快照，复用 `renderStatusLinePopover` 的几何、溢出区间、hover 与命中区域。
- 复用既有能力零改动：`CommandHostApp.workspace`（`getCurrent` / `resolvePath` / `listDirectories` / `isDirectory` / `switchTo`）、`AppContext.switchCwd` 的迁移事务、`renderResizeRecovery` 整屏重建、`ui-controller-contract` 的控制器契约与 `ui-controller-contract` 测试清单。
- 不新增命令、配置项、持久化格式、依赖或终端能力；`/cd` 的匹配、参数补全与帮助文案保持不变。
