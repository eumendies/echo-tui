## MODIFIED Requirements

### Requirement: 帧版本与区域生命周期
系统 SHALL 把区域与产出它的渲染帧绑定：每帧 SHALL 携带单调递增版本号与当帧完整区域集合，新帧 SHALL 使上一帧的区域集合不再参与命中。鼠标报告不携带来源帧标识，系统无法识别一条报告产生于哪一帧，因此命中 SHALL 只使用当前帧的区域集合与匹配当前帧的屏幕定位；当前帧为空、定位与当前帧不匹配或 owner 未注册时，对应区域 SHALL NOT 可命中。所有产生新帧的重绘路径（含会话窗口滚动）SHALL 把新帧交给路由层，SHALL NOT 只更新屏幕而保留旧区域集合。区域 SHALL NOT 跨帧缓存或持久化。

#### Scenario: 迟到事件不作用于旧帧
- **WHEN** 终端在上一帧之后才送达鼠标事件，而当前帧已用新集合替换旧区域
- **THEN** 系统 SHALL 只在当前帧的区域集合上命中该坐标
- **THEN** 旧帧存在但当前帧已不包含的元素 SHALL NOT 被选中或触发

#### Scenario: 滚动后立即点击
- **WHEN** 会话窗口滚动重绘后，用户在滚动前被点击元素所在的行上按下鼠标
- **THEN** 系统 SHALL 以滚动后的可见内容命中
- **THEN** SHALL NOT 触发滚动前位于该行的元素

#### Scenario: 区域随帧重建
- **WHEN** 会话窗口滚动、终端 resize 或内容变化导致可见范围改变
- **THEN** 系统 SHALL 按新可见范围重新产出区域
- **THEN** 已移出可见范围或已裁剪的区域 SHALL NOT 可命中

#### Scenario: 关闭鼠标交互只收走可选交互
- **WHEN** `ui.mouseInteractionEnabled` 为 false
- **THEN** 渲染层 SHALL NOT 为状态栏等可选交互产出区域
- **THEN** fullscreen 会话窗口的滚轮与选区区域 SHALL 照常产出，终端鼠标报告 SHALL 保持启用
