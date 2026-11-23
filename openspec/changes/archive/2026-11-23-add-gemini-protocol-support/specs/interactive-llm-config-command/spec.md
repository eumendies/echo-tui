## MODIFIED Requirements

### Requirement: Provider preset catalog
系统 SHALL 提供 provider preset catalog，将用户可见 provider 类型映射为后台运行时协议配置。配置面板 SHALL 让用户选择 provider preset，不得要求或展示 `agentType` 字段。catalog SHALL 至少包含 OpenAI Responses API、OpenAI Chat Compatible API、Anthropic Compatible API、Gemini Compatible API、Xiaomi Mimo Token Plan 以及 OpenCode Go 系列（含 `opencode-go`、`opencode-go-responses`、`opencode-go-anthropic`、`opencode-go-gemini`）preset；后续预定义 provider SHALL 能通过新增 preset 元数据复用已有 agent adapter。

#### Scenario: 首版与扩展 provider 类型
- **WHEN** 用户新增 provider 并打开 provider 类型选择
- **THEN** 配置面板 SHALL 提供 OpenAI Responses API、OpenAI Chat Compatible API、Anthropic Compatible API、Gemini Compatible API、OpenCode Go 系列和 Xiaomi Mimo Token Plan 等选项
- **THEN** 每个选项 SHALL 显示用户可理解的名称和说明，而不是显示 `agentType`

#### Scenario: 后台解析 agent type
- **WHEN** 用户保存使用某个 preset 的 provider
- **THEN** 系统 SHALL 根据 preset catalog 决定运行时 `agentType`
- **THEN** 用户输入或配置面板 SHALL NOT 直接提供 `agentType`

#### Scenario: 预定义 provider 使用固定协议参数
- **WHEN** catalog 中存在 Xiaomi Mimo Token Plan 或 `opencode-go-gemini` 这类预定义 provider preset，且该 preset 定义固定 `baseURL`、headers、`sessionHeader` 或对应 `agentType`
- **THEN** 配置面板 SHALL 只要求用户填写该 preset 需要的用户字段，例如 API key 和模型
- **THEN** 保存和运行时解析 SHALL 使用 catalog 中的固定协议参数

#### Scenario: Base URL 根据 preset 控制展示
- **WHEN** provider preset 将 Base URL 标记为 hidden、optional、required 或 fixed
- **THEN** 配置面板 SHALL 分别隐藏、允许编辑、要求填写或只读展示 Base URL
- **THEN** 保存时 SHALL 按 preset 规则写入或省略 provider profile 的 `baseURL`

#### Scenario: 切换 preset 同步 preset 默认字段
- **WHEN** 用户在 provider 详情页切换 provider preset
- **THEN** 配置面板 SHALL 将 provider 名称更新为新 preset 名称
- **THEN** 配置面板 SHALL 将模型列表替换为新 preset 的建议模型；若新 preset 没有建议模型，则 SHALL 清空旧模型列表

### Requirement: Provider 模型枚举
配置面板 SHALL 在 provider 详情页的显式 `+ add model` 选项下方提供显式 `list models` 选项。用户激活该选项时，系统 SHALL 使用当前 provider 草稿的 preset、API key、Base URL 和隐藏 headers 调用该 provider 对应的模型枚举接口，并在 `/config` command surface 内展示可选模型列表。该流程 SHALL NOT 写入 transcript、启动 agent loop、进入 tool approval flow 或保存配置文件。

#### Scenario: 从远端模型列表添加模型
- **WHEN** 用户在 provider 详情页已提交有效 API key，并激活 `list models`
- **AND** provider preset 支持模型枚举且厂商接口返回一个或多个模型 id
- **THEN** 系统 SHALL 在 `/config` 面板内展示远端模型列表
- **AND** 用户选择某个模型 id 后，系统 SHALL 将该模型加入当前 provider 草稿或聚焦已有同名模型
- **AND** 系统 SHALL 返回 provider 详情页且不写入 `~/.echo/config.json`

#### Scenario: 模型枚举使用当前草稿连接参数
- **WHEN** 用户在 provider 详情页修改并提交 API key 或 Base URL 后激活 `list models`
- **THEN** 系统 SHALL 使用当前 command session 草稿中的连接参数发起请求
- **AND** fixed Base URL preset SHALL 使用 preset catalog 中的固定 Base URL，而不是用户草稿中的 Base URL
- **AND** 系统 SHALL 合并 preset headers 和现有 provider profile 中隐藏保留的字符串 headers

#### Scenario: Gemini 与 OpenCode Go Gemini 模型枚举
- **WHEN** 用户在 `gemini-compatible-api` provider 详情页激活 `list models`
- **THEN** 系统 SHALL 调用 `<baseURL>/models`（缺省 `https://generativelanguage.googleapis.com/v1beta/models`），剥离模型名的 `models/` 前缀并在存在 `supportedGenerationMethods` 时过滤出支持 `generateContent` 的模型
- **WHEN** 用户在 `opencode-go-gemini` provider 详情页激活 `list models`
- **THEN** 系统 SHALL 调用 `https://opencode.ai/inference/go/v1/models` 并筛选支持 `generate-content` 的 Gemini 模型（如 `gemini-4-argon`）

#### Scenario: 模型枚举加载状态
- **WHEN** 用户激活 `list models` 且请求尚未完成
- **THEN** 配置面板 SHALL 显示模型枚举 loading 状态
- **AND** footer SHALL 在请求完成后自动重绘为结果、空列表或错误状态

#### Scenario: Provider 不支持模型枚举
- **WHEN** 用户激活 `list models` 且当前 provider 协议不支持模型枚举
- **THEN** 配置面板 SHALL 显示可理解的 unsupported 提示
- **AND** 用户 SHALL 仍可通过 `+ add model` 手动新增模型 API id

#### Scenario: 模型枚举失败时保护敏感信息
- **WHEN** 模型枚举请求因鉴权、网络或 provider 响应错误失败
- **THEN** 配置面板 SHALL 显示脱敏后的错误信息
- **AND** 错误信息 SHALL NOT 包含 API key、Bearer token、Authorization header、x-api-key 或隐藏 headers 的值
- **AND** 系统 SHALL 保留当前 provider 草稿并允许用户继续编辑或手动添加模型
