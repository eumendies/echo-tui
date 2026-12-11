## MODIFIED Requirements

### Requirement: Tab 配置中心
系统 SHALL 将纯 `/config` 命令投影为带“常规”“模型与 Provider”“工具”“外观”四个 Tab 的配置中心。fullscreen 后端 SHALL 以整屏页面呈现配置中心，inline 后端 SHALL 继续使用 footer command surface；沙箱设置 SHALL 作为“常规”Tab 内的沙箱子面板，不占用独立 Tab。配置中心 SHALL 使用现有 command runtime，不得写入 transcript、启动 agent loop 或进入 tool approval flow；alternate screen 的生命周期 SHALL 由渲染后端统一管理，配置 surface 自身 SHALL NOT 切换。纯 `/config` SHALL 默认打开“常规”Tab。

#### Scenario: 打开配置中心
- **WHEN** 用户在主 UI composer 中提交纯 `/config`
- **THEN** 系统 SHALL 清空 composer 并打开 active command session
- **THEN** 配置中心 SHALL 显示四个 Tab 并激活“常规”
- **THEN** 系统 SHALL NOT 追加 transcript record 或启动 agent loop

#### Scenario: 循环切换 Tab
- **WHEN** 配置中心处于活跃状态且用户按 Tab
- **THEN** 系统 SHALL 在四个 Tab 间单向循环切换
- **THEN** Tab strip SHALL 在常规页面和模型的 provider、header、model 子页面中保持可见

#### Scenario: 切换 Tab 保留现场
- **WHEN** 用户在某个 Tab 修改草稿、移动选择位置或进入子页面后切换到其他 Tab
- **THEN** 系统 SHALL 保留原 Tab 的草稿、选择位置、子页面和文本编辑 buffer
- **THEN** 用户返回该 Tab 时 SHALL 能继续原有编辑现场

#### Scenario: 配置读取错误按 Tab 隔离
- **WHEN** `~/.echo/config.json` 无法用于常规、模型或沙箱配置读取，但 `~/.echo/theme.json` 和内置主题可用
- **AND** 用户在配置中心切换到“外观”Tab
- **THEN** 系统 SHALL 允许用户查看和选择主题
- **THEN** `config.json` 错误 SHALL NOT 阻断外观 Tab

#### Scenario: 沙箱子面板读取错误隔离
- **WHEN** `~/.echo/config.json` 无法用于沙箱草稿读取
- **THEN** 常规 Tab 内的沙箱子面板 SHALL 以错误态展示且不影响其他 Tab
- **THEN** 用户 SHALL 仍能切换到其他 Tab 继续操作

#### Scenario: 工具 Tab 与常规设置分工
- **WHEN** 用户在配置中心浏览常规和工具 Tab
- **THEN** 工具 Tab SHALL 提供主 Agent 工具的独立开关
- **THEN** 常规 Tab SHALL NOT 再显示文件编辑方式的二选一设置
- **THEN** 常规 Tab SHALL 继续管理现有工具审批和图片压缩等非工具可见性设置

#### Scenario: 工具 Tab 读取错误隔离
- **WHEN** 主 Agent 工具偏好字段结构非法，但其他配置域可读
- **THEN** 工具 Tab SHALL 显示错误，且用户 SHALL 能继续切换并使用其他可读 Tab

### Requirement: 分域保存和统一草稿保护
“常规”、“模型与 Provider”、“工具”Tab 以及“常规”Tab 内的沙箱分组 SHALL 分别提供显式保存动作，并只提交各自所有的配置字段；成功保存 SHALL 重置对应草稿的 dirty fingerprint 且 SHALL NOT 自动关闭配置中心。“外观”主题选择 SHALL 立即持久化，不形成未保存主题草稿。配置中心在关闭顶层页面时 SHALL 检查所有已初始化草稿的未保存修改。

#### Scenario: 保存一个 Tab 不提交另一个 Tab 草稿
- **WHEN** 常规和模型 Tab 都包含未保存修改，且用户只保存常规 Tab
- **THEN** 系统 SHALL 只持久化常规设置
- **THEN** 模型 Tab SHALL 继续保持未保存状态和原草稿

#### Scenario: 保存后保持配置中心打开
- **WHEN** 常规、模型、工具 Tab 或沙箱分组保存成功
- **THEN** 配置中心 SHALL 保持 active command session
- **THEN** 当前页面 SHALL 显示成功反馈并把已保存草稿作为新的 dirty 比较基线

#### Scenario: 从其他 Tab 关闭时保护草稿
- **WHEN** 任一可保存草稿包含未保存修改，且用户在另一个 Tab 的顶层按 Esc 尝试关闭配置中心
- **THEN** 系统 SHALL 显示统一放弃确认并指出存在未保存修改的 Tab
- **THEN** 只有用户确认放弃后系统 SHALL 关闭配置中心且不写入这些草稿

#### Scenario: 模型子页面 Esc 先返回
- **WHEN** 用户在“模型与 Provider”Tab 的 provider、header 或 model 子页面按 Esc，且未处于文本编辑
- **THEN** 系统 SHALL 先返回该模型编辑器的上一级页面
- **THEN** 系统 SHALL 保留所有草稿且不打开全局放弃确认

#### Scenario: 工具保存与其他草稿隔离
- **WHEN** 工具和常规 Tab 都存在未保存修改，且用户只保存工具 Tab
- **THEN** 系统 SHALL 只更新工具页拥有的主 Agent 禁用名单字段
- **THEN** 常规 Tab 草稿 SHALL 保持未保存，工具 Tab SHALL 更新 dirty 基线并显示下一轮生效反馈
- **THEN** 用户之后从任何 Tab 顶层关闭配置中心时 SHALL 仍得到未保存草稿保护
