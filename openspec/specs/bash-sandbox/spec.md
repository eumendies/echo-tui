# bash-sandbox Specification

## Purpose
TBD - created by archiving change add-macos-bash-sandbox. Update Purpose after archive.
## Requirements
### Requirement: 沙箱配置解析与默认策略
系统 SHALL 在用户配置 `tools.sandbox` 中支持 `{ mode, network, extraWritablePaths }`:`mode` 取值 `off` | `read-only` | `workspace-write`,`network` 为布尔值,`extraWritablePaths` 为非空绝对路径字符串数组。默认配置 SHALL 为 `workspace-write` 且 `network: true`。结构或取值非法的配置 SHALL 以配置错误失败,SHALL NOT 静默回退为其他沙箱档位。配置缺失或 `mode: 'off'` 时系统 SHALL 不包装 bash 执行。

#### Scenario: 默认配置启用 workspace-write
- **WHEN** 用户配置未包含 `tools.sandbox` 节点
- **THEN** 解析后的工具配置 SHALL 等价于 `mode: 'workspace-write'`、`network: true`、`extraWritablePaths: []`

#### Scenario: 非法档位导致配置错误
- **WHEN** `tools.sandbox.mode` 不是三个合法档位之一
- **THEN** 配置解析 SHALL 抛出明确的配置错误
- **AND** 系统 SHALL NOT 以任何其他档位继续运行

#### Scenario: 显式关闭沙箱
- **WHEN** `tools.sandbox.mode` 为 `off`
- **THEN** bash 工具执行 SHALL 不经过任何沙箱包装
- **AND** 执行行为 SHALL 与未引入沙箱机制前一致

### Requirement: 沙箱 provider 抽象与平台解析
系统 SHALL 通过 provider-neutral 的沙箱协议(`SandboxPolicy` 与 `SandboxProvider`)描述沙箱策略与执行包装,平台差异 SHALL 全部收敛在 provider 实现内。系统 SHALL 按运行平台解析 provider:macOS 解析为 Seatbelt 实现,Linux 解析为 bubblewrap 实现,其他平台解析为无 provider。provider 实现在其依赖的沙箱工具不可用时 SHALL 报告不可用,调用方 SHALL 按无沙箱方式执行命令。新增平台沙箱 SHALL 只需要新增 provider 实现,SHALL NOT 要求修改 bash 执行链路。

#### Scenario: macOS 解析出 Seatbelt provider
- **WHEN** 运行平台为 darwin 且 `/usr/bin/sandbox-exec` 存在
- **THEN** 平台解析 SHALL 返回 macOS Seatbelt provider
- **AND** provider SHALL 能为给定策略生成完整沙箱 spawn argv

#### Scenario: Linux 解析出 bubblewrap provider
- **WHEN** 运行平台为 linux 且 bubblewrap 二进制可发现
- **THEN** 平台解析 SHALL 返回 Linux bubblewrap provider
- **AND** provider SHALL 能为给定策略生成完整沙箱 spawn argv

#### Scenario: 非 macOS/Linux 平台不启用沙箱
- **WHEN** 运行平台既不是 darwin 也不是 linux
- **THEN** 平台解析 SHALL 返回无 provider
- **AND** bash 工具执行 SHALL 不经过沙箱包装

#### Scenario: sandbox-exec 缺失时报告不可用
- **WHEN** 运行平台为 darwin 但 `/usr/bin/sandbox-exec` 不存在
- **THEN** provider SHALL 报告不可用
- **AND** bash 工具执行 SHALL 按无沙箱方式继续
- **AND** 该不可用状态 SHALL 通过 `/status` 可见,SHALL NOT 静默

### Requirement: macOS Seatbelt 沙箱执行包装
在 darwin 且沙箱配置启用时,系统 SHALL 以 `/usr/bin/sandbox-exec -p <profile> <shell> -lc <command>` 执行 `run_bash_command` 的命令;profile SHALL 由 `deny default` 加定向 allow 规则生成,并将策略中的可写路径按 realpath 归一化后写入规则。沙箱包装 SHALL NOT 改变既有 bash 执行语义:timeout、Esc 中断、进程组终止、stdout/stderr 捕获、截断与 offload SHALL 保持既有行为。

#### Scenario: workspace-write 下写工作区成功
- **WHEN** 沙箱为 `workspace-write` 档且命令在工作区内创建或修改文件
- **THEN** 命令 SHALL 正常完成并以零退出码结束

#### Scenario: workspace-write 下写工作区外被拒绝
- **WHEN** 沙箱为 `workspace-write` 档且命令尝试写工作区与可写集之外的路径,例如 `$HOME` 下的新文件
- **THEN** 该写操作 SHALL 被沙箱拒绝
- **AND** 命令 SHALL 以非零退出码或失败信号结束
- **AND** tool result SHALL 保持既有失败语义并包含命令输出

#### Scenario: read-only 档仅允许临时目录写入
- **WHEN** 沙箱为 `read-only` 档
- **THEN** 命令 SHALL 可以写进程临时目录与 `/private/tmp`
- **AND** 命令 SHALL NOT 能写当前工作区

#### Scenario: 沙箱内命令的中断语义不变
- **WHEN** 沙箱内命令运行中用户按 Esc 或触发 timeout
- **THEN** runner SHALL 按既有语义终止整个进程组
- **AND** 命令 SHALL 结束并生成与未沙箱执行一致的 result 结构

### Requirement: 沙箱可写与网络边界
沙箱策略 SHALL 定义可写集合与网络开关。默认可写集合 SHALL 包含:realpath 后的当前工作区（worktree Worker 使用完整 worktreeRoot，而不是映射后的子目录 cwd）、realpath 后的进程 TMPDIR、平台临时目录(macOS 为 `/private/tmp`,Linux 为 `/tmp`)、`~/.echo/agent-memory`、`/dev/null`,以及 `extraWritablePaths` 中每个 realpath 后的目录。文件读取 SHALL 全盘放行。`read-only` 档 SHALL 从可写集合中移除当前工作区且 SHALL 恒定禁网。`workspace-write` 档的网络行为 SHALL 由 `network` 配置决定,关闭时 SHALL 禁止网络访问。

#### Scenario: 追加可写目录生效
- **WHEN** `extraWritablePaths` 包含一个绝对目录且命令写该目录
- **THEN** 写操作 SHALL 成功

#### Scenario: 符号链接路径归一化
- **WHEN** 可写路径经过 symlink 解析后指向真实路径,例如 macOS 的 `/tmp` 解析为 `/private/tmp`
- **THEN** 沙箱参数 SHALL 使用归一化后的真实路径
- **AND** 通过原路径访问的写操作 SHALL 仍被放行

#### Scenario: 内置 agent memory 脚本可写入
- **WHEN** 沙箱为默认 `workspace-write` 档且 agent 执行内置 agent-memory 脚本
- **THEN** 对 `~/.echo/agent-memory` 的写入 SHALL 成功

#### Scenario: read-only 档恒定禁网
- **WHEN** 沙箱为 `read-only` 档且无论 `network` 配置取值
- **THEN** 命令的网络访问 SHALL 被拒绝

#### Scenario: workspace-write 关闭网络
- **WHEN** 沙箱为 `workspace-write` 档且 `network` 为 `false`
- **THEN** 命令的网络访问 SHALL 被拒绝

#### Scenario: Worker 子目录 cwd 不缩小完整工作区根
- **WHEN** worktree Worker 从仓库子目录执行 Bash 且生效档位是 workspace-write
- **THEN** 默认 workspace 可写根 SHALL 是该 Worker 的完整 worktreeRoot
- **THEN** 父工作区、兄弟 worktree、私有 gitDir 与 common-dir SHALL NOT 因此自动加入额外可写集合

### Requirement: headless full-access 沙箱豁免
系统 SHALL 把运行执行模式穿线到工具装配层。当运行执行模式为 headless 且审批政策为 `full-access` 时,系统 SHALL 强制关闭沙箱包装;headless 且审批政策为 `deny` 时,沙箱 SHALL 按用户配置生效;interactive 运行 SHALL 按用户配置生效。

#### Scenario: full-access 单轮运行不包装沙箱
- **WHEN** 用户运行 `echo-tui --once --full-access` 且配置启用沙箱
- **THEN** 本次运行的 `run_bash_command` SHALL 不经过沙箱包装

#### Scenario: 默认 deny 单轮运行照常包装
- **WHEN** 用户运行不带 `--full-access` 的 `echo-tui --once` 且配置启用沙箱
- **THEN** 本次运行的 `run_bash_command` SHALL 经过沙箱包装

### Requirement: 沙箱作用范围与审批正交
沙箱包装 SHALL 仅作用于 agent 发起的 `run_bash_command` 工具执行。用户 shell 模式、lifecycle hooks、MCP server 进程与 Node 侧内置工具 SHALL NOT 被包装。对 default 工具策略且不处于 plan interaction mode 的运行,沙箱启用与否 SHALL NOT 改变风险分类、审批 surface 与会话授权语义;已获批准的命令 SHALL 在其运行的沙箱边界内执行。对声明 readonly 工具策略的运行,以及处于 plan interaction mode 的 default 工具策略运行,当生效沙箱可用且档位为 `read-only` 时,`run_bash_command` SHALL 直接进入执行链路,SHALL NOT 再经过文本只读白名单或人工审批,副作用由内核沙箱边界约束;沙箱未生效或档位不是 `read-only` 时 SHALL 回退严格只读白名单,readonly 运行保持既有 fail-closed 语义,plan 运行 SHALL 拒绝白名单外命令且 SHALL NOT 打开 approval surface。

#### Scenario: shell 模式命令不包装沙箱
- **WHEN** 用户在 `/mode shell` 或 `/mode shell-local` 下提交命令
- **THEN** 该命令 SHALL 不经过沙箱包装执行

#### Scenario: 默认运行的高风险命令仍走审批
- **WHEN** default 工具策略且不处于 plan interaction mode 的运行中沙箱生效,且 agent 请求命中高风险模式的 bash 命令
- **THEN** 系统 SHALL 按既有审批流程请求用户批准
- **AND** 批准后命令 SHALL 在沙箱边界内执行

#### Scenario: 只读运行的 bash 由内核边界兜底
- **WHEN** 运行声明 readonly 工具策略且生效沙箱为可用 `read-only` 档
- **AND** agent 请求任意 `run_bash_command`,包括普通分类会要求审批的命令
- **THEN** 系统 SHALL NOT 打开 approval surface 或调用自动审批模型
- **AND** 命令 SHALL 在沙箱边界内直接执行

#### Scenario: 只读运行在沙箱未生效时回退白名单
- **WHEN** 运行声明 readonly 工具策略但生效沙箱不可用,或档位不是 `read-only`
- **AND** agent 请求未命中严格只读 allowlist 的 bash 命令
- **THEN** 系统 SHALL 拒绝该命令且 SHALL NOT 打开 approval surface

#### Scenario: plan 运行的 bash 由内核边界兜底
- **WHEN** plan interaction mode 的 default 工具策略运行中生效沙箱为可用 `read-only` 档
- **AND** agent 请求任意 `run_bash_command`,包括严格只读白名单之外的命令
- **THEN** 系统 SHALL NOT 打开 approval surface 或调用自动审批模型
- **AND** 命令 SHALL 在沙箱边界内直接执行

#### Scenario: plan 运行在沙箱未生效时回退白名单
- **WHEN** plan interaction mode 的 default 工具策略运行中生效沙箱不可用,或档位不是 `read-only`
- **AND** agent 请求未命中严格只读 allowlist 的 bash 命令
- **THEN** 系统 SHALL 拒绝该命令且 SHALL NOT 打开 approval surface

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

### Requirement: Linux bubblewrap 沙箱执行包装
在 linux 且沙箱配置启用时,系统 SHALL 以 bubblewrap 参数集包装 `<shell> -lc <command>` 执行 `run_bash_command` 的命令。参数 SHALL 按"先全局只读、后定向放行"的顺序组织(bwrap 的文件系统选项按命令行顺序生效):`--ro-bind / /` SHALL 先于设备与临时文件系统挂载,依次为全局只读绑定 `--ro-bind / /`、最小设备集 `--dev /dev`(含 `/dev/null`,不绑定宿主全量 `/dev`)、`--proc /proc`、`--tmpfs /tmp`、`--tmpfs /dev/shm`,再按策略追加仅 `workspace-write` 档的可写 bind(当前工作区、`~/.echo/agent-memory`、`extraWritablePaths` 逐条)以及禁网参数 `--unshare-net`(策略禁网时)。进程 TMPDIR 不在 `/tmp` 下时 SHALL 补充对应 bind,位于 `/tmp` 下时由 tmpfs 覆盖。可写路径 SHALL 按 realpath 归一化,不存在的目录 SHALL 保留原路径。沙箱包装 SHALL NOT 改变既有 bash 执行语义:timeout、Esc 中断、进程组终止、stdout/stderr 捕获、截断与 offload SHALL 保持既有行为。

#### Scenario: /dev 与 /proc 不被全盘只读绑定覆盖
- **WHEN** 沙箱 argv 以 `--ro-bind / /` 在前、`--dev`/`--proc`/tmpfs 挂载在后的顺序组织
- **THEN** 沙箱内 `/dev` SHALL 是新的最小设备集且 `/dev/null` 可写
- **AND** `/proc` SHALL 是新挂载的 procfs

#### Scenario: workspace-write 下写工作区成功
- **WHEN** 沙箱为 `workspace-write` 档且命令在工作区内创建或修改文件
- **THEN** 命令 SHALL 正常完成并以零退出码结束

#### Scenario: workspace-write 下写工作区外被拒绝
- **WHEN** 沙箱为 `workspace-write` 档且命令尝试写可写集之外的路径,例如 `$HOME` 下的新文件
- **THEN** 该写操作 SHALL 被沙箱拒绝
- **AND** 命令 SHALL 以非零退出码或失败信号结束
- **AND** tool result SHALL 保持既有失败语义并包含命令输出

#### Scenario: read-only 档仅允许临时目录写入
- **WHEN** 沙箱为 `read-only` 档
- **THEN** 命令 SHALL 可以写进程临时目录与 `/tmp`
- **AND** 命令 SHALL NOT 能写当前工作区

#### Scenario: 禁网时命令网络访问被拒
- **WHEN** 策略要求禁网且命令尝试建立网络连接
- **THEN** provider SHALL 在包装参数中包含网络隔离参数
- **AND** 命令的网络访问 SHALL 失败

#### Scenario: 沙箱内命令的中断语义不变
- **WHEN** 沙箱内命令运行中用户按 Esc 或触发 timeout
- **THEN** runner SHALL 按既有语义终止整个进程组
- **AND** 命令 SHALL 结束并生成与未沙箱执行一致的 result 结构

### Requirement: Linux bubblewrap 可用性探测
系统 SHALL 对 Linux 沙箱进行两级可用性探测:先发现 bubblewrap 二进制(优先 `/usr/bin/bwrap`,再按 `PATH` 顺序扫描),再通过试运行探测沙箱能否在当前环境实际建立;试运行成功结果 SHALL 缓存,SHALL NOT 在每条命令路径上重复探测。二进制缺失或试运行失败(包括发行版 AppArmor user namespace 限制、容器内 seccomp 阻断等)SHALL 报告不可用,执行链路 SHALL 按无沙箱方式继续,`/status` SHALL 展示标识 Linux 实现的降级原因且 SHALL NOT 静默。

#### Scenario: 二进制存在且试运行成功
- **WHEN** bubblewrap 二进制可发现且试运行命令成功
- **THEN** provider SHALL 报告可用
- **AND** bash 命令 SHALL 经 bubblewrap 包装执行

#### Scenario: 试运行失败时显式降级
- **WHEN** bubblewrap 二进制存在但试运行失败,例如 Ubuntu 24.04 AppArmor 限制导致 user namespace 创建被拒
- **THEN** provider SHALL 报告不可用
- **AND** bash 工具执行 SHALL 按无沙箱方式继续
- **AND** `/status` SHALL 展示该降级及原因,SHALL NOT 静默

#### Scenario: 二进制缺失时显式降级
- **WHEN** 运行平台为 linux 但 bubblewrap 二进制不可发现
- **THEN** provider SHALL 报告不可用
- **AND** bash 工具执行 SHALL 按无沙箱方式继续
- **AND** `/status` SHALL 展示该降级及原因,SHALL NOT 静默

#### Scenario: 试运行结果缓存
- **WHEN** 同一 provider 实例内已有一条命令成功完成试运行探测
- **THEN** 后续命令执行 SHALL 复用该探测结果
- **AND** SHALL NOT 为每条命令重复执行试运行

### Requirement: macOS Seatbelt 可用性探测
系统 SHALL 对 macOS 沙箱进行两级可用性探测:先检查 `/usr/bin/sandbox-exec` 是否存在,再以最小 profile 试运行探测当前环境能否实际应用 seatbelt(嵌套在另一个 seatbelt 沙箱内时内核会拒绝应用);试运行成功结果 SHALL 缓存在 provider 实例内,SHALL NOT 在每条命令路径上重复探测。二进制缺失或试运行失败 SHALL 报告不可用,执行链路 SHALL 按无沙箱方式继续,`/status` SHALL 区分展示"二进制缺失"与"试运行失败"两类降级原因且 SHALL NOT 静默。

#### Scenario: 二进制存在且试运行成功
- **WHEN** `/usr/bin/sandbox-exec` 存在且最小 profile 试运行成功
- **THEN** provider SHALL 报告可用
- **AND** bash 命令 SHALL 经 Seatbelt profile 包装执行

#### Scenario: 试运行失败时按无沙箱降级
- **WHEN** `/usr/bin/sandbox-exec` 存在但试运行失败,例如进程嵌套在另一个 seatbelt 沙箱内
- **THEN** provider SHALL 报告不可用且 `wrapCommand` SHALL 返回 null
- **AND** bash 工具执行 SHALL 按无沙箱方式继续,SHALL NOT 因 `sandbox_apply` 被拒而逐条失败
- **AND** `/status` SHALL 展示试运行失败的降级原因,SHALL NOT 展示为可用

#### Scenario: 试运行结果缓存
- **WHEN** 同一 provider 实例内已完成一次试运行探测
- **THEN** 后续可用性判定与命令包装 SHALL 复用该探测结果
- **AND** SHALL NOT 为每条命令重复执行试运行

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

### Requirement: Worktree Worker 不自动扩展 Git 元数据写权限
系统 SHALL 分别识别 worktreeRoot、该 worktree 的私有 gitDir 与共享 gitCommonDir；工作区授权 SHALL NOT 被解释为自动授予私有 index/HEAD 或共享 objects/refs/config 的写权限。位于既有可写集合之外的 Git 元数据写入 SHALL 被生效沙箱拒绝，Bash 审批 SHALL NOT 隐式扩大该集合。平台临时目录、agent-memory、显式 extraWritablePaths、沙箱关闭/不可用和 full-access SHALL 保持真实既有语义，系统 SHALL NOT 在这些规则已覆盖元数据时声称绝对只读。系统 SHALL NOT 新增“仅供 Git 内部”的路径授权或任意 shell 命令绕过通道。

只读 Git 检查 SHALL 关闭可选锁写，例如使用 GIT_OPTIONAL_LOCKS=0，使默认无钩子等额外行为的 status/diff 不依赖刷新 index；Worker 正常任务 SHALL 不要求暂存或提交。参数受控的宿主工作区创建/清理 SHALL 与 Worker Bash 分开，仅针对已核验的受管身份执行。成果判定 SHALL 不依赖 git add/commit 或向共享对象库写入。

#### Scenario: 元数据在沙箱可写集合之外
- **WHEN** Worker 执行需要写私有 index 或共享 objects/refs 的命令，且相关真实路径不在既有可写集合中
- **THEN** 生效沙箱 SHALL 拒绝相应写入并通过原工具失败语义报告
- **THEN** 系统 SHALL NOT 因该命令已批准而改为无沙箱重跑或自动放行 common-dir

#### Scenario: 不修改 index 也能检查工作区
- **WHEN** Worker 在默认 Git 环境下对自己的工作区执行只读 status/diff，且 Git 元数据不具备写授权
- **THEN** 关闭可选锁后的检查 SHALL 能读取状态而不要求刷新私有 index
- **THEN** 系统 SHALL NOT 为使检查成功而扩大元数据写权限

#### Scenario: 显式授权和 full-access 不被虚报为只读
- **WHEN** 用户额外可写路径或既有临时目录规则覆盖了 Git 元数据，或运行实际未启用沙箱
- **THEN** 系统 SHALL 如实说明真实写入边界，SHALL NOT 声称所有元数据写入必定被阻止
- **THEN** 系统 SHALL 仍不自动暂存、提交、合并或推送

#### Scenario: 宿主生命周期不是任意 Git 代理
- **WHEN** 系统创建或移除受管 worktree
- **THEN** 宿主 SHALL 仅使用系统生成的参数、固定基线与经过归属验证的目标
- **THEN** 任意 Worker Bash SHALL NOT 通过这个生命周期入口执行额外 Git 命令或扩展权限

