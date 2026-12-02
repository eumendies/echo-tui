## 1. 持久化迁移能力

- [x] 1.1 在 `src/types/transcript.ts` 定义 `TranscriptSessionRelocateResult`（成功携带 sessionId / fromCwd / toCwd，失败区分 `missing` / `conflict` / `failed`），并在 `TranscriptStore` 端口加入 `relocateSession(fromCwd, toCwd, sessionId)`，为每个字段写中文域注释
- [x] 1.2 在 `src/persistence/transcript-store.ts` 实现 `relocateSession`：`isSafeSessionId` 校验、源 journal 首行身份验证、目标路径冲突检查、只改写首行 `cwd` 后按原字节拼接、原地原子改写加一次 rename 完成搬迁、失败时改回原首行
- [x] 1.3 让 `relocateSession` 同步两个分区的 index：从源 index 摘除条目，把源摘要改写新 `cwd` 与文件指纹后写入目标 index 并保留 `titleSource`；源摘要缺失时跳过目标写入由惰性重建兜底；index 失败不影响 journal 迁移结果
- [x] 1.4 让目标分区在迁移前完成 `mkdirSync` 与 `ensureProjectMetadata`，使迁移后立即 `loadSession` 可用
- [x] 1.5 在 `test/persistence/transcript-store.test.js` 覆盖：成功迁移、首行 cwd 改写与其余行字节一致、subagent 历史字段不变、源缺失、首行 cwd 不匹配、目标冲突、index 双向同步、迁移后可继续 `appendSession`

## 2. sidecar 跟随

- [x] 2.1 在 `src/app/create-app.ts` 的 `SessionApprovalsLifecycle` 实现中加入授权 sidecar 迁移动作，复用 `sessionApprovalsStore` 的 `read` + `write` + `remove`，失败静默
- [x] 2.2 在 `src/app/state/app-context.ts` 的 `SessionApprovalsLifecycle` 类型中加入对应动作，并在切换事务中调用
- [x] 2.3 在切换事务中用 `sessionModelSettingsStore` 的 `read` + `write` + `remove` 迁移 model/effort sidecar，失败静默
- [x] 2.4 在 `test/persistence/session-model-settings-store.test.js` 与 `test/persistence/session-approvals-store.test.js` 补一条用例，验证按显式 from/to cwd 组合 read/write/remove 后目标可读、源不可读

## 3. cwd 运行期切换

- [x] 3.1 把 `src/agent/loop-runtime/agent-loop-runtime.ts` 的 `cwd` 参数类型放宽为 `string | (() => string)`，在 `runAgentLoop` 开头取一次 `runCwd` 快照并向下传递字符串
- [x] 3.2 把模块顶部的 `cwdHash` 常量改为 run 内 `createUsageCwdHash(runCwd)`，确认 provider usage 写入使用该值
- [x] 3.3 把 `src/app/main.ts` 的 `createAgentLoopRuntime` 与 `createLifecycleHookDispatcher` 改为传 `process.cwd` 函数引用（hooks 用 `() => process.cwd()`），并保持 `createDebugContext` 的启动期快照
- [x] 3.4 在 `src/app/create-app.ts` 把 `new AppContext(..., process.cwd, ...)` 显式写成 `() => process.cwd()`，使"运行期读取"这一意图在装配处可读
- [x] 3.5 在 `src/app/state/app-context.ts` 实现 `switchCwd(toCwd)` 事务：捕获 from/sessionId → `relocateSession` → 迁移两个 sidecar → `process.chdir` → 复用 `loadTranscriptSession` → 空会话分支只 chdir → 返回结构化结果
- [x] 3.6 确认 `switchCwd` 失败路径不改变 cwd、不改会话指针、不写 notice；目标等于当前目录时短路返回"已在目标目录"
- [x] 3.7 在 `test/app/app-context.test.js` 覆盖：迁移后 `getCurrentCwd` 为新目录、可继续提交、空会话只切目录、迁移失败时 cwd 与会话不变

## 4. `/cd` 命令

- [x] 4.1 在 `src/types/command/host.ts` 的 `CommandHostApp` 加入 `workspace` 域（读取当前目录、执行切换事务），字段写中文注释
- [x] 4.2 新建 `src/app/command/workspace-command-port.ts`：解析 `~` 与相对路径、`statSync` 目录校验、把失败折算成脱敏中文原因、调用 `appContext.switchCwd`，并在成功时触发整屏重建
- [x] 4.3 在 `src/app/command/command-host.ts` 装配 `workspace` 端口
- [x] 4.4 新建 `src/commands/cd-command-handler.ts`：`match` 用 `/^\/cd(?:\s|$)/`，无参数展示用法与当前目录，成功结果展示最终目录与迁移结论，失败展示原因；通过 `host.transcript.append` 落一条含来源与目标目录的 `local_notice`
- [x] 4.5 确认 handler 不声明 `allowDuringAssistantTurn`，并保持空会话与"已在目标目录"两条路径不写 notice
- [x] 4.6 在 `src/commands/resolve-slash-command.ts` 注册 `/cd`（位置与 `/fork`、`/resume` 同组），确认 slash suggestion 与 descriptors 自动带上名称和说明
- [x] 4.7 新建 `test/commands/cd-command-handler.test.js`：匹配边界（`/cdx` 不命中）、`~` 与相对路径解析、非目录失败、无参数用法、成功落一条 notice、失败与空会话不落 notice

## 5. 迁移后行为

- [x] 5.1 在 `/cd` 成功路径调用 `stopSessionTasks(leavingSessionId)`，复用 `session_cleanup` 原因，且 `stopSessionTasks` 失败不影响迁移结果
- [x] 5.2 确认空会话迁移目录同样按离开源会话处理受管任务
- [x] 5.3 确认迁移成功后的 `clearContextUsage` 生效，状态行与 `/context` 不展示旧目录 usage

## 6. 文档与验证

- [x] 6.1 更新 `docs/tui-architecture.md` 的命令表与工作目录语义说明
- [x] 6.2 更新 `docs/configuration.md` 中会话分区、sidecar 与 `/resume` 相关段落，说明 `/cd` 会迁移 journal 与 sidecar 但不迁移文件系统与历史 usage
- [x] 6.3 在 `/help` surface 补充 `/cd` 与迁移语义
- [x] 6.4 运行 `npm run typecheck`
- [x] 6.5 运行 `npm test`
- [x] 6.6 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [ ] 6.7 手动验证：有历史会话时 `/cd` 到另一目录、新目录 `/resume` 可见可恢复、原目录 `/resume` 不可见、model/effort 与已批准工具延续、banner 与 `/tasks` 正确、shell mode 与工具相对路径落在新目录、响应期 `/cd` 被挡住
