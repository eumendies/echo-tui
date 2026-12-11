# terminal-window-title Specification

## Purpose
定义宿主终端窗口标题的内容来源（当前活动会话）、单行净化与长度上限、更新合并时机，以及退出归还和非 TTY 场景的降级行为。
## Requirements
### Requirement: 终端标题反映当前活动会话
系统 SHALL 把当前活动会话的标题写入宿主终端窗口标题。fullscreen 后端 SHALL 取活动标签的会话标题；inline 后端 SHALL 取当前会话标题。会话尚无有效标题（标题为空或仍为占位值）时，系统 SHALL 使用应用名 `echo-tui` 作为标题。系统 SHALL NOT 在标题中拼接标签数量、会话状态、项目名或其他信息。

#### Scenario: fullscreen 跟随活动标签
- **WHEN** fullscreen 后端把活动标签从会话 A 切换到会话 B
- **THEN** 终端标题 SHALL 在下一次同步时变为会话 B 的标题
- **THEN** 非活动标签的标题 SHALL NOT 出现在终端标题中

#### Scenario: inline 使用当前会话标题
- **WHEN** inline 后端的当前会话获得或更新标题
- **THEN** 终端标题 SHALL 同步为该标题

#### Scenario: 尚无标题时回退应用名
- **WHEN** 活动会话的标题为空或仍处于占位状态
- **THEN** 终端标题 SHALL 为 `echo-tui`

#### Scenario: 标题不携带额外信息
- **WHEN** 系统写入终端标题
- **THEN** 标题内容 SHALL 只由当前会话标题或回退名构成
- **THEN** 系统 SHALL NOT 追加标签数量、运行状态、模型名或目录名

### Requirement: 标题编码为单行且经过净化
系统 SHALL 使用 `OSC 2` 序列设置窗口标题，序列 SHALL 为 `ESC ] 2 ; <title> ST`。标题 SHALL 被规范化为单行：剥离 C0/C1 控制字符（含 BEL、ESC、换行、制表符与 DEL），去除首尾空白。标题 SHALL 按终端显示宽度截断到上限（40 显示列），SHALL NOT 切出半个宽字符或半个字形簇。净化后为空的标题 SHALL NOT 被写入。

#### Scenario: 控制字符不进入序列
- **WHEN** 会话标题包含 BEL、ESC、换行或其他控制字符
- **THEN** 写入的标题 SHALL 不含这些字符
- **THEN** 输出 SHALL NOT 因标题内容提前终止或产生额外终端序列

#### Scenario: 超宽标题按显示宽度截断
- **WHEN** 会话标题的显示宽度超过上限
- **THEN** 标题 SHALL 被截断到上限以内
- **THEN** 截断 SHALL NOT 产生半个宽字符或半个字形簇

#### Scenario: 净化后为空不写入
- **WHEN** 标题经净化后为空字符串
- **THEN** 系统 SHALL NOT 发送标题序列
- **THEN** 当前终端标题 SHALL 保持不变

### Requirement: 标题写入合并且只跟随稳定状态
系统 SHALL 仅在标题发生变化时写入，并 SHALL 合并短时间内连续的变化（防抖 250ms），避免快速切换标签时逐次刷写终端标题。写入 SHALL NOT 跟随流式输出的每个增量、逐帧重绘或其他高频事件。系统 SHALL NOT 主动探测终端是否支持标题序列。

#### Scenario: 相同标题不重复写
- **WHEN** 连续多次同步得到与上次写入相同的标题
- **THEN** 系统 SHALL NOT 重复发送标题序列

#### Scenario: 快速切换合并为一次
- **WHEN** 用户在防抖窗口内连续切换多个标签
- **THEN** 系统 SHALL 只在窗口结束时写入一次最终标题

#### Scenario: 流式输出不驱动标题写入
- **WHEN** assistant 正在流式输出且会话标题未变化
- **THEN** 系统 SHALL NOT 因逐帧重绘重复写标题

### Requirement: 退出交还终端时清除应用标题
系统 SHALL 在交还终端控制权前清除由本应用设置的窗口标题，使下一次 shell 提示符可以重新设置它。清除 SHALL 使用标题序列而不是依赖终端回滚或复位序列。系统 SHALL NOT 尝试读回或恢复进入前的原标题。

#### Scenario: 正常退出清除标题
- **WHEN** 用户退出 echo-tui 或进程正常结束
- **THEN** 系统 SHALL 在终端清理流程中发送空标题
- **THEN** 系统 SHALL NOT 留下最后一个会话标题

#### Scenario: 异常退出不承担恢复义务
- **WHEN** 进程被信号强制终止或崩溃
- **THEN** 系统 SHALL NOT 因未清除标题而视为缺陷
- **THEN** 系统 SHALL NOT 为此引入后台守护或额外状态文件

### Requirement: 非 TTY 与后端一致性
系统 SHALL 只在输出目标是 TTY 时写入标题。headless `--once`、重定向输出与测试环境 SHALL NOT 产生标题序列。标题行为 SHALL 与渲染后端无关：inline 与 fullscreen 使用同一套编码与净化规则。系统 SHALL NOT 为标题新增配置项或开关。

#### Scenario: 非 TTY 不写标题
- **WHEN** 进程输出被重定向或运行在 headless 模式
- **THEN** 输出 SHALL NOT 包含标题序列

#### Scenario: 两种后端规则一致
- **WHEN** inline 与 fullscreen 分别写入终端标题
- **THEN** 两者 SHALL 使用相同的编码、净化与截断规则
- **THEN** 系统 SHALL NOT 为标题行为引入后端专用分支

#### Scenario: 不新增配置
- **WHEN** 用户查看 `/config` 或 `~/.echo/config.json`
- **THEN** 系统 SHALL NOT 提供标题相关设置

