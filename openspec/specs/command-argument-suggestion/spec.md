# command-argument-suggestion Specification

## Purpose
TBD - created by archiving change add-command-argument-suggestion. Update Purpose after archive.
## Requirements
### Requirement: 参数候选由命令自己声明
系统 SHALL 允许 slash command handler 可选地声明参数候选能力。该能力 SHALL 只接收已输入的参数文本，以及该命令执行时同样可用的工作目录能力（当前目录、目录枚举、目录存在判定），并返回候选列表；每个候选 SHALL 携带显示文本、可选说明，以及选中后写回 composer 的完整命令文本。

命令名匹配、候选求值与补全写回 SHALL NOT 包含任何具体命令名分支。新增一个支持参数建议的命令 SHALL NOT 需要修改建议判定、补全或渲染模块。

未声明该能力的命令在参数阶段 SHALL NOT 显示建议，其行为与引入本能力之前一致。

#### Scenario: 声明候选能力后参数阶段出现建议
- **WHEN** 一个命令 handler 声明了参数候选能力，且用户输入该命令名后跟一个空白
- **THEN** composer 下方 SHALL 显示该命令返回的候选列表
- **THEN** 候选的显示文本与说明 SHALL 来自该命令的返回值

#### Scenario: 未声明能力的命令保持原行为
- **WHEN** 用户输入一个未声明参数候选能力的命令名后跟一个空白
- **THEN** 系统 SHALL NOT 显示任何建议
- **THEN** composer 文本 SHALL 保持不变

#### Scenario: 核心层不感知具体命令
- **WHEN** 审查建议判定、候选求值与补全写回的实现
- **THEN** 这些模块 SHALL NOT 出现任何具体命令名或命令专属分支
- **THEN** 命令专属语义（例如目录解析）SHALL 全部留在该命令自己的候选实现中

### Requirement: 参数建议的触发边界
系统 SHALL 把 composer 中的 slash 输入分成两个阶段：首个空白之前是命令名阶段，首个空白之后是参数阶段。命令名阶段的候选来源与匹配规则 SHALL 保持既有行为不变。

参数阶段 SHALL 只在对应命令声明了参数候选能力时求值候选；参数文本 SHALL 取首个空白之后的完整剩余输入，并 MAY 包含空白。命令 session 活跃、模型调节激活或 MCP 初始化期间 SHALL NOT 显示参数建议。

候选结果为空时系统 SHALL NOT 显示建议，也 SHALL NOT 修改 composer 文本。

#### Scenario: 命令名阶段保持既有建议
- **WHEN** composer 内容为 `/` 或不含空白的前缀
- **THEN** 系统 SHALL 继续按命令名与 enabled skill 匹配候选
- **THEN** 系统 SHALL NOT 进入参数阶段

#### Scenario: 空白之后切换到参数阶段
- **WHEN** composer 内容为 `/cd` 后紧跟一个空格
- **THEN** 系统 SHALL 进入参数阶段并把空的参数文本交给 `/cd`
- **WHEN** composer 内容为 `/cd /usr/lo`
- **THEN** 参数文本 SHALL 为 `/usr/lo`

#### Scenario: 参数文本允许包含空白
- **WHEN** composer 内容为 `/cd /Users/me/My Project`
- **THEN** 系统 SHALL 把整段 `/Users/me/My Project` 作为参数文本交给该命令
- **THEN** 系统 SHALL NOT 因空白而提前判定建议不可用

#### Scenario: 前缀相近的其他命令不进入参数阶段
- **WHEN** composer 内容为 `/cdx ` 或 `/cdfoo /tmp`
- **THEN** 系统 SHALL NOT 把该文本当作 `/cd` 的参数阶段

#### Scenario: 高优先级状态抑制参数建议
- **WHEN** 活跃 command session、模型调节或 MCP 初始化正在进行
- **THEN** 系统 SHALL NOT 显示参数建议

### Requirement: `/cd` 的目录候选
`/cd` handler SHALL 声明参数候选能力，其候选为文件系统目录。

候选 SHALL 只包含目录，SHALL NOT 包含普通文件与其他非目录条目。参数文本以 `~` 或 `~/` 开头时 SHALL 相对用户 home 解析，其余情况 SHALL 相对当前工作目录解析，绝对路径 SHALL 按原路径解析。

路径解析 SHALL 复用 `/cd` 执行时的同一套实现，系统 SHALL NOT 在建议层另存一份 `~` 展开逻辑。执行层拒绝的写法 SHALL NOT 产生候选，使建议与提交结果不互相矛盾。

系统 SHALL 把参数文本拆成「基目录」与「名称前缀」两段，只枚举基目录的直接子目录，并按名称前缀过滤。名称前缀为空时，候选首项 SHALL 是父目录条目，使 `..` 成为可补全的目标；名称前缀非空时 SHALL NOT 出现父目录条目。候选 SHALL 按名称字母序排列。

每个候选的显示文本 SHALL 以 `/` 结尾。由于候选集合本身就是目录，系统 SHALL NOT 为这些候选附加"目录"这类无区分度的说明文字。基目录不存在、不可读或没有匹配目录时，系统 SHALL 返回空候选并不显示建议。

#### Scenario: 空参数列出当前目录的子目录
- **GIVEN** 当前工作目录包含子目录 `src`、`docs` 与普通文件 `README.md`
- **WHEN** 用户输入 `/cd `
- **THEN** 候选 SHALL 包含 `src/` 与 `docs/`
- **THEN** 候选 SHALL NOT 包含 `README.md`
- **THEN** 首项 SHALL 是父目录条目

#### Scenario: 前缀过滤
- **WHEN** 用户输入 `/cd sr`
- **THEN** 候选 SHALL 只包含名称以 `sr` 开头的子目录
- **THEN** 候选 SHALL NOT 包含父目录条目

#### Scenario: 波浪号前缀相对 home 解析
- **GIVEN** 用户 home 下存在 `code` 目录
- **WHEN** 用户输入 `/cd ~/co`
- **THEN** 系统 SHALL 枚举 home 目录并按 `co` 过滤
- **THEN** 候选 SHALL 包含 `code/`

#### Scenario: 基目录不可读时不显示建议
- **WHEN** 参数文本指向不存在的目录或不可读目录
- **THEN** 系统 SHALL 返回空候选
- **THEN** composer 文本 SHALL 保持不变

#### Scenario: 执行层不支持的路径写法不给候选
- **WHEN** 用户输入 `/cd ~other/co`
- **THEN** 系统 SHALL 返回空候选
- **THEN** 提交后 SHALL 得到与「没有建议时直接执行」相同的错误提示

### Requirement: Tab 与 Enter 的分阶段补全语义
参数建议可见时，Tab SHALL 把选中候选的完整命令文本写回 composer 并消费该事件，SHALL NOT 提交。

Enter SHALL 继续进入普通提交流程，不被建议层吞掉。写回与否 SHALL 由命令声明的「参数完整性」判定决定：参数已构成可提交的完整值时，系统 SHALL 原样提交用户输入；参数尚未完整时，系统 SHALL 先用选中候选补全再提交。

命令名阶段的 Enter SHALL 保持既有「补全后提交」语义不变。

#### Scenario: Tab 补全不提交
- **WHEN** 参数建议可见且用户按 Tab
- **THEN** composer SHALL 变为选中候选的完整命令文本
- **THEN** 系统 SHALL NOT 提交该文本

#### Scenario: 参数不完整时 Enter 先补全再提交
- **WHEN** 用户输入 `/cd /usr/lo` 且候选包含 `/usr/local/`
- **WHEN** 用户按 Enter
- **THEN** composer SHALL 先补全为 `/cd /usr/local/`
- **THEN** 该补全后的文本 SHALL 进入普通提交路径

#### Scenario: 参数已完整时 Enter 不改写输入
- **WHEN** 用户输入 `/cd /tmp/`，而 `/tmp` 已是存在的目录
- **WHEN** 用户按 Enter
- **THEN** 提交的文本 SHALL 保持 `/cd /tmp/`
- **THEN** 系统 SHALL NOT 用选中候选（例如某个子目录）替换用户输入

#### Scenario: 命令名阶段的 Enter 行为不变
- **WHEN** composer 处于命令名阶段且用户按 Enter
- **THEN** 系统 SHALL 先补全选中的命令名，再进入普通提交路径

### Requirement: 补全保留用户写下的路径形式
补全写回的完整命令文本 SHALL 保留用户在参数中使用的路径形式：以 `~` 或 `~/` 开头的输入补全后仍以 `~` 开头，相对路径补全后仍是相对路径，绝对路径补全后仍是绝对路径。系统 SHALL NOT 在补全时把用户输入强制展开成绝对路径。

#### Scenario: 波浪号形式被保留
- **WHEN** 用户输入 `/cd ~/co` 并补全 `code/`
- **THEN** 写回的文本 SHALL 是 `/cd ~/code/`
- **THEN** 该文本 SHALL NOT 包含展开后的 home 绝对路径

#### Scenario: 相对路径形式被保留
- **GIVEN** 当前工作目录为 `/work/app`
- **WHEN** 用户输入 `/cd ../oth` 并补全 `other/`
- **THEN** 写回的文本 SHALL 是 `/cd ../other/`

### Requirement: 参数建议复用既有建议形态
参数建议 SHALL 复用现有 slash 建议的渲染位置、候选行样式、焦点条、主题、高度窗口化与方向键导航。系统 SHALL NOT 为参数建议新增 surface kind、独立面板或 second footer 区域。

`ui.slashSuggestionMaxVisible` 与终端高度预算 SHALL 对参数候选继续生效，并 SHALL 只影响可见窗口而不截断候选集合。鼠标点击候选 SHALL 等价于对该候选执行补全。

#### Scenario: 方向键在参数候选间移动
- **WHEN** 参数建议可见且用户按下方向键
- **THEN** 当前选中项 SHALL 在参数候选之间移动
- **THEN** 移动 SHALL NOT 修改 composer 文本

#### Scenario: 可见上限对参数候选生效
- **WHEN** 参数候选数量超过 `ui.slashSuggestionMaxVisible`
- **THEN** 可见行数 SHALL 遵守该上限
- **THEN** 方向键仍 SHALL 能到达全部候选

#### Scenario: 鼠标点击补全
- **WHEN** 用户点击某个参数候选
- **THEN** composer SHALL 写回该候选的完整命令文本
- **THEN** 系统 SHALL NOT 提交该文本

### Requirement: `/mode` 的静态枚举候选
`/mode` handler SHALL 声明参数候选能力，其候选为内置 interaction mode 枚举，来源 SHALL 与该 handler 使用的选项定义同源，SHALL NOT 在建议层另存一份枚举值。

参数文本按去除首尾空白后的完整文本做前缀匹配；参数已等于某个枚举值时判定为完整。每个候选的显示文本 SHALL 是该枚举值自身，说明 SHALL 复用该模式已有的用户可见描述。

#### Scenario: 空参数列出全部模式
- **WHEN** 用户输入 `/mode `
- **THEN** 候选 SHALL 包含 `normal`、`plan`、`shell`、`shell-local`
- **THEN** 每个候选的说明 SHALL 与该模式的既有描述一致

#### Scenario: 前缀过滤
- **WHEN** 用户输入 `/mode sh`
- **THEN** 候选 SHALL 只包含名称以 `sh` 开头的模式
- **THEN** `normal` 与 `plan` SHALL NOT 出现

#### Scenario: 参数已完整时 Enter 不改写输入
- **WHEN** 用户输入 `/mode plan` 并按下 Enter
- **THEN** 提交的文本 SHALL 保持 `/mode plan`
- **THEN** 系统 SHALL NOT 用其他候选替换它

#### Scenario: 参数不完整时 Enter 先补全
- **WHEN** 用户输入 `/mode pl` 并按下 Enter
- **THEN** composer SHALL 先补全为 `/mode plan`
- **THEN** 该补全后的文本 SHALL 进入普通提交路径

#### Scenario: 非枚举参数不产生候选
- **WHEN** 用户输入 `/mode unknown`
- **THEN** 系统 SHALL NOT 显示建议
- **THEN** 按 Enter 提交的仍是用户原始输入

### Requirement: 目录读取不得拖慢渲染
建议状态 SHALL 在每次渲染时重新求值，因此目录读取结果 SHALL 被缓存：同一绝对目录路径在缓存有效期内被多次查询时，系统 SHALL 复用已读取的目录列表，SHALL NOT 重复发起文件系统调用。

缓存 SHALL 在目录内容变化后最终失效，使新创建的目录在后续查询中可见；缓存 SHALL NOT 让不可读目录永久停留在成功状态。

#### Scenario: 同一帧内不重复读盘
- **WHEN** 一次渲染过程中建议状态被计算多次，且参数指向同一目录
- **THEN** 该目录 SHALL 只被读取一次

#### Scenario: 目录内容变化最终可见
- **GIVEN** 某目录已进入缓存
- **WHEN** 该目录下新增一个子目录，且缓存已过期
- **THEN** 下一次查询 SHALL 返回包含新子目录的列表

#### Scenario: 不可读目录不缓存为成功
- **WHEN** 一次目录读取失败
- **THEN** 后续查询 SHALL 重新尝试读取，而不是永久复用失败结果

