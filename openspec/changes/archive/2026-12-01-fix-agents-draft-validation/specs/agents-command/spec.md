## ADDED Requirements

### Requirement: 表单草稿在落盘前做字段级校验
`/agents` 自定义 Agent 表单 SHALL 在调用受控写入端口前校验草稿的可保存性。校验失败时 SHALL 停留在当前表单层级、保留草稿与焦点、SHALL NOT 写入任何文件，并以可定位到字段的提示说明原因；SHALL NOT 把必填项缺失、名称不合法、工具超出能力上限这类可字段级定位的问题交给存储层折成通用 manifest 错误。校验 SHALL 至少覆盖创建时的名称与内置保留名、`description` 必填与长度上限、`instructions` 必填与体积上限，以及 `tools` 是否落在当前 `capability` 上限内。校验上限 SHALL 复用 manifest 与名称模块导出的常量，SHALL NOT 在界面层另行维护一份数值。进入二次确认前 SHALL 先通过同一份校验，因此无效草稿 SHALL NOT 打开确认页。存储层对文件级问题（外部修改、路径不安全、字段解析失败）的兜底诊断 SHALL 保持不变。

#### Scenario: 缺少必填 instructions
- **WHEN** 用户在新建表单中保留 `instructions` 为空并按保存
- **THEN** 系统 SHALL 停留在表单并显示指出 `instructions` 必填的提示
- **THEN** 系统 SHALL NOT 打开确认页、SHALL NOT 调用写入端口
- **THEN** 已填写的内容 SHALL 保留

#### Scenario: 缺少 description
- **WHEN** 用户只填写名称与 instructions 后保存
- **THEN** 系统 SHALL 提示 `description` 必填
- **THEN** 系统 SHALL NOT 写入文件

#### Scenario: 名称不合法或撞保留名
- **WHEN** 新建时名称不满足稳定名称规则，或使用了内置名称（`explorer`、`worker`）
- **THEN** 系统 SHALL 在保存前提示名称问题与可用的命名规则
- **THEN** 系统 SHALL NOT 因该问题调用写入端口

#### Scenario: 工具超出当前能力上限
- **WHEN** 草稿中的工具不在当前 `capability` 允许的集合内
- **THEN** 系统 SHALL 指出冲突的工具名并提示先在 Tools 取消勾选
- **THEN** 系统 SHALL NOT 以英文解析码作为唯一提示

#### Scenario: 校验通过后照常写入
- **WHEN** 用户补齐全部必填项后保存
- **THEN** 创建流程 SHALL 进入默认取消的二次确认
- **THEN** 确认后 SHALL 只在文件级校验也通过时写入

#### Scenario: 文件级错误仍由存储层报告
- **WHEN** 草稿通过字段级校验但磁盘内容已被外部修改
- **THEN** 系统 SHALL 继续使用存储层的冲突结果与既有提示
