## Why

status line 已经在显示当前会话标题，但切换会话的唯一入口是 `/resume`：一个整屏页面，进去、挑、再退出。想「回到上上条对话」时，用户既记不住标题也不愿意走完整屏流程，而这个动作本身高频且低风险。

fullscreen 后端已经具备 `status line 可点段 → 通栏列表浮层 → 提交` 的完整通道（模型与推理强度面板），会话切换只是同一形状的另一份数据与另一个提交动作；缺的是把标题段接进这条通道，并把浮层渲染器从「模型菜单」泛化成「列表菜单」。

## What Changes

- 新增 **fullscreen 状态行会话切换浮层**：状态行的会话标题段变成可点区域，点击后在 composer 上方弹出通栏列表，列出当前 cwd 的所有持久化会话，标出「当前」会话与更新时间，底部给出可见区间；`↑↓` 移动、`Home/End` 首尾、`Enter` 切换、`Esc` 关闭、点项即切换、点遮罩关闭、滚轮移动焦点。
- **运行中不打开**：assistant turn 正在生成时点击标题段 SHALL NOT 打开浮层，只通过既有本地提示通道给出一条中文提示；因此切换只在空闲态发生，不需要新增中断路径。
- **切换事务复用 `/resume` 的既有顺序**：加载目标会话成功后才停止离开会话的后台任务；失败时保持原会话并提示。进入切换时一并清空排队消息、历史会话引用与 context usage，并做一次整屏重建。
- **浮层渲染器泛化**：把现有只服务模型/推理强度的列表浮层渲染器改为通用的列表菜单渲染器（标题、条目、右栏信息、当前项标记、焦点条、遮罩、滚轮区域），模型/effort/会话共用同一份实现。
- **列表溢出提示统一改为可见区间**：`还有 N 项` 换成 `6–12 / 12` 形式的可见区间与总数，模型与推理强度面板同步采用。
- **保持不变**：`/resume` 页面与删除状态机、会话 journal 与索引格式、键位表（不新增键盘快捷键）、inline 后端的 status line 文本与区域产出、notice 通道语义。

## Capabilities

### New Capabilities

- `fullscreen-session-picker`: fullscreen 状态行会话切换浮层的完整契约——打开入口与门控、列表内容与当前项标记、键盘与鼠标语义、切换事务与失败处理、与既有浮层和命令面板的互斥、空列表与极小终端降级、inline 后端不受影响。

### Modified Capabilities

- `fullscreen-status-line-interaction`: 三条要求从「模型与推理强度专用」泛化为「status line 可交互段 + 通用列表浮层」——会话标题段成为第三类可点段（含运行中点击不打开的行为）、浮层显示规则覆盖会话列表并改用可见区间提示、导航与提交规则按面板种类分流（模型/effort 仍走会话级模型通道，会话浮层走新的切换事务）。

## Impact

- 新增：`src/app/modal/session-picker-controller.ts`（列表、焦点与提交意图）、`test/app/session-picker-controller.test.js`。
- 修改：`src/types/fullscreen-popover.ts`（快照泛化为列表型并新增会话变体）、`src/render-fullscreen/overlay/status-line-popover.ts`（通用列表渲染器：标题、徽标、右栏信息、区间行）、`src/render-fullscreen/frame-layout.ts`（分派新快照变体）、`src/render/footer/status-line-segments.ts` 与 `src/render-fullscreen/footer/status-line.ts`（标题段纳入可点区域）、`src/types/pointer.ts`（composer 控件新增会话入口）、`src/app/active-input-resolver.ts`（注册浮层消费者）、`src/app/main.ts`（装配控制器、运行中门控与切换事务）。
- 不改：`/resume` 页面与删除状态机、`src/commands/`、`src/persistence/`、会话 journal 与索引格式、键位解析与 `INPUT_EVENTS`、inline 渲染输出、`--once` 与 headless 路径。
