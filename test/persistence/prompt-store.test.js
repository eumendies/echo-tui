const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createPromptStore,
  normalizePromptBody,
  normalizePromptName,
  validatePromptDraft
} = require('../../src/persistence/prompt-store');

function withTemporaryStore(callback) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-prompts-'));
  const storagePath = path.join(dir, '.echo', 'prompts.json');

  try {
    return callback({dir, storagePath});
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

function fixedClock(...timestamps) {
  let index = 0;
  return () => new Date(timestamps[Math.min(index++, timestamps.length - 1)]);
}

test('缺失文件视为空列表，首次保存创建父目录与版本化文件', () => {
  withTemporaryStore(({storagePath}) => {
    const store = createPromptStore({storagePath, getNow: fixedClock('2026-12-08T01:00:00.000Z')});
    assert.deepEqual(store.read(), {ok: true, prompts: []});
    assert.equal(fs.existsSync(storagePath), false);

    const saved = store.save({name: 'pr-notes', description: '生成 PR 说明', body: '  按「变更摘要」「测试」分节。\r\n只写已核实信息。  '});

    assert.deepEqual(saved, {
      ok: true,
      prompts: [{
        name: 'pr-notes',
        description: '生成 PR 说明',
        body: '按「变更摘要」「测试」分节。\n只写已核实信息。',
        createdAt: '2026-12-08T01:00:00.000Z',
        updatedAt: '2026-12-08T01:00:00.000Z'
      }]
    });
    assert.deepEqual(JSON.parse(fs.readFileSync(storagePath, 'utf8')), {version: 1, prompts: saved.prompts});
  });
});

test('新增追加到末尾，编辑保持位置，改名移除旧名', () => {
  withTemporaryStore(({storagePath}) => {
    const store = createPromptStore({
      storagePath,
      getNow: fixedClock('2026-12-08T01:00:00.000Z', '2026-12-08T02:00:00.000Z', '2026-12-08T03:00:00.000Z')
    });
    store.save({name: 'alpha', body: 'A'});
    store.save({name: 'beta', body: 'B'});
    store.save({name: 'gamma', body: 'C'});

    const edited = store.save({name: 'beta', previousName: 'beta', body: 'B2'});
    assert.deepEqual(edited.prompts.map((prompt) => prompt.name), ['alpha', 'beta', 'gamma']);
    assert.equal(edited.prompts[1].body, 'B2');
    assert.equal(edited.prompts[1].createdAt, '2026-12-08T02:00:00.000Z');
    assert.equal(edited.prompts[1].updatedAt, '2026-12-08T03:00:00.000Z');
    // 编辑既有条目必须保留创建时间，只有 updatedAt 前进。
    assert.equal(edited.prompts[0].updatedAt, '2026-12-08T01:00:00.000Z');

    const renamed = store.save({name: 'delta', previousName: 'beta', body: 'B2'});
    assert.deepEqual(renamed.prompts.map((prompt) => prompt.name), ['alpha', 'delta', 'gamma']);
    assert.deepEqual(store.read().prompts.map((prompt) => prompt.name), ['alpha', 'delta', 'gamma']);
  });
});

test('删除移除条目并返回剩余列表；删除不存在的名称明确失败', () => {
  withTemporaryStore(({storagePath}) => {
    const store = createPromptStore({storagePath, getNow: fixedClock('2026-12-08T01:00:00.000Z')});
    store.save({name: 'alpha', body: 'A'});
    store.save({name: 'beta', body: 'B'});

    assert.deepEqual(store.remove('alpha').prompts.map((prompt) => prompt.name), ['beta']);
    assert.deepEqual(store.remove('alpha'), {ok: false, error: '要删除的预设 /alpha 不存在'});
    assert.equal(store.remove('beta').prompts.length, 0);
  });
});

test('名称、描述与正文的格式和长度在写入前被拒绝，文件保持原样', () => {
  withTemporaryStore(({storagePath}) => {
    const store = createPromptStore({storagePath, getNow: fixedClock('2026-12-08T01:00:00.000Z')});
    store.save({name: 'alpha', body: 'A'});
    const before = fs.readFileSync(storagePath, 'utf8');

    assert.deepEqual(store.save({name: '', body: 'A'}), {ok: false, error: '请填写调用命令', field: 'name'});
    assert.deepEqual(store.save({name: 'Release Notes', body: 'A'}), {ok: false, error: '调用命令仅限小写字母、数字和单个连字符', field: 'name'});
    assert.deepEqual(store.save({name: 'release_notes', body: 'A'}), {ok: false, error: '调用命令仅限小写字母、数字和单个连字符', field: 'name'});
    assert.deepEqual(store.save({name: 'a'.repeat(33), body: 'A'}), {ok: false, error: '调用命令最多 32 个字符', field: 'name'});
    assert.deepEqual(store.save({name: 'beta', description: 'd'.repeat(121), body: 'A'}), {ok: false, error: '描述最多 120 个字符', field: 'description'});
    assert.deepEqual(store.save({name: 'beta', body: '   '}), {ok: false, error: '请填写正文', field: 'body'});
    assert.deepEqual(store.save({name: 'beta', body: 'x'.repeat(20_001)}), {ok: false, error: '正文最多 20000 个字符', field: 'body'});
    assert.deepEqual(store.save({name: 'alpha', body: 'A'}), {ok: false, error: '/alpha 已被另一条预设占用', field: 'name'});
    assert.deepEqual(store.save({name: 'beta', previousName: 'missing', body: 'A'}), {ok: false, error: '要编辑的预设 /missing 不存在'});
    assert.equal(fs.readFileSync(storagePath, 'utf8'), before);
  });
});

test('允许名称带前导斜杠：从命令文本粘贴时归一为去掉斜杠的名称', () => {
  withTemporaryStore(({storagePath}) => {
    const store = createPromptStore({storagePath, getNow: fixedClock('2026-12-08T01:00:00.000Z')});
    assert.equal(store.save({name: '/pr-notes', body: 'A'}).prompts[0].name, 'pr-notes');
    assert.equal(normalizePromptName(' /release-notes '), 'release-notes');
  });
});

test('无效 JSON、版本不符、条目结构错误与重复名称都返回诊断且不被覆盖', () => {
  withTemporaryStore(({storagePath}) => {
    fs.mkdirSync(path.dirname(storagePath), {recursive: true});
    const cases = [
      ['{not json', /Unexpected|JSON/u],
      [JSON.stringify({version: 2, prompts: []}), /预设文件版本必须是 1/u],
      [JSON.stringify({version: 1}), /缺少 prompts 数组/u],
      [JSON.stringify({version: 1, prompts: [{name: 'a-b', body: '', createdAt: 't', updatedAt: 't'}]}), /body 不能为空/u],
      [JSON.stringify({version: 1, prompts: [{name: 'Bad', body: 'x', createdAt: 't', updatedAt: 't'}]}), /kebab-case/u],
      [JSON.stringify({
        version: 1,
        prompts: [
          {name: 'a', body: 'x', createdAt: 't', updatedAt: 't'},
          {name: 'a', body: 'y', createdAt: 't', updatedAt: 't'}
        ]
      }), /重复名称/u]
    ];

    for (const [content, pattern] of cases) {
      fs.writeFileSync(storagePath, content, 'utf8');
      const store = createPromptStore({storagePath});
      const result = store.read();

      assert.equal(result.ok, false);
      assert.match(result.error, pattern);
      // 读取失败时保存必须拒绝写入，否则会把用户手改的文件覆盖成空列表。
      assert.equal(store.save({name: 'alpha', body: 'A'}).ok, false);
      assert.equal(fs.readFileSync(storagePath, 'utf8'), content);
    }
  });
});

test('签名不变时复用上次读取结果，保存后失效并重新读盘', () => {
  withTemporaryStore(({storagePath}) => {
    const store = createPromptStore({storagePath, getNow: fixedClock('2026-12-08T01:00:00.000Z')});
    store.save({name: 'alpha', body: 'A'});

    let reads = 0;
    const counting = createPromptStore({
      storagePath,
      getNow: fixedClock('2026-12-08T02:00:00.000Z'),
      readFile(filePath, encoding) {
        reads += 1;
        return fs.readFileSync(filePath, encoding);
      }
    });

    assert.equal(counting.read().ok, true);
    assert.equal(counting.read().ok, true);
    assert.equal(reads, 1);

    // 外部写入改变签名后必须重新读取。
    fs.writeFileSync(storagePath, JSON.stringify({version: 1, prompts: []}), 'utf8');
    assert.deepEqual(counting.read(), {ok: true, prompts: []});
    assert.equal(reads, 2);

    // 本进程保存后签名可能不变，因此必须显式失效。
    counting.save({name: 'beta', body: 'B'});
    assert.deepEqual(counting.read().prompts.map((prompt) => prompt.name), ['beta']);
    assert.equal(reads, 3);
  });
});

test('写盘失败返回中文原因且不破坏原文件', () => {
  withTemporaryStore(({storagePath}) => {
    const store = createPromptStore({storagePath, getNow: fixedClock('2026-12-08T01:00:00.000Z')});
    store.save({name: 'alpha', body: 'A'});
    const before = fs.readFileSync(storagePath, 'utf8');
    const failing = createPromptStore({
      storagePath,
      writeFile() {
        throw new Error('ENOSPC: no space left on device');
      }
    });

    const result = failing.save({name: 'beta', body: 'B'});
    assert.equal(result.ok, false);
    assert.match(result.error, /ENOSPC/u);
    assert.equal(fs.readFileSync(storagePath, 'utf8'), before);
  });
});

test('可恢复的读取失败不进入缓存：文件恢复后可以重试并继续保存', () => {
  withTemporaryStore(({storagePath}) => {
    const seed = createPromptStore({storagePath, getNow: fixedClock('2026-12-08T01:00:00.000Z')});
    seed.save({name: 'alpha', body: 'A'});

    let failed = false;
    const store = createPromptStore({
      storagePath,
      readFile(filePath, encoding) {
        if (!failed) {
          failed = true;
          const error = new Error('EACCES: permission denied');
          error.code = 'EACCES';
          throw error;
        }

        return fs.readFileSync(filePath, encoding);
      }
    });

    const first = store.read();
    assert.equal(first.ok, false);
    assert.match(first.error, /EACCES/u);

    // 文件没有变化（签名相同），恢复权限后必须重试而不是复用上一次的失败。
    assert.deepEqual(store.read().prompts.map((prompt) => prompt.name), ['alpha']);
    assert.equal(store.save({name: 'beta', body: 'B'}).ok, true);
  });
});

test('原子替换失败时清理临时文件，不留下含正文的残留', () => {
  withTemporaryStore(({storagePath}) => {
    const failing = createPromptStore({
      storagePath,
      rename() {
        throw new Error('EXDEV: cross-device link');
      }
    });

    const result = failing.save({name: 'alpha', body: '敏感正文'});
    assert.equal(result.ok, false);
    assert.match(result.error, /EXDEV/u);

    const directory = path.dirname(storagePath);
    assert.deepEqual(fs.existsSync(directory) ? fs.readdirSync(directory) : [], []);
  });
});

test('格式诊断带中文前缀与文件路径', () => {
  withTemporaryStore(({storagePath}) => {
    fs.mkdirSync(path.dirname(storagePath), {recursive: true});
    fs.writeFileSync(storagePath, '{not json', 'utf8');

    const broken = createPromptStore({storagePath}).read();
    assert.equal(broken.ok, false);
    assert.match(broken.error, /^预设文件格式错误（/u);
    assert.ok(broken.error.includes(storagePath), broken.error);
    assert.match(broken.error, /JSON 解析失败/u);

    fs.writeFileSync(storagePath, JSON.stringify({version: 1, prompts: [{name: 'a', body: ''}]}), 'utf8');
    const invalidEntry = createPromptStore({storagePath}).read();
    assert.match(invalidEntry.error, /预设条目 #1 的 body 不能为空/u);
    assert.ok(invalidEntry.error.includes(storagePath), invalidEntry.error);
  });
});

test('控制序列在存储层原样保留：内容不被篡改，只在终端投影时清洗', () => {
  withTemporaryStore(({storagePath}) => {
    const store = createPromptStore({storagePath, getNow: fixedClock('2026-12-08T01:00:00.000Z')});
    store.save({name: 'alpha', description: '说明\u001b[2J', body: '正文\u001b]0;pwned\u0007继续'});

    const raw = JSON.parse(fs.readFileSync(storagePath, 'utf8')).prompts[0];
    assert.equal(raw.description, '说明\u001b[2J');
    assert.equal(raw.body, '正文\u001b]0;pwned\u0007继续');
    // 正文会原样发给模型，清洗只发生在渲染层。
    assert.equal(store.read().prompts[0].body, '正文\u001b]0;pwned\u0007继续');
  });
});

test('草稿校验给出字段与中文原因，正文换行归一为 \\n', () => {
  assert.deepEqual(validatePromptDraft({name: 'a', body: 'x'}), null);
  assert.deepEqual(validatePromptDraft({name: '', body: 'x'}), {field: 'name', message: '请填写调用命令'});
  assert.deepEqual(validatePromptDraft({name: 'a b', body: 'x'}), {field: 'name', message: '调用命令仅限小写字母、数字和单个连字符'});
  assert.deepEqual(validatePromptDraft({name: 'a', description: 'd'.repeat(121), body: 'x'}), {field: 'description', message: '描述最多 120 个字符'});
  assert.deepEqual(validatePromptDraft({name: 'a', body: ''}), {field: 'body', message: '请填写正文'});
  assert.equal(normalizePromptBody('a\r\nb\rc\n'), 'a\nb\nc');
});
