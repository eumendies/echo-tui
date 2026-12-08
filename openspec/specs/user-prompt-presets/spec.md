# user-prompt-presets Specification

## Purpose
定义用户预设提示词的存储与消费边界：`~/.echo/prompts.json` 的格式、原子写与整文件校验、按文件签名缓存的读取与失败重试、条目校验与保留名称规则、终端投影前的控制序列清洗，以及 `/<name> [arguments]` 的匹配、正文拼装、界面展示文本与 `promptInvocation` 溯源 metadata。
## Requirements
### Requirement: 用户级预设提示词文件存储
系统 SHALL 把用户预设提示词存储在 `~/.echo/prompts.json`。文件根节点 SHALL 是包含 `version: 1` 与 `prompts` 数组的 JSON 对象；每个条目 SHALL 包含 `name`、可选 `description`、`body`、`createdAt` 与 `updatedAt`。该文件 SHALL 独立于 `~/.echo/config.json`；写入 SHALL 创建父目录并采用临时文件 rename 的原子替换。列表顺序 SHALL 等于文件数组顺序；新增条目 SHALL 追加到末尾，编辑既有条目 SHALL 保持其位置。

#### Scenario: 首次保存预设
- **WHEN** 用户在不存在 `~/.echo/prompts.json` 的环境中保存一条有效预设
- **THEN** 系统 SHALL 创建父目录与符合版本化格式的 JSON 文件
- **THEN** 保存后的数组 SHALL 以 `name`、`description`、`body` 与时间戳记录该条目

#### Scenario: 文件缺失不是错误
- **WHEN** 系统读取预设且默认文件不存在
- **THEN** 系统 SHALL 返回空预设列表
- **THEN** 系统 SHALL NOT 创建空文件

#### Scenario: 编辑保持位置
- **WHEN** 预设列表中有 A、B、C，用户编辑并保存 B
- **THEN** 保存后的数组顺序 SHALL 仍是 A、B、C

#### Scenario: 可恢复的读取失败可以重试
- **WHEN** 一次读取因权限或句柄占用失败，随后文件恢复可读且 inode、mtime 与大小都没有变化
- **THEN** 下一次读取 SHALL 重新读取文件并返回成功结果
- **THEN** 保存 SHALL 在该次读取成功后恢复可用

#### Scenario: 替换失败不留下临时文件
- **WHEN** 临时文件写入成功但原子替换失败
- **THEN** 系统 SHALL 尽力删除本次临时文件
- **THEN** 返回的错误 SHALL 保留底层失败原因

#### Scenario: 格式诊断包含路径与中文说明
- **WHEN** 预设文件不是有效 JSON，或某个条目结构无效
- **THEN** 诊断 SHALL 以中文说明开头
- **THEN** 诊断 SHALL 包含预设文件路径
- **THEN** JSON 解析失败时 SHALL 保留底层解析信息作为补充

### Requirement: 终端投影清除控制序列
预设文件允许手工编辑，其中可能混入 ESC、OSC 等终端控制序列。系统 SHALL 在每一条进入终端投影的路径上清除 CR/LF 之外的 C0/C1 控制符与 DEL，覆盖管理面板的列表行、正文预览、字段值、进入编辑器时的初始文本，以及 slash 补全的候选描述。清洗 SHALL NOT 修改存储文件中的原始内容，SHALL NOT 改变会发送给模型的正文，也 SHALL NOT 影响编辑器的光标索引。

#### Scenario: 文件含控制序列时渲染不泄漏
- **WHEN** 预设的描述或正文包含 `ESC [ 2 J` 或 OSC 序列
- **THEN** inline 面板与整屏页面的渲染输出 SHALL NOT 包含这些控制序列
- **THEN** 其中可打印的字符 SHALL 作为普通文本保留

#### Scenario: 补全描述同样清洗
- **WHEN** 某条预设的描述包含控制序列且用户在 composer 输入 `/`
- **THEN** 该候选行的描述 SHALL NOT 包含控制序列

#### Scenario: 内容与光标不受清洗影响
- **WHEN** 用户对含控制序列的既有预设进入字段编辑
- **THEN** 编辑器 SHALL 以清洗后的文本开始，真实光标位置 SHALL 与渲染文本一致
- **THEN** 未编辑就保存时，存储文件中的原始正文 SHALL 保持不变

### Requirement: 预设条目校验
系统 SHALL 在保存与读取时校验条目结构：`name` SHALL 匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$` 且不超过 32 个字符；`body` SHALL 非空且不超过实现声明的字符上限；`name` 在文件内 SHALL 唯一；`version` SHALL 等于 1。正文写入前 SHALL 把换行归一为 `\n` 并去除首尾空白。

读取时若文件不是合法 JSON、根节点结构无效或任一条目无效，系统 SHALL 返回可展示的中文诊断并 SHALL NOT 用空列表覆盖原文件。与内置命令或当前 skill 的重名 SHALL 只在保存时校验，SHALL NOT 因可用命令集合在升级或换目录后变化而使既有文件不可读取。

#### Scenario: 名称格式非法被拒绝
- **WHEN** 用户尝试保存名称为 `Release Notes` 或 `release_notes` 的预设
- **THEN** 系统 SHALL 拒绝保存并给出仅允许小写字母、数字与单个连字符的中文说明
- **THEN** 文件 SHALL 保持不变

#### Scenario: 正文为空被拒绝
- **WHEN** 用户只填写名称与描述而正文为空
- **THEN** 系统 SHALL 拒绝保存并把焦点落在正文字段
- **THEN** 系统 SHALL 保留用户已填写的其它字段

#### Scenario: 与内置命令重名被拒绝
- **WHEN** 用户尝试保存名称为 `review` 或 `prompts` 的预设
- **THEN** 系统 SHALL 拒绝保存并说明该命令名已被内置命令占用

#### Scenario: 与当前 skill 重名被拒绝
- **WHEN** 当前发现的 skill 中包含名为 `code-review` 的条目且用户尝试保存同名预设
- **THEN** 系统 SHALL 拒绝保存并说明该名称已被 skill 占用

#### Scenario: 无效文件不被覆盖
- **WHEN** 预设文件不是有效 JSON、`version` 不是 1，或某个条目缺少 `body`
- **THEN** 系统 SHALL 返回可展示的诊断
- **THEN** `/prompts` SHALL NOT 以空列表覆盖原文件

#### Scenario: 旧文件不因保留字变化而失效
- **WHEN** 预设文件中的某个名称与当前版本新增的内置命令重名
- **THEN** 读取 SHALL 仍然成功
- **THEN** 该名称的调用 SHALL 由内置命令优先命中

### Requirement: 用 `/<name> [arguments]` 发送预设正文
系统 SHALL 允许用户提交 `/<name>` 把该预设正文作为一条 user message 进入普通提交路径。正文之后带参数时，系统 SHALL 以空行分隔把参数追加到正文末尾，参数自身去除首尾空白。该次提交 SHALL NOT 追加任何 tool_call 或 tool_result record，SHALL NOT 触发额外的 provider 请求。

#### Scenario: 无参数调用
- **WHEN** 用户提交 `/pr-notes` 且预设正文为 `根据当前改动生成 PR 说明。`
- **THEN** provider 请求 SHALL 包含该正文作为 user message
- **THEN** 系统 SHALL NOT 追加 tool record

#### Scenario: 带参数调用
- **WHEN** 用户提交 `/pr-notes 这次只写风险和测试`
- **THEN** provider 请求中的 user message SHALL 为正文、一个空行与该参数的拼接
- **THEN** 参数之外的内容 SHALL NOT 被改写

#### Scenario: 参数全为空白
- **WHEN** 用户提交 `/pr-notes` 后跟只有空白的文本
- **THEN** 生成的 user message SHALL 与不带参数时完全一致

#### Scenario: 命中后存储变得不可读
- **WHEN** 名称匹配成功但生成提交时预设文件不可读
- **THEN** 系统 SHALL 显示可展示的中文原因，SHALL NOT 把 `/<name>` 当作普通消息发给模型
- **THEN** 用户按 Esc SHALL 关闭该提示面板

### Requirement: 调用保留可读的界面文本与溯源 metadata
预设调用产生的 user record SHALL 以原始命令文本作为界面展示文本，使 transcript、输入历史与会话标题看到 `/<name>` 或 `/<name> <arguments>` 而不是整段正文。该 record SHALL 携带 `promptInvocation` metadata，合法取值 SHALL 包含非空 `name` 与可选 `argumentsText`。正文 SHALL 继续经过普通提交路径的既有处理，包括 `@path` 文件 mention 展开与图片附件。

#### Scenario: transcript 展示命令而不是正文
- **WHEN** 用户调用预设并在随后查看 transcript
- **THEN** user record 的展示文本 SHALL 是 `/<name>` 形式的命令文本
- **THEN** provider 收到的 SHALL 是正文

#### Scenario: metadata 记录来源
- **WHEN** 用户调用名为 `pr-notes` 的预设并带了参数
- **THEN** user record 的 `promptInvocation.name` SHALL 为 `pr-notes`
- **THEN** `promptInvocation.argumentsText` SHALL 保留用户输入的参数原文

#### Scenario: 正文中的文件 mention
- **WHEN** 预设正文包含一个可解析的 `@path`
- **THEN** 该次提交 SHALL 按普通输入的既有规则展开文件内容
- **THEN** 系统 SHALL NOT 为预设引入独立的文件解析路径

### Requirement: 预设名进入 slash 补全
系统 SHALL 把每条可用预设注册为 slash 命令候选，名称与描述来自预设条目；候选与内置命令、MCP prompt 命令、已启用 skill 并列，同名前缀的候选 SHALL 只出现一次且内置命令 SHALL 优先。预设读取失败时补全 SHALL NOT 显示任何预设候选，也 SHALL NOT 打断输入。

#### Scenario: 补全出现预设
- **WHEN** 存在名为 `pr-notes`、描述为「生成 PR 说明」的预设且用户输入 `/pr`
- **THEN** 补全候选 SHALL 包含带该描述的 `pr-notes`
- **THEN** Tab 补全 SHALL 把 composer 写成 `/pr-notes`

#### Scenario: 与内置命令同名时不重复
- **WHEN** 某预设名称与某个内置命令相同
- **THEN** 补全候选 SHALL 只出现一次且描述来自内置命令

#### Scenario: 读取失败时补全为空
- **WHEN** 预设文件损坏导致读取失败
- **THEN** 补全 SHALL NOT 显示预设候选
- **THEN** 用户输入 SHALL 不受影响

#### Scenario: 保存后补全立即刷新
- **WHEN** 用户保存一条新预设或在另一个标签保存预设
- **THEN** 后续补全 SHALL 包含该预设
- **THEN** 系统 SHALL NOT 要求重启 TUI

