# modal-prompt-contracts Specification

## Purpose
TBD - created by archiving change refactor-modal-prompt-layer. Update Purpose after archive.
## Requirements
### Requirement: 阻塞式提示面板暴露统一输入端口
工具审批、用户问题、文件选择和启动更新 SHALL 直接实现共同 `UiController` 契约以及其键盘输入能力，提供稳定身份、输入活跃判定、当前 `CommandSurface` 视图和键盘事件处理。四类控制器 SHALL 直接作为输入消费者接入，旧 `ModalPromptPort` 的共同 UI 接入职责 SHALL 由该契约替代，SHALL NOT 额外保留等价的逐控制器转发或 `withModal` 包装。控制器的请求、结果、取消和领域状态 SHALL 保持各自既有语义，SHALL NOT 为满足共同契约伪造一致的业务生命周期。

#### Scenario: 四类提示控制器直接接入
- **WHEN** 共享会话运行时及应用外壳装配四类提示控制器
- **THEN** 输入仲裁 SHALL 直接使用对应控制器提供的身份、活跃判定、视图和键盘处理
- **THEN** 系统 SHALL NOT 为每个提示再创建转发相同能力的登记项或输入消费者包装

#### Scenario: 无 surface 的 UI 不冒充阻塞提示
- **WHEN** 瞬时通知提供 fullscreen 浮层视图但不接管键盘
- **THEN** 通知 SHALL 直接满足共同 UI 控制器的适用部分
- **THEN** 它 SHALL NOT 被要求提供阻塞式提示 surface、活跃输入状态或空键盘 handler

#### Scenario: 仅键盘消费者不伪造面板
- **WHEN** 现有输入消费者只接管键盘而不投影 `CommandSurface`
- **THEN** 系统 SHALL NOT 要求该消费者伪造阻塞式提示面板
- **THEN** 共同 UI 控制器协议 SHALL NOT 强制未纳入本次范围的消费者迁移

#### Scenario: 审批和用户问题保持请求结果
- **WHEN** 工具审批命中会话授权缓存或需要等待人工决议，或用户问题等待工具结果
- **THEN** 审批 SHALL 保持原有同步缓存结果或异步人工决议语义
- **THEN** 用户问题 SHALL 按原有规则返回答案或取消的工具结果，SHALL NOT 与审批结果类型合并

#### Scenario: 单项取消与整个队列清理
- **WHEN** 普通审批或用户问题视图收到 Esc，或其父 turn 中断、标签关闭或应用关闭导致取消全部请求
- **THEN** Esc SHALL 按控制器原有语义结算当前请求并按既有 FIFO 规则推进
- **THEN** 全部取消 SHALL 分别结算当前及排队请求各一次，SHALL NOT 遗留未决请求或令旧 surface 复现

#### Scenario: 审批阅读模式的 Esc
- **WHEN** 用户在工具审批的展开阅读模式下按 Esc
- **THEN** 系统 SHALL 先退出阅读模式，SHALL NOT 因该次 Esc 决议或取消审批请求

#### Scenario: 文件选择与自动更新保留自身流程
- **WHEN** 文件选择器或自动更新控制器参与输入
- **THEN** 文件选择 SHALL 继续按原有规则编辑 composer 与文件引用
- **THEN** 自动更新 SHALL 继续由应用级检查、空闲门控、activity tick 和终端清理路径驱动
- **THEN** 两者 SHALL NOT 被要求伪造等待调用方结果的统一 Promise 请求

### Requirement: 输入仲裁链只依赖端口
`ActiveInputResolver` SHALL 只依赖共同 UI 控制器契约、既有通用输入消费者契约及真实所需的窄领域能力，SHALL NOT 导入具体提示控制器类。控制器 MAY 直接处理 `src/types` 定义的终端无关语义目标，SHALL NOT 依赖具体 renderer、屏幕坐标或原始终端协议；pointer router 与输入仲裁 SHALL 继续先校验命中身份、当前 winner 和能力，再派发语义动作。输入优先级 SHALL 保持不变。

#### Scenario: resolver 不导入具体面板类
- **WHEN** 开发者阅读输入仲裁模块
- **THEN** 该模块 SHALL NOT 导入工具审批、用户问题、文件选择或自动更新的具体控制器类
- **THEN** 四类提示 SHALL 通过控制器本身的共同契约参与仲裁

#### Scenario: 控制器接收已验证语义目标
- **WHEN** 鼠标命中审批选项、问题选项或文件选择条目
- **THEN** 指针路由 SHALL 完成帧、身份、优先级与能力校验后派发对应语义目标
- **THEN** 相应控制器 SHALL 直接处理该语义目标，SHALL NOT 接收终端坐标或依赖具体渲染实现

#### Scenario: 未声明滚轮能力
- **WHEN** 用户问题处于活跃状态且没有声明 footer 滚轮能力
- **THEN** 系统 SHALL NOT 为该控制器补一个空滚轮 handler
- **THEN** fullscreen 会话窗口滚轮 SHALL 继续按原有命中规则工作

#### Scenario: 输入优先级不因统一改变
- **WHEN** 多个提示或 fullscreen 会话浮层同时活跃
- **THEN** 解析顺序 SHALL 保持用户问题、工具审批、文件选择、启动更新、fullscreen 会话浮层、subagent 视图、活跃 command session、会话引用准备、本地 surface、model tuning、slash suggestion 与普通 composer fallback
- **THEN** 高优先级面板关闭后 SHALL 按既有规则回落到仍活跃的次高优先级消费者

