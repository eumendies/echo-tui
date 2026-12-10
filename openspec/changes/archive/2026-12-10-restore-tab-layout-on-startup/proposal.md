## Why

fullscreen 后端已经有完整的多标签能力，但标签集合只活在进程内存里：退出 echo-tui 后，用户打开的多个标签、各自的会话与工作目录全部丢失，下次启动只剩一个空白标签。会话内容本身已经落在 `~/.echo/echo_tui/projects/<key>/sessions/*.jsonl`，缺的只是「上次开着哪些标签」这一份布局事实。

现在做这件事的时机也合适：`session-tabs` 规格已经明确规定「启动不恢复标签集合」，这条约束正是本次要改的行为；会话恢复、去重与整屏重建在 `/resume` 与状态栏切换里已经跑通，缺的是把它接到启动路径上。

## What Changes

- 新增标签布局持久化：fullscreen 把有序标签列表（每项的 `sessionId` 或空白、工作目录、标题快照）、活动标签下标与 schema 版本写入当前项目分区的 `projects/<项目 key>/tabs.json`，采用原子写；写失败静默降级，不影响会话与退出。
- 新增启动恢复：启动时读取布局并复原标签顺序、活动标签与每个标签的工作目录；布局缺失、损坏、版本不符或没有任何可用条目时退回单标签。
- 恢复采用懒加载：启动只重放活动标签的会话，其余标签在首次激活时才加载；未加载标签用布局里的标题快照展示，不再显示「新会话」占位。
- 未加载标签参与会话归属判定：`/resume`、状态栏会话切换与删除入口都把「待加载的 sessionId」视为已被该标签持有，避免同一 journal 被两个标签同时持有或删除。
- 首帧随恢复形态分派：活动标签已载入历史时首帧整屏重建 banner + 历史，而不是只画 banner 等后续事件补齐。
- 更新 `session-tabs` 的三条既有要求（标签集合与活动标签、标签标题与运行状态、已打开会话的标签去重）以容纳启动恢复与未加载标签。
- 不落盘任何瞬时状态：未读标记、草稿、运行中 turn/shell、待审批与待提问、context usage、interaction mode、滚动位置都 SHALL NOT 进入布局文件。
- 无新增配置项与开关；inline 后端与 `--once` headless 路径不读取也不写入布局文件。

## Capabilities

### New Capabilities

- `tab-layout-restore`: 标签布局的落盘格式与写入时机、启动时的恢复规则、恢复标签的懒加载与失效降级、未加载标签的会话归属、以及恢复首帧的形态。

### Modified Capabilities

- `session-tabs`: 「标签集合与活动标签」去掉「启动不恢复」约束并改为按布局恢复；「标签标题与运行状态」补未加载标签的标题快照与「不得当作空白标签」；「已打开会话的标签去重」把待加载的 session 计入持有判定。

## Impact

- 新增 `src/types/tab-layout.ts`、`src/persistence/tab-layout-store.ts`：布局文件类型、校验与原子读写，路径复用 `TranscriptStore.getProjectDir`。
- 新增 `src/app/fullscreen/tabs/tab-restore.ts`：折算恢复计划、登记待加载会话、把标签集合投影成布局快照；不依赖运行时与文件系统，可单独测试。
- `src/app/fullscreen/app.ts`：装配期按计划建标签、懒加载挂到标签激活路径、结构变化与退出收尾写盘、会话归属判定覆盖待加载条目。
- `src/app/fullscreen/render-coordinator.ts`：首帧在活动标签已有历史时走破坏性重建路径。
- `src/app/session-runtime.ts`：新增「只载入会话、不绘制」的入口，复用 `AppContext.loadTranscriptSession`（一并恢复 change history、会话模型设置与授权 sidecar），不经 `/resume` 的 transcript 端口。
- `docs/tui-architecture.md`：补标签布局落盘与启动恢复的说明。
- 测试：布局 store 的读写/校验/失效分类、恢复计划纯函数、首帧分派、去重覆盖待加载条目。
- 不引入新依赖、不改终端控制序列、不改 inline 与 headless 路径；退出路径多一次小文件原子写。
