
## MODIFIED Requirements

### Requirement: 运行级只读沙箱收紧
系统 SHALL 支持把已启用沙箱按单次运行收紧为 `read-only`。收紧来源 SHALL 包括运行显式声明,以及 plan interaction mode 的自动派生:处于 plan interaction mode 且工具策略为 default 的运行 SHALL 自动派生 `read-only` 收紧,使其 bash 边界由内核兜底。内置只读 agent workflow 与 BTW 旁路会话 SHALL 在各自运行上显式声明该收紧,使只读运行的 bash 边界不再唯一依赖文本白名单。收紧 SHALL 仅对配置档位非 `off` 且未被 headless `full-access` 豁免的运行生效,生效档位 SHALL 恒为禁网的 `read-only`;配置为 `off` 时 SHALL 保持显式关闭。运行级收紧 SHALL 由该运行的委派子 Agent 继承,作为子运行 bash 包装的同一收紧;子运行的 Bash 分类与审批策略 SHALL 保持其执行策略的既有语义。运行级收紧 SHALL 与执行包装和 transient 注记使用同一份解析结果;由 plan interaction mode 派生的收紧 SHALL 同时反映在 `/status`。声明该收紧的运行 SHALL 能以同一份解析结果观测自身 bash 的真实边界与降级原因。

#### Scenario: workspace-write 配置被收紧为 read-only
- **WHEN** 用户配置档位为 `workspace-write` 且运行声明只读收紧
- **THEN** 该次运行的生效档位 SHALL 为 `read-only` 且网络关闭
- **AND** 命令 SHALL NOT 能写当前工作区

#### Scenario: plan 运行自动收紧为 read-only
- **WHEN** interaction mode 为 plan 的运行使用 default 工具策略,且用户配置档位为 `workspace-write`
- **THEN** 该次运行的生效档位 SHALL 为 `read-only` 且网络关闭
- **AND** 命令 SHALL NOT 能写当前工作区

#### Scenario: BTW 的只读收紧来自自身声明
- **WHEN** BTW 旁路会话启动 side run
- **THEN** 该次运行 SHALL 显式声明 `read-only` 收紧,与当前 interaction mode 无关
- **AND** 在 normal 与 plan interaction mode 下 SHALL 得到同一生效档位
- **AND** 工具策略为 readonly 本身 SHALL NOT 隐式产生该收紧

#### Scenario: 子运行继承运行级收紧
- **WHEN** 运行声明只读收紧或由 plan interaction mode 自动派生收紧
- **AND** 该运行委派子 Agent
- **THEN** 子运行的 bash 包装 SHALL 使用同一 `read-only` 收紧
- **THEN** 子运行的 Bash 分类与审批策略 SHALL 保持其执行策略（general 或 readonly）的既有语义

#### Scenario: 显式 off 不被收紧启用
- **WHEN** 用户配置档位为 `off` 且运行声明只读收紧或由 plan interaction mode 自动派生
- **THEN** 该次运行 SHALL NOT 启用沙箱包装

#### Scenario: full-access 豁免优先
- **WHEN** headless `full-access` 运行声明只读收紧或由 plan interaction mode 自动派生
- **THEN** 该次运行 SHALL NOT 启用沙箱包装

### Requirement: 沙箱状态可观测与模型提示
当沙箱配置为非 `off` 档时,系统 SHALL 在 system prompt 的 runtime environment 段追加一条沙箱边界说明,该说明 SHALL 只描述用户配置档位与执行模式豁免,SHALL NOT 随运行级 `read-only` 收紧变化,SHALL NOT 成为 transcript 记录。该基线说明 SHALL 让同一配置下的 normal、plan 与 BTW 运行共享逐字相同的 system prompt。

当运行级收紧后的生效档位与基线不同时,系统 SHALL 在 provider 请求末尾的 runtime context suffix 中追加一条覆盖说明,明确写出本次运行的真实可写与网络边界,并 SHALL 说明 system prompt 描述的是配置默认值而非本次运行。该覆盖说明 SHALL 与同一请求已有的 runtime context 内容合并为同一条自动生成记录,SHALL NOT 进入 system prompt,SHALL NOT 成为 transcript 记录。生效档位与基线相同时 SHALL NOT 追加覆盖说明。

沙箱当前生效档位、网络状态与实现标识 SHALL 可通过 `/status` 观测;provider 不可用导致的降级 SHALL NOT 静默。

#### Scenario: system prompt 包含配置档位基线
- **WHEN** 沙箱配置为 `workspace-write` 且 provider 可用
- **THEN** system prompt 的 runtime environment 段 SHALL 包含配置档位的写边界与网络状态说明
- **AND** transcript 记录 SHALL NOT 新增该说明

#### Scenario: 运行级收紧不改变 system prompt
- **WHEN** 同一 model、配置、指令链与 skill 目录下分别构造 normal 运行与声明 `read-only` 收紧的运行
- **THEN** 两次请求的 system prompt 文本 SHALL 完全相同
- **THEN** 收紧运行 SHALL 只在 runtime context suffix 中追加覆盖说明

#### Scenario: 生效档位与基线相同时不追加覆盖
- **WHEN** 用户配置档位本身就是 `read-only`
- **AND** 运行声明 `read-only` 收紧或处于 plan interaction mode
- **THEN** provider 请求 SHALL NOT 追加沙箱覆盖说明
- **THEN** 请求结构与未引入覆盖机制时一致

#### Scenario: 覆盖说明与 open todo 合并
- **WHEN** 运行级收紧生效且当前存在 open todo items
- **THEN** provider 请求 SHALL 只包含一条 runtime context suffix 记录
- **THEN** 该记录 SHALL 同时包含沙箱覆盖说明与 open todo 状态

#### Scenario: 沙箱降级不静默
- **WHEN** 沙箱配置启用但 provider 不可用
- **THEN** `/status` SHALL 展示沙箱不可用状态

#### Scenario: plan mode 的沙箱状态反映运行级收紧
- **WHEN** interaction mode 为 plan 且用户配置档位为 `workspace-write`、provider 可用
- **THEN** runtime context suffix 的覆盖说明 SHALL 描述只读工作区与禁网边界
- **AND** system prompt SHALL 继续描述配置档位基线
- **AND** `/status` 沙箱行 SHALL 显示 `read-only` 与网络关闭
