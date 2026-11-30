# fullscreen-effort-surface Specification

## Purpose
定义 fullscreen 后端 `/effort` 的全宽贴底 footer surface：applied/selected 分离、渐变轨道与档位说明、键盘预览/应用、轨道与标签鼠标预览、极小终端降级，以及 inline scale surface 的隔离边界。

## Requirements
### Requirement: fullscreen `/effort` 使用全宽贴底 footer surface
fullscreen 后端 SHALL 将无参数 `/effort` 投影为全宽贴底 `effort` footer surface，而不是共享 scale 卡片或整屏 page。surface SHALL 保留上方 transcript，SHALL NOT 占满整屏，SHALL NOT 渲染 composer、全局 status line 或 footer 首行槽位。surface SHALL 使用安全渲染宽度，SHALL NOT 绘制圆角边框；surface 可见行数 SHALL 至少为 4 行且不超过 7 行，transcript 可见行数 SHALL 至少保留 `MIN_TRANSCRIPT_ROWS`。极小终端放不下 surface 与 transcript 保底时 SHALL 退化为单行尺寸提示，并保持 Esc 关闭可用。

#### Scenario: fullscreen 打开 effort surface
- **WHEN** fullscreen 后端执行无参数 `/effort` 且存在有效 effort 配置
- **THEN** 系统 SHALL 打开 `effort` command surface
- **THEN** surface SHALL 贴住 footer 底部并保留上方 transcript
- **THEN** 系统 SHALL NOT 渲染圆角边框、composer 或全局 status line

#### Scenario: 关闭后恢复普通 footer
- **WHEN** 用户按 Enter 应用或按 Esc 取消
- **THEN** 系统 SHALL 关闭 effort command session
- **THEN** 下一次绘制 SHALL 恢复普通 composer 与 status line

#### Scenario: 极小终端
- **WHEN** 终端宽度小于 28 列或 footer 预算不足以容纳最小 effort surface
- **THEN** surface SHALL 只显示一行尺寸提示与 Esc 关闭说明
- **THEN** 帧长 SHALL 仍恰好等于终端行数

### Requirement: effort 面板的视觉投影
effort surface SHALL 使用主题 `codeBackground` 铺满整行，并保留与 fullscreen context surface 同档的左右 gutter。标题行 SHALL 显示 `/effort`，宽度允许时附加当前模型名；右侧 SHALL 显示 `当前 <APPLIED>`，其中 APPLIED 是已应用档位而不是预览档位。轨道 SHALL 使用 `◂` / `▸`、`●` 档位点和 `◉` 当前 knob；已走过轨道 SHALL 使用 `accentDeep` 到 `accentStrong` 的渐变，未走过轨道 SHALL 使用 `railOff`。轨道下方 SHALL 显示档位短标签，宽度足够时显示全部档位，放不下时只显示当前预览档位。说明行 SHALL 显示当前预览档位的 description，并按内区宽度裁剪。末行 SHALL 使用与 inline scale surface 相同的共享文案 `Enter 应用 · ←/→ 调整 · Esc 取消`，窄屏 SHALL 按安全宽度裁剪同一条提示。任一渲染行 SHALL NOT 超出安全渲染宽度。

#### Scenario: 宽屏显示完整轨道与全部档位
- **WHEN** effort surface 在足够宽的全屏终端中渲染
- **THEN** 标题 SHALL 显示 `/effort · <model>` 与 `当前 <APPLIED>`
- **THEN** 轨道 SHALL 显示 `◂`、`▸`、`●`、`◉` 与渐变轨道
- **THEN** 标签行 SHALL 显示全部大写档位并高亮当前预览档位
- **THEN** 说明行 SHALL 显示当前预览档位的 description

#### Scenario: 窄屏只保留当前档位标签
- **WHEN** 内区宽度不足以同时放下全部档位标签
- **THEN** 标签行 SHALL 只显示当前预览档位
- **THEN** 轨道、档位点和 `◉` SHALL 继续完整显示

#### Scenario: 已应用值与预览值分离
- **WHEN** appliedIndex 与 selectedIndex 不同
- **THEN** 标题右侧 SHALL 继续显示 appliedIndex 对应的档位
- **THEN** `◉`、标签高亮与说明行 SHALL 使用 selectedIndex 对应的档位

### Requirement: effort 面板的键盘语义
effort surface 活跃时，`Left` 与 `Right` SHALL 在有效档位范围内移动 `selectedIndex` 并在首尾停住，SHALL NOT 写入配置。`Enter` SHALL 调用既有 `selectEffort` 语义应用当前预览档位，成功后关闭 command session，失败时 SHALL 保留 effort surface 或打开既有安全 error surface。`Esc` SHALL 关闭 command session 且不写入配置。surface SHALL NOT 提供 demo 的关闭态、Tab 重开或二次提交路径。

#### Scenario: 方向键只预览
- **WHEN** effort surface 活跃且用户按下 Left 或 Right
- **THEN** 系统 SHALL 只更新 `selectedIndex`
- **THEN** `appliedIndex` 与持久化 effort SHALL 保持不变

#### Scenario: Enter 应用并关闭
- **WHEN** effort surface 活跃且用户按下 Enter
- **THEN** 系统 SHALL 保存当前预览档位到当前 session
- **THEN** 系统 SHALL 关闭 command session 并恢复普通 footer

#### Scenario: Esc 取消
- **WHEN** effort surface 活跃且用户按下 Esc
- **THEN** 系统 SHALL 关闭 command session
- **THEN** 系统 SHALL 保持已应用 effort 与配置不变

### Requirement: effort 轨道与标签的鼠标预览
当 `ui.mouseInteractionEnabled` 为 true 时，effort surface SHALL 为轨道分段和可见档位标签发布 footer 坐标的 `command_effort_index` 点击区域，命中范围 SHALL 只覆盖可见轨道或标签。hover 与左键 activate SHALL 都把 `selectedIndex` 移到目标档位并保持 surface，SHALL NOT 调用 `selectEffort`、关闭 session 或修改持久化配置。越界、不可见或 stale target SHALL NOT 修改 session。鼠标开关关闭时 SHALL NOT 发布这些区域。transcript 的视口滚轮 SHALL 不受 effort surface 影响。

#### Scenario: hover 轨道预览档位
- **WHEN** 用户将鼠标移动到可见轨道分段或档位标签
- **THEN** 系统 SHALL 把 `selectedIndex` 设为该目标档位
- **THEN** 系统 SHALL 继续显示 effort surface，SHALL NOT 写入配置

#### Scenario: 点击只移动预览
- **WHEN** 用户左键点击可见轨道分段或档位标签
- **THEN** 系统 SHALL 只移动预览档位
- **THEN** 提交仍 SHALL 只由 Enter 触发

#### Scenario: 无效命中
- **WHEN** 命中 target 的 index 越界或对应档位已不存在
- **THEN** 系统 SHALL 忽略该次命中
- **THEN** 当前 appliedIndex、selectedIndex 与 session SHALL 保持不变

### Requirement: inline 与共享 scale surface 不受影响
inline 后端的 `/effort` SHALL 继续使用现有 `scale` command surface，并保持既有边框、slider、键盘-only 与持久化语义。fullscreen 专属 `effort` surface SHALL NOT 改变 inline 输出、共享 `EffortCommandHandler` 的 `/effort <级别>` 参数路径、配置错误 surface 或保存失败 surface。

#### Scenario: inline 继续使用 scale
- **WHEN** inline 后端执行无参数 `/effort`
- **THEN** 系统 SHALL 打开现有 scale surface
- **THEN** 系统 SHALL NOT 打开 fullscreen effort surface
- **THEN** 系统 SHALL NOT 为该 scale surface 发布 pointer hit region

#### Scenario: 带参数路径不变
- **WHEN** 用户执行 `/effort <级别>`
- **THEN** fullscreen 与 inline 都 SHALL 复用既有直接设置语义
- **THEN** 系统 SHALL NOT 打开 fullscreen effort surface
