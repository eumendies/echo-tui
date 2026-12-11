## MODIFIED Requirements

### Requirement: 输入优先级与既有行为保持一致
resolver 的注册顺序 SHALL 保持既有输入优先级：用户问题、工具审批、文件选择、自动更新、subagent view、活跃 command session、会话引用准备、本地 info surface、model tuning，最后才是普通 composer fallback。普通 composer 中可见的 slash suggestion SHALL 作为低优先级输入 interceptor 接入；其处理结果 SHALL 能表达继续本次事件路由。打开尚未活跃的 subagent view、打开 model tuning 以及其他普通 composer 快捷键 SHALL 保持既有 fallback/生命周期语义。

补全语义 SHALL 按 slash 建议的阶段区分：命令名阶段的 Enter SHALL 补全选中命令名后继续进入提交流程，Tab SHALL 补全并消费事件；参数阶段的 Tab SHALL 补全并消费事件，Enter SHALL 先由该命令判定当前参数是否已是完整可提交的值——已完整时 SHALL 原样提交用户输入，未完整时才补全后提交。两个阶段的 Enter 都 SHALL 继续进入普通提交路径，SHALL NOT 被 interceptor 无条件吞掉。

#### Scenario: 文件选择优先于自动更新与 composer
- **WHEN** file picker 与自动更新提示同时可消费输入
- **THEN** resolver SHALL 将键盘事件交给 file picker
- **THEN** 自动更新提示和 composer SHALL NOT 响应该事件

#### Scenario: 命令名阶段的 Enter 保持提交语义
- **WHEN** 普通 composer 显示命令名建议且用户按 Enter
- **THEN** suggestion interceptor SHALL 补全选中的命令名
- **THEN** 事件 SHALL 继续进入普通 composer 提交路径而不是被 interceptor 无条件吞掉

#### Scenario: 参数阶段的 Enter 保持提交语义
- **WHEN** 普通 composer 显示参数建议且用户按 Enter
- **THEN** 事件 SHALL 继续进入普通 composer 提交路径
- **THEN** 提交的文本 SHALL 由该命令的参数完整性判定决定是补全后文本还是用户原始输入

#### Scenario: Tab 始终消费事件
- **WHEN** 普通 composer 显示 slash 建议且用户按 Tab
- **THEN** suggestion interceptor SHALL 补全选中候选并消费该事件
- **THEN** 系统 SHALL NOT 因补全而提交
