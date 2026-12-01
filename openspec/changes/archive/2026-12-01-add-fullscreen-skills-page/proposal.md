## Why

`/skills` 在 fullscreen 后端仍复用 inline 的圆角卡片：最多 8 行、一行里塞进 pill、名称、两列策略与截断后的描述，整屏高度几乎全空；`来源` 只能混在描述串里，模型与 effort 的取值没有列对齐，长描述看不到，凭据也用不上宽终端的横向空间。

`skills-fullscreen-demo.js` 已经验证过整屏形态：标题 + 启用计数、五列表格、焦点 skill 的预览栏、可见区间与一行键位提示。

本轮只迁移呈现方式：`SkillsCommandSurface` 一个字段都不加，`SkillsCommandHandler` 一行不改，inline 卡片继续渲染原样。

## What Changes

- **`skills` surface 在 fullscreen 走整屏页面**：通过既有 `isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface` 三处注册完成迁移，页面占满终端全部行数，主体高度 `rows - 7`。
- **宽终端「五列表格 + 焦点预览」分栏**：左栏逐列给出启停、名称、来源、模型、effort（活动字段列头加粗、选中行取值带 `‹ ›`），右栏给出名称、来源与启停、按栏宽折行的描述与 `模型：` / `effort：` 两条**显式**策略。五列表格装不进主从双栏的 28–42 列，因此左栏另行给出 59–84 列与 `contentWidth ≥ 91` 的断点。
- **窄终端单栏 + 堆叠预览**：收成「圆点 / Skill / 活动字段 ↔」三列，预览压到列表下方；主体高度不足时预览只留 3 行，把行数还给列表。
- **可见区间替代「更多」**：列表溢出时副标题右侧给出 `1–5 / 12`，窗口由选中项推导，不再需要在列表里插入 `↑/↓ N 更多` 行。
- **键位提示按宽度降级**：`surfaceHint(surface, {width})` 的 `skills` 分支逐级收起说明与次要动作；inline 卡片不传宽度，输出仍是完整提示。
- **不新增按键与指针**：不加 `PgUp/PgDn`、`Home/End`，不发布点击/滚轮区域，保存与丢弃仍由既有 handler 处理。
- **inline 完全不变**：卡片渲染器与 golden 指纹都保持原样；`skillStateLabel`、`renderSkillPolicyValue` 只是从卡片内部提到模块导出，供页面共用同一份措辞。

## Capabilities

### New Capabilities

- `fullscreen-skills-page`: fullscreen `/skills` 整屏页面 —— 页面分派与零 surface 增量、标题/计数/策略说明/表头外壳、五列表格与焦点预览分栏、窄屏三列与堆叠预览、可见区间、键位提示降级、空态与极小终端降级，以及「呈现迁移不改变草稿与按键语义」的约束。

### Modified Capabilities

- `skill-system`: 在「skills 命令」需求中明确 fullscreen 以整屏页面呈现同一份 surface，并补充页面呈现的场景。

## Impact

- 新增：`src/render-fullscreen/pages/skills-page.ts`、`test/render-fullscreen/skills-page.test.js`、本 change。
- 修改：`src/render-fullscreen/pages/index.ts`（三处注册）、`src/render/footer/skills-surface.ts`（导出 `skillStateLabel`、`renderSkillPolicyValue`、`SKILL_EFFORT_DEFAULT_LABEL`）、`src/render/footer/surface-hints.ts`（`skills` 分支接收可用列数）、`docs/tui-architecture.md`。
- 不修改：`SkillsCommandSurface` 与 `model-skills-surface.ts` 的字段语义、`src/commands/skills-command-handler.ts`、inline 卡片的可见输出、`surface-golden` 快照。
