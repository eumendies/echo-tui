## MODIFIED Requirements

### Requirement: 行缓冲上限与丢弃策略
fullscreen 后端 SHALL 限制每标签的常驻展示缓存，且上限独立于 inline 历史预算。主会话 SHALL 允许按需回看到当前会话最早可用的有效可见记录；缓存驱逐 SHALL NOT 修改 transcript records、驻留边界、compaction、provider 输入或完整历史操作。独立视图 SHALL 仍限于自身的行缓冲，超过上限时从头丢弃最早的行。

#### Scenario: 长会话缓冲受上限约束
- **WHEN** 持续输出或单批投影超过展示缓存容量
- **THEN** 系统 SHALL 保持缓存有界，主会话仍能直接显示最新内容并按需恢复更早记录
- **THEN** 系统 SHALL NOT 因此追加 transcript record、触发 compaction 或影响下一轮 provider 输入

#### Scenario: 不限预算仍受上限约束
- **WHEN** `ui.historyRenderLineLimit` 为 `0`（不限）且 fullscreen 会话输出极长
- **THEN** 展示缓存 SHALL 仍受实现定义的有限上限约束
- **THEN** 主会话中仍可从活跃记录或 journal 取得的可见历史 SHALL 能通过向上滚动重新显示

### Requirement: 滚轮区域与命中优先级
fullscreen 模式 SHALL 为会话窗口提供屏幕绝对坐标的视口滚轮区域，并将它和既有 footer 相对坐标的滚轮区域分开表达。命中优先级 SHALL 为：footer 滚轮区域优先（保持 `/resume`、`/copy`、`/diff` 与 file picker 右栏既有语义），未命中 footer 区域时命中视口区域，两者都未命中时消费该报告但不触发任何动作。一个滚轮步长 SHALL 移动固定行数，滚动位置 SHALL 钳制在合法范围内；到达真实历史边界时 SHALL 不产生多余重绘。全屏主会话的局部页边界 SHALL NOT 被当作真实历史边界。

#### Scenario: 会话窗口滚轮滚动已提交内容
- **WHEN** 鼠标位于会话窗口内并产生无修饰符垂直滚轮报告
- **THEN** 系统 SHALL 沿对应方向移动视口一个步长
- **THEN** 系统 SHALL NOT 改变 composer、command session、选中项或 transcript 记录

#### Scenario: footer 区域保持既有滚轮语义
- **WHEN** 鼠标落在 `/resume`、`/copy`、`/diff` 或 file picker 的右栏滚轮区域内
- **THEN** 系统 SHALL 按既有语义滚动该 surface 的右栏内容
- **THEN** 会话窗口视口 SHALL 保持不变

#### Scenario: 边界与空窗口
- **WHEN** 窗口高度为零，或沿滚动方向已无更多可见历史（包括全部内容不足一屏、在真实顶部继续上滚、跟随尾部继续下滚）
- **THEN** 系统 SHALL 保持位置、内容与焦点不变
- **THEN** 系统 SHALL NOT 产生多余重绘

#### Scenario: 当前投影不足一屏但仍有更早历史
- **WHEN** 主会话窗口可见、尾部行数不足一屏，但压缩前仍有可见记录，用户向上滚动
- **THEN** 系统 SHALL 请求更早内容并在加载后响应本次滚动，不要求用户再次滚动

#### Scenario: 区域外滚轮不触发动作
- **WHEN** 滚轮坐标不落在任何 footer 区域或视口区域内
- **THEN** 系统 SHALL 消费该报告且 SHALL NOT 改变视口、surface 或会话状态
