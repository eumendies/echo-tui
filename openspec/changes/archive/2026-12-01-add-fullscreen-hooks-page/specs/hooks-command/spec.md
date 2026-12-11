## MODIFIED Requirements

### Requirement: /hooks command 展示 hooks 管理面板
系统 SHALL 提供 `/hooks` slash command，用 transient command surface 展示 lifecycle hook 事件和当前用户配置中的 hook entries。该面板 SHALL 用于管理配置，不得内嵌完整配置示例或完整 payload 字段文档。在 fullscreen 后端，`/hooks` SHALL 以整屏页面呈现同一份 surface：宽终端 SHALL 以「列表 + 焦点摘要」分栏展示事件与条目，entryDetail SHALL 单栏给出字段、动作与可滚动的命令正文；窄终端 SHALL 退回单栏并在列表下方给出条目摘要；呈现方式 SHALL NOT 改变 surface 字段、草稿语义或按键语义，inline 后端的可见输出 SHALL 保持不变。

#### Scenario: 打开 hooks 管理面板
- **WHEN** 用户提交 `/hooks`
- **THEN** 系统 SHALL 打开 hooks command session
- **THEN** composer SHALL 被清空并离开历史浏览状态
- **THEN** fullscreen footer SHALL 显示 hooks 管理页面而不是普通 composer 或 inline 卡片

#### Scenario: 展示支持的事件和配置状态
- **WHEN** hooks 管理面板打开
- **THEN** 面板 SHALL 展示所有支持的 lifecycle hook event
- **THEN** 面板 SHALL 通过 entry 列表或详情状态表达 hook entry 的 enabled/disabled 状态
- **THEN** 面板 SHALL NOT 展示当前配置文件路径

#### Scenario: 不展示长篇文档示例
- **WHEN** hooks 管理面板打开
- **THEN** 面板 SHALL NOT 展示完整 JSON 配置示例
- **THEN** 面板 SHALL NOT 展示完整 payload 字段文档
- **THEN** 面板 MAY 提供跳转外部 README/docs 的简短提示

#### Scenario: 展示配置诊断
- **WHEN** 用户级 hooks 配置包含未知 event 或无效 hook entry
- **THEN** hooks 管理面板 SHALL 以诊断形式展示被忽略的配置项摘要
- **THEN** 系统 SHALL NOT 因诊断打开而追加 transcript record

#### Scenario: fullscreen 整屏页面呈现
- **WHEN** fullscreen 后端打开 `/hooks`
- **THEN** 页面 SHALL 占满终端全部行数，并给出标题、副标题、栏头与键位提示
- **THEN** events 与 entries 层 SHALL 在宽终端分栏给出列表与焦点项摘要
- **THEN** entryDetail 的命令正文 SHALL 在页面余量内折行显示并可滚动到末行
- **THEN** 页面 SHALL NOT 新增按键语义，SHALL NOT 改写 surface 数据
