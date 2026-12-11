## MODIFIED Requirements

### Requirement: /mcp 面板的视图树与导航
`/mcp` command session SHALL 使用单一 surface kind 上的 `view` 判别联合承载多级视图：`overview`（一级总览，进入入口）、`server`（单个 server 的编辑与事实视图）、`entries` 与 `entryDetail`（集合字段子视图）、`inventory`（只读清单）、`discardConfirm`、`deleteConfirm` 与 `error`。视图切换 SHALL 只修改 command session 的草稿与视图状态，SHALL NOT 直接写盘或触发 MCP 重连。每一层 SHALL 以领域条目集合与领域动作集合表达，由 handler 与 renderer 共用同一份投影；当前选中项 SHALL 以领域标识表达，SHALL NOT 使用条目在集合中的位置表达，以避免动态焦点错位。

#### Scenario: 打开面板进入总览
- **WHEN** 用户提交 `/mcp`
- **THEN** 系统 SHALL 打开 `view: 'overview'` 的 command session
- **THEN** composer SHALL 被清空且 footer 显示面板而不是普通输入区

#### Scenario: 进入与返回 server 视图
- **WHEN** 总览中选中一个 server 项并按 Enter
- **THEN** 面板 SHALL 切换到该 server 的 `server` 视图
- **THEN** 在 server 视图按 Esc SHALL 返回总览且不写盘

#### Scenario: 从 server 视图进入清单并返回
- **WHEN** server 视图中选中 Tools、Resources 或 Prompts 入口并按 Enter
- **THEN** 面板 SHALL 切换到对应 `inventory` 视图
- **THEN** 在 inventory 按 Esc SHALL 返回该 server 视图

#### Scenario: 视图内条目集合刷新后焦点不错位
- **WHEN** 当前视图的条目集合因新增、删除 server 或条目、或重新读取配置而刷新
- **THEN** 焦点 SHALL 继续指向同一实体，或在该实体消失时回落到已定义边界
- **THEN** 系统 SHALL NOT 因条目位置变化把焦点移到相邻实体
