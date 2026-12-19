## MODIFIED Requirements

### Requirement: 提交投影目标与会话窗口映射
fullscreen 模式下，既有条款中「写入 terminal scrollback」的已提交投影 SHALL 解释为「成为应用内可阅读的稳定投影；主会话、BTW 和子 Agent 独立视图均从当前来源按记录取窗」。流式稳定前缀、shell 运行期确定行与 transcript record 投影 SHALL 保持既有确定时机、边界与去重语义，仅替换输出目标。尚未提交的流式尾部 SHALL 作为会话流尾部投影：跟随态显示在会话窗口底部，SHALL NOT 固定占据 composer 上方区域；回看态 SHALL NOT 进入会话窗口。系统 SHALL NOT 向宿主终端的原生 scrollback 写入应用内容。

各全屏会话视图的窗口和展示缓存 SHALL 独立于 inline 历史预算。系统 SHALL 接受远大于一屏的单批输入，SHALL NOT 因一次性展开超大数组而失败。

#### Scenario: 流式稳定前缀进入会话投影
- **WHEN** assistant 正文或 reasoning 在 activity tick 上跨越新的稳定边界
- **THEN** 系统 SHALL 让新确定的投影成为可阅读的稳定前缀
- **THEN** 跟随态 pending SHALL 从该边界之后继续展示未提交尾部
- **THEN** 分批追加结果 SHALL 等于同一记录一次完整投影的对应前缀

#### Scenario: shell 输出沿用既有确定语义
- **WHEN** shell 模式命令运行并产生输出
- **THEN** 已确定的命令回显与输出行 SHALL 按既有边界进入稳定投影
- **THEN** 命令结束时的收尾投影 SHALL 与既有 shell record 投影一致

#### Scenario: record 投影与 pending 不重复
- **WHEN** 一个 streaming 段最终落成 assistant record 并追加投影
- **THEN** 该段内容在会话投影中 SHALL NOT 出现重复
- **THEN** 会话窗口 SHALL 在追加后不再显示对应的未提交尾部

#### Scenario: 未提交尾部随会话流滚动
- **WHEN** 视口处于跟随尾部状态且存在 streaming、reasoning、tool 预览或 shell 运行期尾部
- **THEN** 这些行 SHALL 出现在会话窗口最后若干行
- **THEN** composer 与 status line SHALL 保持在屏幕底部，不受尾部行数影响

#### Scenario: 调整 inline 预算不改变全屏投影
- **WHEN** 外部仅将 inline 历史重绘预算由有限值改为“不限”
- **THEN** 系统 SHALL NOT 因此重建全屏窗口、变更容量或移动阅读锚点

#### Scenario: 超大单批提交
- **WHEN** 单批已提交投影的行数远大于窗口高度
- **THEN** 系统 SHALL 只按窗口需要排版，跟随时按近尾和必要依赖收缩，仍可取得的记录不能因收缩而不可回看
- **THEN** 该批次的追加 SHALL NOT 因数组展开规模而失败

#### Scenario: 回看历史时不显示未提交尾部
- **WHEN** 用户已将视口滚动到较早内容
- **THEN** 会话窗口 SHALL 只显示已提交投影
- **THEN** 系统 SHALL NOT 把未提交尾部插入回看窗口或 footer
