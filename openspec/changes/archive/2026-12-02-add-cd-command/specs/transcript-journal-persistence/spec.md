## ADDED Requirements

### Requirement: 跨项目分区迁移持久化 session
系统 SHALL 提供仅供应用层调用的 session 迁移操作，把当前 cwd 中一个已验证的持久化 session 搬到目标 cwd 的项目分区。该操作 SHALL 只接受由会话列表或当前 session 指针给出的 session id，SHALL NOT 根据用户输入的任意路径移动文件，并 SHALL 在搬迁前验证源 journal 存在且首行 `session_start` 的 `cwd` 与源 cwd 一致。

迁移 SHALL 只改写 journal 首行 `session_start` 的 `cwd` 字段以表达新的分区归属，其余行的字节内容 SHALL 原样保留；records 内的历史事实字段（例如 subagent 运行记录的工作目录与项目归属）SHALL NOT 被改写。迁移 SHALL 先在原路径原子改写首行，再用一次 rename 把 journal 搬到目标分区：所有项目分区共用一个根目录，同一文件系统内的 rename 使「源消失 + 目标出现」成为不可分割的一步，不允许两个分区同时可见该 journal。目标路径已存在时该操作 SHALL 失败而不是覆盖。搬迁失败时 SHALL 把首行改回原 cwd，使源分区仍能正常加载该会话；若连改回也失败，操作 SHALL 以专门的原因上报，不得静默。

迁移成功的提交点 SHALL 是目标 journal 已可加载且源 journal 已移除。目标分区的轻量 session index SHALL 尽力同步该会话摘要，源分区的 index SHALL 移除该条目；index 写入失败 SHALL NOT 回滚已提交的 journal 迁移，后续枚举 SHALL 能通过 journal 集合重建。

#### Scenario: 成功迁移一个 journal
- **GIVEN** 源 cwd 中存在有效 journal，其首行声明的 cwd 等于源 cwd
- **WHEN** 应用层请求把该 session 迁移到目标 cwd
- **THEN** 目标分区 SHALL 出现同名 `.jsonl` journal
- **THEN** 该 journal 首行的 cwd SHALL 等于目标 cwd
- **THEN** 其余行 SHALL 与源文件逐字节一致
- **THEN** 源 journal SHALL 已被移除
- **THEN** 在目标 cwd 中加载该 session SHALL 成功

#### Scenario: 迁移后历史事实不被改写
- **GIVEN** 待迁移 journal 中包含记录子运行工作目录与项目归属的 subagent record
- **WHEN** 迁移成功
- **THEN** 这些 record 中的工作目录与项目归属字段 SHALL 保持迁移前的值

#### Scenario: 源 journal 不存在或身份不匹配
- **WHEN** 源 cwd 中没有该 session 的 journal，或首行 cwd 与源 cwd 不一致
- **THEN** 系统 SHALL 返回不成功的受控结果
- **THEN** 系统 SHALL NOT 创建、覆盖或删除目标分区的任何文件

#### Scenario: 目标分区已存在同名 session
- **WHEN** 目标分区已存在同名 `.jsonl` journal
- **THEN** 系统 SHALL 返回冲突结果
- **THEN** 系统 SHALL NOT 覆盖目标文件
- **THEN** 源 journal SHALL 保持不变

#### Scenario: index 双向同步
- **WHEN** journal 迁移成功且两个分区的 index 均可写
- **THEN** 目标分区 index SHALL 包含该 session 摘要，其 cwd 与文件指纹对应新 journal
- **THEN** 源分区 index SHALL 不再包含该 session 摘要
- **THEN** 该摘要的标题与标题来源 SHALL 与迁移前的源摘要一致

#### Scenario: index 写入失败不回滚迁移
- **WHEN** journal 迁移已提交但目标或源 index 写入失败
- **THEN** 系统 SHALL 保持迁移成功
- **THEN** 后续会话枚举 SHALL 依据真实 journal 集合排除源分区的孤立条目、补齐目标分区条目，并在可写时修复 index

### Requirement: 迁移后 session 引用继续可写
系统 SHALL 让迁移后的 session 引用指向目标分区，使后续追加操作写入目标 journal。迁移后系统 SHALL NOT 因 cwd 与引用不一致而拒绝追加。

#### Scenario: 迁移后继续追加 records
- **WHEN** 一个 session 已迁移到目标 cwd 且应用层继续追加 transcript record
- **THEN** 该操作 SHALL 追加到目标分区的 journal
- **THEN** 系统 SHALL NOT 抛出 cwd 与 append cwd 不一致的错误
- **THEN** 目标分区 index 的消息数量 SHALL 随之更新
