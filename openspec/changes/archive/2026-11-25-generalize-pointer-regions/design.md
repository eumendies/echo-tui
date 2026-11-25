## Context

鼠标交互是逐轮叠加长出来的：

- `FooterHitRegion` / `FooterWheelRegion` 用 footer 相对行，服务于 command surface 的双栏列表与右栏预览。
- `FooterPointerSnapshot.originRow` 是 fullscreen 引入的免 CPR 定位。
- `viewportWheelRegions` + `onViewportWheel` 是上一轮为会话视口滚轮临时加的旁路。

三套东西并存，导致：新增一个交互要决定"走哪条路"；控制器上挂的具体回调越来越多；会话窗口内的控件根本没有位置可放。

同时 fullscreen 已经确定要逐面分化 UI（composer 控件、transcript 折叠、滚动条），因此需要一个与具体交互解耦的通用缝。

## Goals / Non-Goals

**Goals**

- 一个统一的区域协议：位置 + 语义目标 + hover 语义 + 归属，跨 footer 与窗口两种坐标空间。
- 一个路由层：只做"坐标 → 区域 → owner"的机械工作，不理解任何业务。
- 一个注册表：新增交互只需注册 handler + 输出区域，不修改路由。
- command 鼠标行为逐字不变。

**Non-Goals**

- 不新增 UI，不实现「回到底部」与 transcript 折叠（后续 change）。
- 不做动态注册/注销，不改键盘优先级链。
- 不改 `FooterMouseTarget` 的既有 8 个变体。

## Decisions

### D1. owner 表示 UI 归属，不表示作用对象

`owner` 回答"这块 UI 谁画的、谁定义它的行为"，而不是"它作用在哪个区域"。

例：「回到底部」按钮画在 composer 旁边、由 composer 决定显隐与反馈，所以 owner 是 `composer`；它让会话视口滚动，那是通过注入的 viewport 端口完成的**能力**，不影响归属。同理，会话窗口里的折叠按钮 owner 是 `transcript`，即使它改变的是某条 record 的显示高度。

这条规则避免了"owner 按作用对象命名"导致的反复改名，也让 handler 的职责边界稳定：一个 handler 只关心自己那块 UI 的控件。

### D2. command 载荷复用 `FooterMouseTarget`

command 区域的 target 形如 `{kind: 'command', target: FooterMouseTarget}`，内嵌现有 8 个变体。这样 command 适配器是一次直传，8 种 surface 的鼠标语义零迁移，测试断言值不变。

代价是 `PointerTarget` 里多了一层嵌套；收益是把"行为等价"从"需要逐项验证"降级为"类型上就是同一份数据"。

### D3. 两套坐标空间，单点归一

`PointerFrame` 携带两组区域：

- `footerRegions`：行相对 footer（0-based）。现有 surface 全部沿用，`renderFooterLayout` 的 `offsetHitRegions` / `constrainLayoutTail` 裁剪逻辑不变。
- `screenRegions`：行列绝对（1-based）。fullscreen 的窗口内控件使用。

归一化只在 router 命中前发生一次：`footer 相对行 = event.row - footerTopRow`（两边都是 1-based 屏幕绝对行，相减得到 0-based 相对行）。

**为什么不统一成绝对坐标**：那需要让每个 surface 知道自己在整屏中的位置，等于把布局知识下沉到所有渲染函数，改动面与回归风险都远大于收益。

### D4. 注册表 + command 适配器

```text
region.owner ──> registry.resolve(owner) ──> handler.handlePointer(target, phase)
                  ├─ 精确 id 命中
                  └─ 否则按注册顺序尝试 handler.matches(owner)
```

`matches` 用来解析无法枚举的稳定身份：command 区域的 owner 是当前 session 身份，适配器的 `matches` 直接比对 live consumer id，因此"身份不匹配就丢弃"这条语义只有一处实现，同时它也是鼠标报告模式推导的判定依据。

未解析出处理器的 owner 直接忽略（等价于现在"interactionId 与 consumer 不符就丢弃"）。command 用一个常驻适配器：

`PointerFrame` 的字段都带空间前缀，避免"同一个 cursorRow 在不同层含义不同"：`footerCursorRow` / `footerCursorColumn` 是 footer 内 0-based 光标位置，`footerTopRow` 是 footer 首行的屏幕绝对 1-based 行，`footerTopStable` 表示 footer 顶部物理位置未变（可复用既有校准）。

```ts
register({
  id: 'command',
  handlePointer(target, phase) {
    const consumer = resolver.getPointerConsumer();
    if (!consumer || target.kind !== 'command') return;
    consumer.handlePointer?.(target.target, phase === 'activate');
  }
});
```

因此 `activeInputResolver` 退回它本来的职责（键盘优先级），指针只在适配器内部依赖它。

### D5. hover 二分：select 与 highlight

- `select`：转发 handler。现有列表"hover 即移动选中"依赖这条。
- `highlight`：router 只记录由 `owner` + 语义目标派生的去重键并请求重绘，不改变任何业务状态。

回流的通道是 `RenderState.hoveredRegionId`（可选字段，填入上述去重键），渲染层据此加高亮。这样渲染层保持纯函数，hover 也不产生业务副作用。

"请求重绘"是本次唯一新增的回调（`requestRender`），且是通用能力，不随控件增长。

### D6. 命中顺序

- `screenRegions` 与 `footerRegions` 在屏幕上不相交，不需要跨类优先级。
- 同类内**数组顺序即层级，后写出的在上**，命中时倒序遍历。
- 滚轮：footer 滚轮区域优先于 screen 滚轮区域（保住 `/resume`、`/diff` 右栏与 file picker 的既有优先权）。
- 未命中：消费事件、不派发、清 hover。

### D7. 鼠标报告模式由区域推导

- 存在可执行点击区域 → `move`（`1003 + 1006`，需要 hover）
- 仅存在滚轮区域 → `buttons`（`1000 + 1006`）
- 都没有 → `off`

`ui.mouseInteractionEnabled` 关闭时渲染层不产出任何区域，因此自然落到 `off`，与现状一致。

### D8. 区域必须是可序列化数据

区域不含闭包、不含函数、不含 AppContext 引用。所有动作都通过 target 表达，由 handler 解释。这是"渲染层保持纯函数、router 可单测"的前提，也是 inline / fullscreen 能共用区域产出的原因。

### D9. 帧发布只有一个入口

区域集合与屏幕内容属于同一帧，因此任何重绘都必须经协调器发布新帧：普通绘制、批量投影、破坏性重绘、以及 fullscreen 的会话窗口滚动。滚动曾经直接由鼠标处理器写到终端，屏幕更新了但命中表还停在上一帧；等 transcript 出现滚动敏感控件（折叠按钮）就会点到别的元素。因此滚动也走 `renderCoordinator`，由它调用 renderer 并把新帧交给 router。

## Risks / Trade-offs

- [风险] 区域协议改动触及所有 footer surface → 全部是字段改名（`interactionId`→`owner`、`hitRegions`→`footerRegions`、`target` 包一层），并用现有断言锁定行为不变。
- [风险] 一次性替换控制器可能引入回归 → 分步迁移：先建协议与注册表，再迁 command，再迁滚轮，最后删旧字段；每步跑全量测试。
- [风险] 屏幕绝对区域不经过 CPR 校验，错误坐标可能误触 → 命中只使用当前帧区域集合，区域每帧重建、从不跨帧缓存；终端坐标错误导致的误触范围限于当帧可见元素。
- [风险] hover 高亮每次移动都触发重绘，可能抖动 → 去重键由 `owner` 与语义目标派生，只有真正跨越区域边界才重绘；帧内行 diff 让实际写入最小。
- [权衡] 保留两套坐标空间，长期看仍需维护两个归一分支 → 相比把布局知识下沉到所有 surface，这个成本可接受；等 fullscreen 完全接管 transcript 渲染时可以再收敛。

## Migration Plan

1. 新增 `src/types/pointer.ts` 与 `handler-registry.ts`，不接线。
2. `FooterPointerController` → `PointerRouter`：先保留旧字段兼容，跑通新旧两条路径。
3. footer 区域改名并包一层 `{kind:'command'}`，接上 command 适配器；删除旧字段。
4. fullscreen 的 `viewportWheelRegions` → `screenRegions` 的 wheel target；删除 `onViewportWheel`。
5. 增加 `hoveredRegionId` 与 `requestRender`。
6. 删除 `FooterPointerSnapshot` 等旧类型。

回滚策略：整个 change 落在单一 feature 分支上，未合入 `dev` 前可直接丢弃分支。

## Open Questions

- ~~`hoveredRegionId` 是否需要带上 owner~~ → 已决定：去重键由 `owner` 与语义目标派生（`owner:target`），identity 不单独存储。
- 是否需要在协议里预留 `cursor` 语义（未来终端支持指针形状时可映射）？
