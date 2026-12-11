## 1. 校验实现

- [x] 1.1 新增 `validateCustomDraft(form)`：名称（仅创建）、保留名、description 必填与长度、instructions 必填与体积、tools 与 capability 上限
- [x] 1.2 上限与判定复用 `MAX_SUBAGENT_NAME_CODE_POINTS`、`MAX_CUSTOM_SUBAGENT_DESCRIPTION_CODE_POINTS`、`MAX_CUSTOM_SUBAGENT_BODY_BYTES`、`isValidSubagentName`、`isBuiltinSubagentName`
- [x] 1.3 `beginCreateConfirmation()` 在调用写入端口前校验，失败停在表单
- [x] 1.4 `saveForm()` 在写入前校验，失败清除确认页并回到表单

## 2. 测试

- [x] 2.1 空 description / 空 instructions：停在表单、给出字段级提示、不调用创建端口
- [x] 2.2 补齐必填项后仍能进入二次确认并成功创建
- [x] 2.3 内置保留名与超出能力上限的工具被拦下
- [x] 2.4 既有创建用例补全草稿，保持原有断言意图

## 3. 验证

- [x] 3.1 `npm run typecheck`
- [x] 3.2 `npm test`
- [x] 3.3 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 3.4 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 3.5 真实终端手工走查：新建 Agent 留空 instructions 保存、补齐后创建、保留名、切回只读后的工具冲突
