## Why

`/config` 是最后一个仍以 footer 面板呈现的大型命令 surface：17 项常规设置平铺在一列，模型编辑一次只能显示一页，沙箱占用独立 Tab，外观没有预览。`config-fullscreen-demo.js` 已验证整屏形态：4 个 Tab、常规页「设置分组 + 字段」双栏、模型页「Provider 列表 + 详情」同屏、外观页实时预览示例会话。这些差异不只是排版——常规页需要分组焦点与内联编辑，模型页需要同屏双栏，主题预览需要新的主题数据，因此需要 fullscreen 专用 handler。

## What Changes

- **Tab 结构改为 4 个**：常规 / 模型与 Provider / 工具 / 外观。沙箱不再占用独立 Tab，改为常规 Tab 内的「沙箱」分组，进入后复用既有沙箱子面板（保留独立草稿与保存动作）。
- **新增 fullscreen `/config` 整屏页面**（`src/render-fullscreen/surfaces/config-page*`）：页面标题、Tab strip、规则、双栏主体、底部状态与键位提示；常规页为「设置分组 + 字段」双栏，模型页为「Provider 列表 + 详情/表单」同屏，工具页为开关列表，外观页为「主题列表 + 实时预览」。
- **常规页新交互**：`↑↓` 在分组列表或字段间移动，`→/Enter` 从分组进入字段，`←` 回到分组；数值型设置（压缩阈值、技能占比、slash 上限、历史预算等）改为 Enter 内联编辑；`Esc` 在字段层回分组、在分组层关闭配置中心。
- **新增 `FullscreenConfigCommandHandler`**：由 `createFullscreenCommandHandlers` 按命令名替换。不复制 1000+ 行状态机：fullscreen handler 组合持有共享 `ConfigCommandHandler`，只拦截常规页的分组焦点、内联编辑与 Esc 层级，其余事件原样委托；inline handler 与领域状态机保持一份实现。
- **模型页复用现有状态机**：`ConfigPanelMode`（list/form/preset/modelList/headerList/headerDetail/modelDetail）、内联编辑、`d` 删除、`s` 设默认、保存与错误路径保持不变；页面渲染器把当前 mode 投影为左列表 + 右详情。
- **外观页实时预览**：`CommandThemeInfo` 增加可选完整 `TuiTheme`，由 `readBuiltinTheme()` 提供；页面直接复用主界面的 user/assistant Markdown、tool pair、boxed composer 与状态栏渲染示例会话，Enter 仍为应用主题。inline 面板忽略预览字段。
- **inline 面板跟随 4 Tab**：Tab strip 变为 4 项，常规页增加一行「沙箱设置」入口；除此之外保留现有键盘语义与逐行输出（golden 显式更新）。
- **spec 同步**：`config-surface-settings` 的 Tab/分域保存要求、`config-sandbox-panel` 的 Tab 措辞、`interactive-llm-config-command` 的 alternate screen 约束改为「inline 不使用、fullscreen 页面由后端管理」。
- **清理原型**：删除 `config-fullscreen-demo.js`、`scripts/demos/config-providers.js`、`scripts/demos/config-settings.js`、`scripts/demos/config-system-prompt.js`。

## Capabilities

### New Capabilities

- `fullscreen-config-page`: 整屏配置中心的完整契约——4 Tab 外壳、常规分组焦点与内联编辑、模型列表+详情、工具页、外观实时预览、系统提示词/状态栏/沙箱/放弃确认子页面、页面预算与滚动同源、inline 面板不回归。

### Modified Capabilities

- `config-surface-settings`: Tab 数由 5 改为 4；沙箱移入常规分组；整屏页面与 footer 面板的呈现边界；分域保存范围调整。
- `config-sandbox-panel`: 「沙箱 Tab」改为「常规 Tab 内的沙箱分组/子面板」，dirty 标记归到常规 Tab，保存与键位语义保持不变。
- `interactive-llm-config-command`: alternate screen 约束限定为 inline；fullscreen 页面由渲染后端统一管理终端模式。

## Impact

- 新增：`src/commands/fullscreen/config-command-handler.ts`、`src/render-fullscreen/surfaces/config-page*`、`test/commands/fullscreen-config-command-handler.test.js`、`test/render-fullscreen/config-page.test.js`。
- 修改：`src/commands/config/handler.ts`（共享状态机保持不变）、`src/commands/config/state.ts`（4 Tab、常规分组投影、沙箱入口行）、`src/commands/fullscreen/index.ts`（替换 config）、`src/render/footer/config-surface.ts`（4 Tab、沙箱入口行）、`src/render/footer/surface-metrics.ts`（页面高度）、`src/types/command/config-surface.ts`（主题预览、Tab id）、`src/app/command/settings-command-ports.ts`（主题预览数据）、`docs/tui-architecture.md`、`docs/configuration.md`。
- 测试：更新 `test/commands/config-command-handler.test.js`、`test/render/config-surface.test.js`、`test/app/main.test.js` 的 Tab 期望与 golden 指纹；新增页面/handler 用例。
- 不改：config 读写端口、diff/undo、MCP/hooks 等其他配置域；主题应用与持久化语义；inline 的模型编辑状态机。
- 清理：删除 4 个 config demo 文件与 `test/demo` 无新增（demo 无测试）。
