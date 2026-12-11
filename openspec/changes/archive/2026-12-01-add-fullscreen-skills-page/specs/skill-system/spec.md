## MODIFIED Requirements

### Requirement: skills 命令
系统 SHALL 提供单一 `/skills` slash command 作为 skill 管理入口。`/skills` SHALL 展示所有有效 discovered skills 及其 enabled/disabled 状态、来源和描述，并 SHALL 允许用户在 command surface 中批量切换 skill 启用状态并保存。在 fullscreen 后端，`/skills` SHALL 以整屏页面呈现同一份 surface：宽终端 SHALL 以「表格 + 焦点 skill 预览」分栏展示启停、名称、来源、模型与 effort 以及显式的模型/effort 策略，窄终端 SHALL 退回单栏表格并在列表下方给出焦点 skill 的预览；呈现方式 SHALL NOT 改变 surface 字段、启用草稿语义或按键语义，inline 后端的可见输出 SHALL 保持不变。

#### Scenario: /skills 打开管理面板
- **WHEN** 用户提交纯 `/skills`
- **THEN** 系统 SHALL 打开包含所有有效 discovered skills 的 skills command surface
- **THEN** 每个 skill 的初始开关状态 SHALL 反映当前持久化 enabled 状态
- **THEN** disabled skill SHALL 仍出现在 surface 中以便重新启用
- **THEN** 系统 SHALL NOT 触发 agent 请求

#### Scenario: /skills 展示 list 信息
- **WHEN** `/skills` surface 处于活跃状态且存在 discovered skills
- **THEN** 每个 skill SHALL 显示名称、来源、描述和 enabled/disabled 状态
- **THEN** surface SHALL 显示当前 enabled skill 数量和总 skill 数量

#### Scenario: /skills 空状态
- **WHEN** 用户提交纯 `/skills` 且当前没有有效 discovered skills
- **THEN** 系统 SHALL 打开可关闭的本地 command surface
- **THEN** surface SHALL 告知当前没有发现可用 skill
- **THEN** surface SHALL 提示项目级和用户级 skill 目录位置

#### Scenario: /skills 中切换草稿状态
- **WHEN** `/skills` surface 处于活跃状态且用户按 Space
- **THEN** 系统 SHALL 切换当前选中 skill 的草稿 enabled 状态
- **THEN** 系统 SHALL 只更新 command session surface/data
- **THEN** 系统 SHALL NOT 立即写入 skill 状态文件

#### Scenario: /skills 中确认保存状态
- **WHEN** `/skills` surface 处于活跃状态且用户切换若干 skill 后按 Enter
- **THEN** 系统 SHALL 将草稿状态保存到对应 skill root 的 `skills.json`
- **THEN** 系统 SHALL 关闭 command session 并清空 composer
- **THEN** 系统 SHALL NOT 触发 agent 请求

#### Scenario: /skills 中取消不保存
- **WHEN** `/skills` surface 处于活跃状态且用户切换若干 skill 后按 Esc
- **THEN** 系统 SHALL 放弃草稿状态
- **THEN** 系统 SHALL NOT 修改任何 skill 状态文件
- **THEN** 系统 SHALL 关闭 command session 并清空 composer

#### Scenario: /skills 子命令不再命中本地命令
- **WHEN** 用户提交以 `/skills` 开头但不精确等于 `/skills` 的输入，例如 `/skills list` 或 `/skills manage`
- **THEN** `SkillsCommandHandler` SHALL NOT 命中该输入
- **THEN** 该输入 SHALL 按通用 slash 解析后续规则处理，而不是打开 skills command surface

#### Scenario: /skills 整屏页面呈现
- **WHEN** fullscreen 后端打开 `/skills` 且存在 discovered skills
- **THEN** 页面 SHALL 占满终端全部行数，并给出标题、启用计数、策略说明、表格栏头与键位提示
- **THEN** 表格 SHALL 逐列展示启停、名称、来源、模型与 effort，活动字段的列头 SHALL 与其它列可区分
- **THEN** 宽终端 SHALL 在右侧给出焦点 skill 的名称、来源与启停、折行描述以及显式的模型与 effort 策略
- **THEN** 页面 SHALL NOT 推断未覆盖策略的有效值，SHALL NOT 新增按键语义，SHALL NOT 改写 surface 数据
