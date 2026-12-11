# terminal-clipboard Specification

## Purpose
定义剪贴板写入的通道选择顺序、OSC 52 序列生成与长度上限、结构化结果契约，以及宿主终端或运行环境不支持该能力时的安全降级行为。

## ADDED Requirements
### Requirement: 剪贴板写入采用命令优先、OSC 52 兜底
系统 SHALL 在写入剪贴板时先尝试平台剪贴板命令，命令全部失败后才向终端输出流发送 OSC 52 序列。该顺序 SHALL NOT 可配置：命令通道有退出码可确认，OSC 52 没有回执，系统 SHALL NOT 把 OSC 52 作为成功可确认的写入结果。

#### Scenario: 命令通道可用
- **WHEN** 用户复制文本，且平台剪贴板命令执行成功
- **THEN** 系统 SHALL 返回成功结果
- **THEN** 系统 SHALL NOT 同时发送 OSC 52 序列

#### Scenario: 命令通道全部不可用时回落
- **WHEN** 用户复制文本，且该平台所有候选剪贴板命令都启动失败或返回非零退出码
- **THEN** 系统 SHALL 把文本编码为 OSC 52 序列写入终端输出流
- **THEN** 系统 SHALL 返回成功结果

#### Scenario: 两条通道都不可用
- **WHEN** 命令通道失败且终端通道因非 TTY 或文本超限不可用
- **THEN** 系统 SHALL 返回失败结果，且 SHALL 包含可展示给用户的原因

### Requirement: OSC 52 序列生成与写入边界
系统 SHALL 使用 `OSC 52` 的 `c`（clipboard）选区写入剪贴板，序列 SHALL 为 `ESC ] 52 ; c ; <base64> ST`，其中载荷是待复制文本的 UTF-8 标准 base64。序列 SHALL 只写入终端输出流，SHALL NOT 进入 fullscreen 行缓冲、SHALL NOT 参与帧 diff、SHALL NOT 改变光标位置或可见内容。系统 SHALL 只在输出目标是 TTY 时启用该通道。

#### Scenario: 生成合法序列
- **WHEN** 系统需要把文本写入终端剪贴板
- **THEN** 序列 SHALL 以 `ESC ] 52 ; c ;` 开头并以 `ESC \` 或 `BEL` 终止
- **THEN** 载荷 SHALL 能按 base64 解码回原始 UTF-8 文本

#### Scenario: 非 TTY 不发序列
- **WHEN** 当前输出目标不是 TTY（含 headless `--once` 与重定向输出）
- **THEN** 系统 SHALL NOT 发送 OSC 52 序列
- **THEN** 命令通道 SHALL 继续按既有规则工作

#### Scenario: 序列不进入帧缓冲
- **WHEN** fullscreen 后端在帧绘制之外发送 OSC 52 序列
- **THEN** 该序列 SHALL NOT 出现在下一帧的行缓冲或 diff 结果中
- **THEN** 光标位置与后续帧绘制内容 SHALL 不受影响

### Requirement: 超长文本不发送 OSC 52
系统 SHALL 为 OSC 52 通道设置保守的长度上限，超过上限的文本 SHALL NOT 编码发送，也 SHALL NOT 被截断后发送。命令通道失败且文本超限时，系统 SHALL 返回失败结果并说明原因，SHALL NOT 把截断后的内容写入剪贴板。

#### Scenario: 超过上限不发送
- **WHEN** 待复制文本编码后的序列长度超过 OSC 52 上限，且命令通道不可用
- **THEN** 系统 SHALL 返回失败结果
- **THEN** 系统 SHALL NOT 向终端发送 OSC 52 序列
- **THEN** 失败原因 SHALL 说明内容过长

#### Scenario: 上限内正常发送
- **WHEN** 待复制文本编码后的序列长度未超过上限
- **THEN** 系统 SHALL 按正常流程发送序列

### Requirement: 剪贴板写入结果保持既有两态
系统 SHALL 继续把剪贴板写入结果表达为结构化成功或失败，SHALL NOT 因引入 OSC 52 而向调用方或用户暴露「走了哪条通道」。成功结果的用户可见反馈 SHALL 与变更前一致；失败结果 SHALL 包含可展示给用户的原因。

#### Scenario: 成功结果不区分通道
- **WHEN** 命令通道写入成功，或文本作为 OSC 52 序列成功写出
- **THEN** 系统 SHALL 返回同样的成功结果
- **THEN** 调用方 SHALL 使用既有成功反馈，SHALL NOT 需要判断通道

#### Scenario: 失败结果带原因
- **WHEN** 两条通道都无法完成写入
- **THEN** 结果 SHALL 为失败并包含具体原因（命令错误或内容超长）

### Requirement: 不做终端能力探测与读回校验
系统 SHALL NOT 通过 `OSC 52 ; c ; ?` 查询终端是否支持剪贴板访问，SHALL NOT 写后读回系统剪贴板来验证终端是否采纳，也 SHALL NOT 依赖 `TERM`、`TERM_PROGRAM` 或多路复用器环境变量决定是否发送。终端忽略未知 OSC 序列即构成安全降级。

#### Scenario: 不发送查询序列
- **WHEN** 系统准备发送 OSC 52 写入
- **THEN** 系统 SHALL NOT 先发送 `OSC 52 ; c ; ?` 探测序列
- **THEN** 系统 SHALL NOT 等待终端回包

#### Scenario: 终端忽略序列时静默降级
- **WHEN** 系统把 OSC 52 序列写出，而宿主终端实际忽略了它
- **THEN** 系统 SHALL NOT 报错、重试或阻断会话
- **THEN** 系统 SHALL NOT 为「终端是否采纳」新增用户可见提示
- **THEN** 排查线索 SHALL 只出现在文档中（终端不支持或 tmux 未开启 `set -g set-clipboard on`）

