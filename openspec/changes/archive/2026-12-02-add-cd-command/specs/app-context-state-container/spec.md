## ADDED Requirements

### Requirement: 运行期可切换的会话工作目录
`AppContext` SHALL 对外提供当前工作目录的切换事务，使会话工作目录在 `createApp` 之后仍可变更。切换事务 SHALL 依次完成：解析并校验目标目录、迁移当前会话的持久化状态、切换工作目录、按新目录重建会话关联状态与界面。事务在迁移提交点之前失败时 SHALL NOT 让工作目录切换生效。

`AppContext` 及其派生的 cwd 消费者 SHALL 在切换后读取到新目录；启动期创建且语义上属于进程的诊断上下文（例如调试日志归属）SHALL 保持启动目录不变。

#### Scenario: 切换后派生状态跟随
- **GIVEN** `AppContext` 已执行一次成功的工作目录切换
- **WHEN** 任意按 cwd 派生的消费者下一次读取工作目录
- **THEN** 该消费者 SHALL 得到新目录
- **THEN** 依赖切换前目录的会话关联状态 SHALL 已按新目录重建

#### Scenario: 迁移失败不切换目录
- **WHEN** 切换事务在持久化迁移阶段失败
- **THEN** `AppContext` 报告的当前工作目录 SHALL 保持切换前的值
- **THEN** 当前会话与其持久化状态 SHALL 保持可继续使用

#### Scenario: 切换后清理瞬时上下文状态
- **WHEN** 切换事务成功
- **THEN** 依赖旧目录的 transient provider context usage SHALL 被清空
- **THEN** 在完成新目录下的真实 provider request 前，状态行与 `/context` SHALL NOT 展示旧目录的 usage

### Requirement: 切换事务可复用会话恢复路径
工作目录切换事务 SHALL 在切换目录后复用既有的会话恢复路径重建 transcript、change history、model/effort 与工具授权，而不是另建一条只更新指针的快捷路径。恢复路径 SHALL 在切换后的目录中解析 sidecar 位置。

#### Scenario: 切换后模型与授权从新目录恢复
- **GIVEN** 会话的 model/effort 与工具授权 sidecar 已随会话迁移到目标目录
- **WHEN** 切换事务完成
- **THEN** 当前 model/effort SHALL 来自目标目录中的 settings sidecar
- **THEN** 会话级工具授权 SHALL 来自目标目录中的 approvals sidecar

#### Scenario: 切换后整屏重建
- **WHEN** 切换事务成功
- **THEN** 系统 SHALL 执行一次整屏重建，使 banner 目录段与 transcript 按新目录呈现
