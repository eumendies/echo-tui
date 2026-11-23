## MODIFIED Requirements

### Requirement: 查询 OpenCode Go 订阅用量
当活动 provider 的 baseURL 命中 OpenCode Go 服务(hostname 为 `opencode.ai` 且路径以 `/zen/go/` 或 `/inference/go/` 开头，覆盖 `opencode-go`、`opencode-go-responses`、`opencode-go-anthropic`、`opencode-go-gemini` 四个预设)时，系统 SHALL 使用活动 config 的 API key 以 Bearer 方式查询 `GET https://opencode.ai/zen/go/v1/usage`，并 SHALL 把响应归一化为 5 小时、每周、每月三个配额窗口的窗口名、状态、百分比与重置时间。查询与解析过程 MUST NOT 在错误信息中暴露 API key 或原始敏感响应。baseURL 未命中时系统 SHALL NOT 发起该请求。

#### Scenario: 成功查询三个配额窗口
- **WHEN** 活动 provider baseURL 命中 OpenCode Go 且 usage endpoint 返回有效数据
- **THEN** 系统 SHALL 使用 Bearer API key 发起请求
- **AND** 查询结果 SHALL 包含各窗口的窗口名、状态、百分比与重置时间
- **AND** 窗口顺序 SHALL 固定为 rolling、weekly、monthly，未知窗口键排在已知键之后

#### Scenario: 非 OpenCode Go provider 不发起用量请求
- **WHEN** 活动 provider baseURL 未命中 OpenCode Go
- **AND** 用户提交 `/status`
- **THEN** 系统 SHALL NOT 请求 usage endpoint
- **AND** status surface SHALL NOT 显示 OpenCode Go 用量区域

#### Scenario: 响应残缺时整块降级
- **WHEN** usage endpoint 返回非成功状态、响应不是有效 JSON，usage 对象缺失，或任一窗口缺少有效的 status、percent、resetsAt
- **THEN** 该用量查询 SHALL 判为不可用并向 status surface 提供经过脱敏的错误摘要
- **AND** 系统 SHALL NOT 追加 transcript error
- **AND** status surface SHALL 保留其余运行状态信息

#### Scenario: 百分比规范到闭区间
- **WHEN** 某窗口的 percent 数值超出 0 至 100 的范围
- **THEN** 系统 SHALL 把百分比规范到 0 至 100 的闭区间后再进入展示层
