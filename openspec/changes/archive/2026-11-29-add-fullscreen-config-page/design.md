## Context

四条现状决定了这次改动的形状：

1. **状态机已经很强**。`src/commands/config/panel-state.ts` 已有 7 种模型编辑模式、单行编辑 buffer、`d`/`s` 快捷键与保存校验；`handler.ts` 已有常规/工具/沙箱/外观/系统提示词/状态栏/放弃确认的完整流程。页面化的重点是排版与页面级导航，而不是重写领域逻辑。
2. **Tab 结构是产品级约束**。现有 spec 明确 5 个 Tab；demo 是 4 个并把沙箱折进常规。改成 4 Tab 会同时影响 inline、测试、文档与三个 spec，必须在一次变更里完成。
3. **页面机制已就位**。`isPageSurface` / `renderPageSurface` / `pageSurfaceBodyHeight` 已被 6 个 surface 使用；`config` 只差接入与页面预算。
4. **主题预览数据已有来源**。`readBuiltinTheme(themeId)` 返回完整 `TuiTheme`，`listBuiltinThemes()` 只提供元信息；主题端口可以在打开外观页时把完整主题一并投影进 surface。

## Goals / Non-Goals

**Goals**

- fullscreen 下 `/config` 以整屏页面呈现：4 Tab、常规分组焦点、模型列表+详情、工具列表、外观预览、系统提示词/状态栏/沙箱/放弃确认子页面。
- 交互差异有明确归属：fullscreen handler 只做页面级焦点与内联编辑，领域状态机由共享 `ConfigCommandHandler` 提供。
- 4 Tab 与沙箱归属在 inline 与 fullscreen 上一致；inline 除 Tab strip 与沙箱入口行外保持现有输出。
- 页面预算、滚动上界与渲染同源；主题预览不在渲染期读盘。

**Non-Goals**

- 不引入 `Ctrl+S`（保留显式保存行）。
- 不把沙箱档位/网络/路径逐行铺进常规字段区：沙箱作为常规 Tab 的「沙箱」分组，Enter 进入既有沙箱子面板，保留独立草稿与保存动作。
- 不改变配置读写端口、provider preset、模型校验、主题应用与持久化语义。
- 不给配置页面增加鼠标 hit region；配置中心保持键盘操作。
- 不做配置项搜索、Tab 自定义或新的配置字段。

## Decisions

### D1. 4 Tab 全局生效，沙箱改为常规子面板

`ConfigTabId` 收缩为 `general | models | tools | appearance`；`CONFIG_TABS` 4 项；`sandbox` 从 Tab 槽位移到常规 Tab 的子视图槽位（与 `statusLine`、`systemPrompt` 同级）。常规行集合新增一行 `sandbox` 作为入口，摘要显示档位/网络/路径数量；Enter 打开既有沙箱面板。

**为什么不做逐行内联**：沙箱有独立草稿、独立保存与路径输入状态机；若把字段铺进常规页，常规页必须在两套草稿/保存/校验之间做混合，且 inline 与页面会出现两套语义。用一个入口行保留现有状态机，是 4 Tab 与低风险之间的平衡；demo 的分组视觉仍保留。

### D2. 组合共享 `ConfigCommandHandler`，两个 handler 共用一份状态机

`FullscreenConfigCommandHandler` 持有一个共享 `ConfigCommandHandler` 实例：

- 启动时用临时 host 捕获共享实现的 session open 结果，再把 session 的 handler 换成 fullscreen 实现；页面初始焦点在常规分组列表。
- 普通事件先经过页面级拦截（分组导航、内联编辑、Esc 层级）；未拦截的事件原样调用共享实现的 `handleEvent`，由它更新 session 与 surface。
- Tab 切换后由 fullscreen 实现补设页面焦点（常规/模型为列表，工具/外观为内容）。

**为什么不抽出 runtime**：共享实现没有实例状态，`handleEvent(session, event, host)` 已是完整入口；组合调用即可复用全部领域状态转移，不需要再搬 1000+ 行代码。**为什么不继承/复制**：私有方法不可继承，复制会让两条路径长期漂移。

### D3. 常规页：分组列表 + 字段区 + 内联编辑

新增共享投影 `getGeneralConfigGroups(state)`：按语义把现有 row id 分组（会话与界面 / 上下文与预算 / 工具与审批 / 项目与提示词 / 状态栏 / 沙箱 / 保存）。分组由 command 层提供（语义），列宽与排版由 renderer 决定。

页面焦点：

- `view.focusedPane === 'list'`：分组列表；`↑↓` 切组并把 `general.selectedIndex` 定位到该组首行；`→/Enter` 进入字段区。
- `view.focusedPane === 'content'`：字段区；`↑↓` 在组内移动并钳制；`←` 回分组；`Esc` 回分组。
- 分组层 `Esc` 走既有 `requestClose`（未保存放弃确认）。

字段动作：

- 布尔/枚举行：Enter 切换或循环（沿用现有实现）。
- 数值行（压缩阈值、技能占比、slash 上限、历史预算）：Enter 进入单行内联编辑，TEXT/BACKSPACE 编辑，Enter 校验提交，Esc 取消；校验失败保留输入并就地报错。
- 入口行：`statusLine` / `systemPrompt` / `sandbox` 打开对应子页面。
- 保存行：沿用常规保存。

### D4. 模型页：左列表 + 右详情，复用现有 mode

页面渲染器根据 `ConfigCommandState.mode` 组合：

- `list`：左 Provider 列表（含新增/保存行），右只读详情（provider 事实 + 模型列表摘要）。
- `form`/`preset`/`headerList`/`headerDetail`/`modelDetail`/`modelList`：左侧保持 Provider 列表，右侧渲染当前子页面。

handler 仍由 `handleConfigPanelEvent` 驱动；`d`/`s`、内联编辑、远端模型列表、保存与错误路径不变。页面不新增 surface 字段。

### D5. 工具/外观页与主题预览

- 工具页：沿用 `ToolsConfigState`，左侧/单列开关列表 + 显式保存行；不引入 Ctrl+S。
- 外观页：左侧主题列表，右侧示例会话预览。`CommandThemeInfo` 增加可选完整 `TuiTheme`，由主题端口在 `listThemes()` 时用 `readBuiltinTheme()` 投影；页面复用 `renderUserBlock` / `renderAssistantBlock` / `renderToolPairBlock` / `renderBoxedComposer` / `renderFullscreenStatusLine` 按该主题生成预览，inline 忽略该字段。预览高度不足时依次舍弃用户块、工具对，保留 markdown 与「composer + 状态栏」。
- Enter 仍立即应用主题并触发既有 destructive recovery；不形成主题草稿。

### D6. 页面外壳与预算

固定行号：标题 0、Tab strip 1、上规则 2、空行 3、主体 4…rows-4、下规则 rows-3、状态行 rows-2、键位行 rows-1。主体高度 = `rows - 7`；系统提示词阅读/编辑等子页面把页头放在主体内部，不再额外扣减页面主体预算。

`pageSurfaceBodyHeight(surface, rows)` 返回当前子视图的主体高度；systemPrompt read 的页面渲染与 `surfaceScrollMetrics` 共用 `projectSystemPromptReadPage()`，正文宽度与可见行数只有一份几何，panel 继续使用 inline 的 `boxWidth` 与 chrome 行数。

### D7. 子页面与 Esc 层级

系统提示词、状态栏、沙箱、放弃确认沿用现有状态机；页面渲染器只换外壳。Esc 层级：编辑/确认态 → 子页面 → 常规字段 → 分组 → 关闭（未保存确认）。Tab 在子页面中保持现有语义（menu/read 可切页，编辑/确认态不切）。

### D8. inline 跟随 4 Tab，其他不回归

inline 面板 Tab strip 改为 4 项；常规页增加 `sandbox` 入口行（打开既有沙箱面板）。模型/工具/外观/系统提示词/状态栏/放弃确认的键盘语义与逐行输出保持不变。surface golden 显式更新 config 相关指纹。

## Risks / Trade-offs

- [风险] 4 Tab 改动面大，inline 测试与文档同步遗漏 → 先改共享状态投影与 spec，再跑 1091+895 行既有测试；golden 只允许 config 相关差异。
- [风险] 组合共享 handler 引入行为漂移 → 领域事件原样委托，不复制分支；现有 handler 测试作为回归门禁。
- [风险] 常规页内联编辑与现有 ←/→ 调值冲突 → fullscreen 页面用 Enter 编辑；inline 保留 ←/→，两套语义由不同 handler 明确承担。
- [风险] 沙箱入口行让 demo 的逐行分组视觉打折 → 以「分组 + 子面板」保留结构；若后续需要逐行内联，再单独提案合并草稿模型。
- [风险] 主题预览增加 surface 体积（24 个完整主题）→ 换取直接复用主界面 markdown/tool/composer/status 渲染，避免手写一套近似样式；inline 不消费该字段。
- [权衡] 不做 Ctrl+S → 保留显式保存行，减少与现有保存/校验路径的分叉。
- [权衡] 配置页无鼠标区域 → 与现有配置中心一致，避免为每个字段发布 hit region。

## Migration Plan

- 无数据/配置迁移；4 Tab 只是 UI 结构调整。
- 顺序：4 Tab + 沙箱入口（inline 测试/golden）→ 页面外壳与常规分组 → 模型/工具/外观页 → 子页面 → fullscreen handler 组合共享实现 → 文档、删 demo、全量验证。
- 回滚：从 `isPageSurface` / `renderPageSurface` 撤销 `config` 分支即回到面板；fullscreen handler 与 Tab 改动可独立保留。
