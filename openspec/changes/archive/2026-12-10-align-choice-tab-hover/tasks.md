## 1. 区域与语义

- [x] 1.1 `FooterClickCandidate` 增加可选的 hover 语义，并在注释里写明取值优先级
- [x] 1.2 盖章层按「候选 > 布局 > 缺省 `select`」产出区域，现有候选不声明时输出逐字节不变
- [x] 1.3 确认路由层无需改动：`highlight` 仍是"只记录身份并请求重绘"，`select` 仍是"派发一次 hover"

## 2. 渲染

- [x] 2.1 `render/footer/hover.ts` 增加片段级 hover 底色，复用行版的分段重压逻辑
- [x] 2.2 inline choice card：tab 候选声明 `highlight`，非激活 tab 按 hover 身份铺片段底色
- [x] 2.3 fullscreen question surface：tab 行接入 hover 上下文，非激活 tab 铺同一底色
- [x] 2.4 fullscreen 默认 choice surface 共用同一 tab 渲染函数，一并生效
- [x] 2.5 `renderFullscreenFooterSurface` 把 `hoveredRegionId` 与归属身份传给 question / default 分支
- [x] 2.6 激活 tab 不叠加 hover 底色；窄终端 tab 被裁剪时不发布区域

## 3. 交互

- [x] 3.1 确认 hover 不切题：`currentTabIndex`、校验信息、焦点选项与 Other 草稿都不变
- [x] 3.2 确认左键点击仍切换到该 tab / 提交页，键盘 `Tab` 行为不变
- [x] 3.3 确认选项仍是 `select`：hover 移动焦点条，点击执行既有确认或勾选

## 4. 测试

- [x] 4.1 断言 tab 区域声明 `highlight`、选项区域仍是 `select`
- [x] 4.2 断言 hover 身份只改 tab 视觉：当前题、草稿与校验信息不变，且不派发处理器
- [x] 4.3 断言点击 tab 才切换，且提交页 tab 同样生效
- [x] 4.4 断言无 hover 时两种后端都不出现悬停底色，可见文本与有 hover 时一致
- [x] 4.5 断言片段底色不越出 tab 文本：边框列与其余行底色保持原样
- [x] 4.6 运行 `npm run typecheck`、`npm test` 与 `find bin src test scripts -name '*.js' -exec node --check {} \;`

## 5. 文档与验证

- [x] 5.1 更新 `docs/tui-architecture.md`：hover 语义的取值优先级，tab strip 声明 `highlight`
- [x] 5.2 `openspec validate align-choice-tab-hover --strict`
- [x] 5.3 手动验证：多题问卷划过 tab 不切题、点击切换、选项 hover 仍移动焦点、窄终端与 resize 不异常
