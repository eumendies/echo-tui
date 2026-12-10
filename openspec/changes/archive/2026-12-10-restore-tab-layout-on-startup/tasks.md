## 1. 类型与持久化

- [x] 1.1 新增 `src/types/tab-layout.ts`：定义布局文件、条目与读写 store 的类型，每个字段带中文 `//` 注释
- [x] 1.2 新增 `src/persistence/tab-layout-store.ts`：按 `transcriptStore.getProjectDir(cwd)` 定位 `tabs.json`，实现原子读、原子写与会话存在性谓词
- [x] 1.3 读取侧做严格校验：schema 版本、顶层字段类型；解析失败或版本不符返回「无布局」而不是抛错
- [x] 1.4 写入失败静默返回失败标志，不抛出；调用方据此跳过，不阻断提交、切换与退出

## 2. 恢复计划

- [x] 2.1 新增 `src/app/fullscreen/tabs/tab-restore.ts`：输入布局与存在性谓词，输出有序可恢复条目与活动下标；待加载登记与布局快照投影同在这个模块
- [x] 2.2 逐条丢弃：会话不存在、字段非法、会话身份重复（保留先出现者）、超出条数上限
- [x] 2.3 整份作废：无任何可恢复条目；活动下标夹取到有效范围
- [x] 2.4 条数上限按 12 实现，超限只保留前面的条目

## 3. 外壳装配与懒加载

- [x] 3.1 `src/app/session-runtime.ts` 新增「只载入会话、不绘制」的入口：内部调用 `AppContext.loadTranscriptSession` 并清空 context usage，不经 `/resume` 的 transcript 端口
- [x] 3.2 `src/app/fullscreen/app.ts` 在装配期读取布局并折算恢复计划，按顺序为每个条目调用 `openTab(条目 cwd)`
- [x] 3.3 外壳在 `TabEntry` 上持有待加载会话与标题快照，活动条目立即载入，其余保持待加载
- [x] 3.4 标签激活路径在目标标签有待加载会话时先完成载入：成功则整屏重建该帧，失败则降级为空标签并投递一次性提示
- [x] 3.5 标签标题投影在待加载标签上使用标题快照，载入后改用会话标题；待加载标签不参与「新会话」占位判定
- [x] 3.6 结构变化（新建、关闭、激活）后写一次布局；`lifecycle === 'created'` 期间一律不写盘
- [x] 3.7 `performShutdown` 在终端交还前写一次权威快照，取值时对待加载条目回退到快照身份与标题
- [x] 3.8 关闭标签时整条记录被移除，待加载身份随之释放，不再占用会话归属
- [x] 3.9 装配期 `shouldPaint` 一律为假：恢复会话触发的授权 sidecar 等副作用重绘不得写终端

## 4. 首帧形态

- [x] 4.1 协调器拆出「只重建、不记观测」的 `renderFullSnapshot`，`renderInitial` 恢复为只画 banner；首帧与激活待加载标签都由外壳调用它，`renderResizeRecovery` 只剩「记 resize 事实 + 重建」
- [x] 4.2 装配期与恢复过程中不写 stdout、不发布指针帧

## 5. 会话归属

- [x] 5.1 `claimSession` 把待加载条目计入「已持有」：命中时激活那个标签并交给它的载入路径，不加载第二份
- [x] 5.2 `isSessionHeldByOther` 把待加载条目计入持有，删除入口据此拒绝删除
- [x] 5.3 核对 `/resume` 与状态栏会话切换在命中待加载会话时的返回结局：浮层关闭、当前标签状态不变、不报失败

## 6. 文档

- [x] 6.1 更新 `docs/tui-architecture.md`：补标签布局落盘位置与写入时机、启动恢复与懒加载、待加载标签的会话归属、首帧分派

## 7. 自动化测试

- [x] 7.1 `test/persistence/tab-layout-store.test.js`：原子写、缺文件、损坏 JSON、版本不符、写失败静默、会话存在性谓词
- [x] 7.2 `test/app/fullscreen/tab-restore.test.js`：顺序与活动下标复原、会话缺失丢弃、重复身份保留先出现者、下标越界夹取、全部丢弃时回退单标签、条数上限；登记表一次激活只消费一次、`/cd` 后不可载入、快照不造标题
- [x] 7.3 断言逐条工作目录被带到计划里，跨分区条目按其自身 cwd 恢复
- [x] 7.4 `test/app/fullscreen/render-coordinator.test.js` 补首帧分派：有历史时首帧为整屏快照，无历史时只画 banner
- [x] 7.5 `test/app/main.test.js` 补 main 级场景：待加载会话被 `/resume` 命中时只切焦点、被删除入口拒绝
- [x] 7.6 同一场景断言标签标题投影：待加载标签使用快照标题，载入后切换为会话标题
- [x] 7.7 运行 `npm run typecheck`、`npm test` 与 `find bin src test scripts -name '*.js' -exec node --check {} \;`

## 8. 手动验证

- [ ] 8.1 开 3 个标签（各带会话），在中间标签 `/cd` 到别的目录后退出，重新启动：顺序、活动标签、各标签目录与会话都复原
- [ ] 8.2 只激活活动标签时启动速度不随标签数线性变慢；首次切到待加载标签能正确重建历史
- [ ] 8.3 删除某个会话 journal 后重启：该条目消失，其余标签照常恢复，没有打不开的空壳标签
- [ ] 8.4 破坏 `tabs.json` 内容与版本号后重启：单标签正常启动，无错误提示
- [ ] 8.5 待加载会话在 `/resume` 中被选中时只切换标签，删除入口拒绝删除
- [ ] 8.6 退出路径（`Ctrl+C`、`Ctrl+D`、自动更新重启）都写入快照；inline 模式与 `--once` 不创建也不改写该文件
