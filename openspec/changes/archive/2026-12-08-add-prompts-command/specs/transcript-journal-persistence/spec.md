## ADDED Requirements

### Requirement: user record 的 promptInvocation metadata 参与恢复校验
系统 SHALL 在 journal replay 时校验 user record metadata 中的 `promptInvocation`：缺省时视为合法；存在时 SHALL 是包含非空字符串 `name` 的对象，`argumentsText` 存在时 SHALL 是字符串。形状非法时该 record SHALL 被判为无效，与其它非法 record 采用同一判定：session 视为不可恢复。合法的 `promptInvocation` SHALL 按原样保留在恢复出的 record 中，供 `/copy`、历史引用与后续会话恢复使用。

#### Scenario: 合法字段被保留
- **WHEN** journal 中某条 user record 的 `promptInvocation` 为 `{name: "pr-notes"}`
- **THEN** 恢复后的 record SHALL 仍带有该字段与取值

#### Scenario: 名字为空时不可恢复
- **WHEN** journal 中某条 user record 的 `promptInvocation` 为 `{name: ""}`
- **THEN** 该 session SHALL 被视为不可恢复
- **THEN** `/resume` SHALL NOT 列出该 session

#### Scenario: 缺少该字段的旧会话仍可恢复
- **WHEN** journal 中 user record 的 metadata 没有 `promptInvocation`
- **THEN** 恢复 SHALL 正常完成
- **THEN** 系统 SHALL NOT 为该 record 补写该字段
