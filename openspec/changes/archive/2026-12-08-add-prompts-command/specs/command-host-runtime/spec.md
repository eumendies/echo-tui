## ADDED Requirements

### Requirement: CommandHost 暴露预设提示词能力
系统 SHALL 通过 `CommandHost` 向 `/prompts` 与预设调用 handler 暴露受控的预设提示词能力。该能力 SHALL 支持列出预设、按名称保存（含改名）、按名称删除、列出 slash 补全描述符，以及把预设与参数组装成 `submit_user_message` 所需的文本、展示文本与 metadata。Handler SHALL 仅通过该能力访问预设存储，SHALL NOT 直接访问完整 `AppContext`、文件系统、renderer、terminal 或 agent 实例；存储路径与文件读写 SHALL 由端口装配层负责。

#### Scenario: handler 通过 host 读取与修改预设
- **WHEN** `/prompts` 需要展示、保存或删除预设
- **THEN** handler SHALL 调用 `CommandHost` 的预设能力
- **THEN** host SHALL 返回结构化的成功结果或可展示的中文失败原因

#### Scenario: 调用 handler 通过 host 组装消息
- **WHEN** 用户提交与已保存预设对应的 `/<name> [arguments]`
- **THEN** 调用 handler SHALL 通过 `CommandHost` 的预设能力取得正文、展示文本与 metadata
- **THEN** handler SHALL 返回 `submit_user_message` 结果并复用既有提交路径

#### Scenario: 默认命令集合注册预设命令
- **WHEN** 系统创建默认 slash command handlers
- **THEN** handlers SHALL 包含 `/prompts` 命令与预设调用 fallback
- **THEN** 预设调用 fallback SHALL 排在所有内置命令、内置 workflow 与 MCP prompt 命令之后、skill fallback 之前
