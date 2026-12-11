## MODIFIED Requirements

### Requirement: `/model` 与 `/mode` 的通用 select surface 支持 hover 与确认点击
当前 command session 的 surface 为通用 `select`，且由 `/model` 或 `/mode` 提供有效可选项时，hover 命中可见 option SHALL 将该 option 设为当前选择并保留 surface；左键 activate 命中 option SHALL 执行与先选择该 option 后按 Enter 相同的既有确认语义。无效、不可见或 stale target SHALL NOT 修改 session 或底层模型、interaction mode 设置。inline 后端的 `/effort` scale surface SHALL 保持键盘专用，不得生成可执行 hit region；fullscreen 后端的 `effort` surface SHALL 为轨道与档位标签发布命中区域，但这些命中 SHALL 只移动预览档位，不得直接应用、关闭或写入配置。

#### Scenario: hover 选择模型或 mode option
- **WHEN** 用户将鼠标移动到当前可见的 `/model` 或 `/mode` select option
- **THEN** 系统 SHALL 将该 option 设为当前焦点
- **THEN** 系统 SHALL 继续显示同一 select surface，且 SHALL NOT 在 hover 时持久化或切换设置

#### Scenario: 点击 select option 确认选择
- **WHEN** 用户左键点击当前可见的 `/model` 或 `/mode` select option
- **THEN** 系统 SHALL 执行该命令既有的 Enter 确认语义
- **THEN** 选择成功或失败后的 session 关闭、反馈、保存及状态更新 SHALL 保持原有 handler 语义

#### Scenario: inline `/effort` scale 保持键盘专用
- **WHEN** inline 后端 active command session 展示 `/effort` scale surface
- **THEN** 系统 SHALL NOT 为该 surface 输出可执行 pointer hit region 或启用仅属于它的鼠标报告
- **THEN** 用户 SHALL 继续通过既有 Left、Right、Enter 与 Esc 键盘语义操作 effort

#### Scenario: fullscreen effort 轨道点击只预览
- **WHEN** fullscreen 后端 active command session 展示 `effort` surface 且用户 hover 或点击轨道/档位标签
- **THEN** 系统 SHALL 把预览档位移动到命中项
- **THEN** 系统 SHALL NOT 调用 `selectEffort`、关闭 session 或写入配置
- **THEN** 只有 Enter SHALL 提交当前预览档位
