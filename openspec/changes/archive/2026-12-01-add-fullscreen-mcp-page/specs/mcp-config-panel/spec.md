## MODIFIED Requirements

### Requirement: 运行事实与只读清单
server 视图 SHALL 展示该 server 的运行事实：声明的 capability（tools/resources/prompts）、三类条目计数、只读工具数与配置诊断。这些事实 SHALL 同时以 canonical 取值由 surface 携带（选中 server 的启停有效性、是否初始化、transport、三类计数、只读工具数、capabilities 与诊断），供任意呈现方式直接投影；surface 携带的是领域取值，SHALL NOT 包含运行态文案、能力名本地化或单位。`inventory` 视图 SHALL 只读呈现 tools（含只读标记与描述）、resources（uri、名称、mimeType，含 resource templates）与 prompts（命令名与参数签名）。清单数据 SHALL 来自 manager 的既有缓存，面板 SHALL NOT 为此发起新的 MCP 调用或连接；未初始化或配置无效的 server SHALL 只展示配置与诊断，清单入口 SHALL 以不可用状态呈现。追加运行事实摘要 SHALL NOT 改变条目集合、领域选中标识或按键语义。

#### Scenario: 展示运行事实
- **WHEN** 用户进入已初始化 server 的 server 视图
- **THEN** 面板 SHALL 展示 capability 与三类计数
- **THEN** 存在诊断时 SHALL 展示诊断摘要

#### Scenario: 运行事实随选中项一致
- **WHEN** 总览焦点落在某个 server 行上
- **THEN** surface SHALL 携带该 server 的运行事实摘要
- **THEN** 焦点落在全局开关或动作行时 SHALL 省略摘要，而不是沿用上一次选中的 server

#### Scenario: 浏览三类清单
- **WHEN** 用户在 inventory 视图查看 tools、resources 或 prompts
- **THEN** 面板 SHALL 分别呈现名称/只读标记/描述、uri/名称/mimeType（templates 另列）、命令名与参数签名
- **THEN** 面板 SHALL NOT 执行或触发任何 MCP 调用

#### Scenario: 无效 server 的清单不可用
- **WHEN** 某 server 配置无效或未初始化成功
- **THEN** 其 server 视图 SHALL 展示配置字段与诊断
- **THEN** 清单入口 SHALL 以不可用状态呈现而不是展示空清单
