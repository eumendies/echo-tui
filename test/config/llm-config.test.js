const test = require('node:test');
const assert = require('node:assert/strict');

const {
  BUILTIN_MODEL_CONTEXT_WINDOWS,
  DEFAULT_BASH_TOOL_MAX_OUTPUT_BYTES,
  DEFAULT_BASH_TOOL_TIMEOUT_MS,
  DEFAULT_CONTEXT_WINDOW,
  LlmConfigError,
  resolveContextWindow
} = require('../../src/config/llm-config');
const {listProviderPresets} = require('../../src/config/provider-presets');
const {UserConfigContext} = require('../../src/config/user-config-context');

function withContext(options, read) {
  const context = new UserConfigContext({configPath: options.configPath, readFile: options.readFile});
  try {
    return read(context.capture());
  } finally {
    context.close();
  }
}

function readLlmConfig(options = {}) {
  return withContext(options, (snapshot) => {
    const {providerId: _providerId, ...config} = snapshot.resolveLlmConfig({
      modelProfileId: options.modelProfileId,
      reasoningEffortOverride: options.reasoningEffortOverride
    });
    return config;
  });
}

function readLlmConfigForProfile(modelProfileId, options = {}) {
  return withContext(options, (snapshot) => snapshot.resolveLlmConfigForProfile(modelProfileId));
}

function readLlmConfigStrict(modelProfileId, reasoningEffortOverride, options = {}) {
  return withContext(options, (snapshot) => snapshot.resolveLlmConfigStrict({
    modelProfileId,
    ...(reasoningEffortOverride !== undefined ? {reasoningEffortOverride} : {})
  }));
}

function readLlmModelConfigInfo(options = {}) {
  return withContext(options, (snapshot) => snapshot.getLlmModelConfigInfo());
}

const DEFAULT_TOOLS = {
  autoCompressImages: true,
  bash: {
    timeoutMs: DEFAULT_BASH_TOOL_TIMEOUT_MS,
    maxOutputBytes: DEFAULT_BASH_TOOL_MAX_OUTPUT_BYTES
  },
  sandbox: {mode: 'workspace-write', network: true, extraWritablePaths: []}
};

const OPENAI_PRESET = 'openai-responses-api';
const CODEX_OAUTH_PRESET = 'openai-codex-oauth';
const OPENAI_CHAT_PRESET = 'openai-chat-compatible-api';
const ANTHROPIC_PRESET = 'anthropic-compatible-api';
const GEMINI_PRESET = 'gemini-compatible-api';
const XIAOMI_MIMO_TOKEN_PLAN_PRESET = 'xiaomi-mimo-token-plan';
const FAKE_PRESET = 'fake-agent';

function readConfigFrom(value) {
  return () => value;
}

function readConfigError(error) {
  return () => {
    throw error;
  };
}

/** 构造只包含 provider/model 图的最小 llm 配置，用于验证 provider 级重试覆盖。 */
function readConfigWithProvider(providerFields) {
  return readLlmConfig({
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        providers: {
          default: {
            preset: OPENAI_PRESET,
            apiKey: 'test-api-key',
            baseURL: 'https://example.invalid/v1',
            ...providerFields
          }
        },
        models: [{id: 'default', provider: 'default', model: 'test-model'}]
      }
    }))
  });
}

test('readLlmConfig reads provider-level stream retry overrides', () => {
  const config = readConfigWithProvider({streamMaxRetries: 3, streamIdleTimeoutMs: 60_000});

  assert.equal(config.streamMaxRetries, 3);
  assert.equal(config.streamIdleTimeoutMs, 60_000);
});

test('readLlmConfig clamps oversized stream retry settings to their hard limits', () => {
  const oversized = readConfigWithProvider({streamMaxRetries: 30, streamIdleTimeoutMs: 10_000_000});

  // 合法整数超过上限时限制到上限，而不是静默回退默认值。
  assert.equal(oversized.streamMaxRetries, 20);
  assert.equal(oversized.streamIdleTimeoutMs, 3_600_000);

  const belowMinimum = readConfigWithProvider({streamIdleTimeoutMs: 500});
  assert.equal(belowMinimum.streamIdleTimeoutMs, 10_000);
});

test('readLlmConfig ignores invalid stream retry settings', () => {
  for (const invalid of [{streamMaxRetries: -1}, {streamMaxRetries: 1.5}, {streamMaxRetries: 'many'}]) {
    const config = readConfigWithProvider(invalid);
    assert.equal(config.streamMaxRetries, undefined, `unexpected budget for ${JSON.stringify(invalid)}`);
  }

  for (const invalid of [{streamIdleTimeoutMs: -100}, {streamIdleTimeoutMs: 'fast'}, {streamIdleTimeoutMs: 0}]) {
    const config = readConfigWithProvider(invalid);
    assert.equal(config.streamIdleTimeoutMs, undefined, `unexpected idle timeout for ${JSON.stringify(invalid)}`);
  }
});

test('readLlmConfig accepts zero retries to disable stream retries', () => {
  const config = readConfigWithProvider({streamMaxRetries: 0});

  assert.equal(config.streamMaxRetries, 0);
});

test('resolveContextWindow prefers explicit model configuration', () => {
  assert.equal(resolveContextWindow({ model: 'gpt-5', contextWindow: 64_000 }), 64_000);
});

test('readLlmConfig exposes the configured provider ID for local usage attribution', () => {
  const config = withContext({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'primary-model',
        providers: {primary: {preset: OPENAI_PRESET, apiKey: 'test-api-key'}},
        models: [{id: 'primary-model', provider: 'primary', model: 'gpt-test'}]
      }
    }))
  }, (snapshot) => snapshot.resolveLlmConfig());

  assert.equal(config.providerId, 'primary');
});

test('resolveContextWindow matches built-in model names exactly and case-insensitively', () => {
  assert.equal(resolveContextWindow({ model: 'GPT-5.4' }), 1_050_000);
  assert.equal(resolveContextWindow({ model: 'gpt-5.4-2026-03-05' }), 1_050_000);
  assert.equal(resolveContextWindow({ model: 'claude-sonnet-4' }), 1_000_000);
  assert.equal(resolveContextWindow({ model: 'claude-sonnet-4-6' }), 1_000_000);
  assert.equal(resolveContextWindow({ model: 'gemini-3.1-pro-preview' }), 1_048_576);
  assert.equal(resolveContextWindow({ model: 'deepseek-chat' }), 131_072);
  assert.equal(resolveContextWindow({ model: 'qwen3-coder-plus' }), 997_952);
  assert.equal(resolveContextWindow({ model: 'glm-5' }), 200_000);
  assert.equal(resolveContextWindow({ model: 'kimi-k2.5' }), 262_144);
  assert.equal(resolveContextWindow({ model: 'MiniMax-M2.5' }), 1_000_000);
  assert.equal(resolveContextWindow({ model: 'mimo-v2.5' }), 1_048_576);
  assert.equal(resolveContextWindow({ model: 'doubao-seed-2-0-pro-260215' }), 256_000);
  // 2026 下半年新增旗舰与本地/网关标识。
  assert.equal(resolveContextWindow({ model: 'gpt-6.2-astra' }), 1_050_000);
  assert.equal(resolveContextWindow({ model: 'gpt-6.1-terra' }), 1_050_000);
  assert.equal(resolveContextWindow({ model: 'claude-fable-5-2' }), 1_000_000);
  assert.equal(resolveContextWindow({ model: 'claude-fable-5-1' }), 1_000_000);
  assert.equal(resolveContextWindow({ model: 'gemini-4-hydrogen' }), 1_048_576);
  assert.equal(resolveContextWindow({ model: 'gemini-3.8-flash' }), 1_048_576);
  // 大小写不敏感同样适用于新增条目。
  assert.equal(resolveContextWindow({ model: 'Kimi-K3.1-Pro' }), 1_048_576);
  assert.equal(resolveContextWindow({ model: 'grok-4.6' }), 500_000);
  assert.equal(resolveContextWindow({ model: 'omen-alpha' }), 500_000);
  assert.equal(resolveContextWindow({ model: 'llama3.1:8b' }), 131_072);
  assert.equal(resolveContextWindow({ model: 'qwen2.5-coder:7b' }), 32_768);
  // 与官方口径冲突的旧值已修正。
  assert.equal(resolveContextWindow({ model: 'glm-5.3' }), 1_048_576);
  assert.equal(resolveContextWindow({ model: 'qwen3.8-max' }), 1_000_000);
});

test('every preset suggested model resolves through the built-in window table', () => {
  const missing = listProviderPresets().flatMap((preset) => (preset.suggestedModels || [])
    .filter((model) => !Object.hasOwn(BUILTIN_MODEL_CONTEXT_WINDOWS, model.toLowerCase()))
    .map((model) => `${preset.id}:${model}`));

  // 建议模型缺窗口会静默回退默认窗口：大窗口模型被过早压缩，小窗口本地模型直接超限报错。
  assert.deepEqual(missing, []);
});

test('resolveContextWindow no longer uses broad family substring matches', () => {
  assert.equal(resolveContextWindow({ model: 'gpt-4-custom' }), DEFAULT_CONTEXT_WINDOW);
  assert.equal(resolveContextWindow({ model: 'qwen-unknown-model' }), DEFAULT_CONTEXT_WINDOW);
  assert.equal(resolveContextWindow({ model: 'gateway/deepseek-chat' }), DEFAULT_CONTEXT_WINDOW);
});

test('readLlmConfig reads selected profile values without touching the real path', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'default',
        providers: {
          default: {
            preset: OPENAI_PRESET,
            apiKey: 'test-api-key',
            baseURL: 'https://example.invalid/v1'
          }
        },
        models: [
          { id: 'default', provider: 'default', model: 'test-model' }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'test-api-key',
    agentType: 'openai',
    baseURL: 'https://example.invalid/v1',
    model: 'test-model',
    contextWindow: undefined,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig accepts fake-agent provider without API key', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'default',
        providers: {
          default: { preset: FAKE_PRESET, label: 'Fake Agent' }
        },
        models: [
          { id: 'default', provider: 'default', model: 'echo-fake-agent', contextWindow: 128000 }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: '',
    agentType: 'fake',
    baseURL: undefined,
    model: 'echo-fake-agent',
    contextWindow: 128000,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig accepts Codex OAuth provider without API key', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'codex',
        providers: {
          codex: {
            preset: CODEX_OAUTH_PRESET,
            codexAuthFile: '/tmp/codex-auth.json'
          }
        },
        models: [
          { id: 'codex', provider: 'codex', model: 'gpt-5.5' }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: '',
    agentType: 'codex',
    baseURL: 'https://chatgpt.com/backend-api/codex',
    sessionHeader: 'session-id',
    codexOAuth: {authFilePath: '/tmp/codex-auth.json'},
    model: 'gpt-5.5',
    contextWindow: undefined,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig reads Codex OAuth reasoning effort', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'codex',
        providers: {
          codex: {
            preset: CODEX_OAUTH_PRESET,
            codexAuthFile: '/tmp/codex-auth.json'
          }
        },
        models: [
          { id: 'codex', provider: 'codex', model: 'gpt-5.5', reasoning: {effort: 'high'} }
        ]
      }
    }))
  });

  assert.equal(config.reasoningEffort, 'high');
});

test('readLlmConfig allows omitted baseURL and output length limit', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        providers: {
          default: { preset: OPENAI_PRESET, apiKey: 'test-api-key' }
        },
        models: [
          { id: 'default', provider: 'default', model: 'test-model' }
        ]
      }
    }))
  });

  assert.equal(config.baseURL, undefined);
  assert.deepEqual(config, {
    apiKey: 'test-api-key',
    agentType: 'openai',
    baseURL: undefined,
    model: 'test-model',
    contextWindow: undefined,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig resolves selected multi-model profile with referenced provider config', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'deep',
        providers: {
          shared: {
            preset: OPENAI_PRESET,
            apiKey: 'shared-api-key',
            baseURL: 'https://shared.example/v1'
          }
        },
        models: [
          { id: 'fast', provider: 'shared', model: 'gpt-fast' },
          { id: 'deep', provider: 'shared', model: 'gpt-deep' }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'shared-api-key',
    agentType: 'openai',
    baseURL: 'https://shared.example/v1',
    model: 'gpt-deep',
    contextWindow: undefined,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig applies a valid per-run profile override without changing configured selection', () => {
  const source = JSON.stringify({
    llm: {
      selectedModel: 'deep',
      providers: {
        current: {preset: OPENAI_PRESET, apiKey: 'current-key', baseURL: 'https://current.example/v1'},
        fast: {preset: ANTHROPIC_PRESET, apiKey: 'fast-key', baseURL: 'https://fast.example/v1'}
      },
      models: [
        {id: 'deep', provider: 'current', model: 'gpt-deep', contextWindow: 200000, reasoning: {effort: 'high'}},
        {id: 'fast', provider: 'fast', model: 'claude-fast', contextWindow: 64000, reasoning: {effort: 'low'}}
      ]
    }
  });
  const overridden = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    modelProfileId: 'fast',
    readFile: readConfigFrom(source)
  });
  const current = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(source)
  });

  assert.deepEqual(overridden, {
    apiKey: 'fast-key',
    agentType: 'anthropic',
    baseURL: 'https://fast.example/v1',
    model: 'claude-fast',
    reasoningEffort: 'low',
    contextWindow: 64000,
    tools: DEFAULT_TOOLS
  });
  assert.equal(current.model, 'gpt-deep');
  assert.equal(current.agentType, 'openai');
  assert.equal(current.reasoningEffort, 'high');
  assert.equal(current.contextWindow, 200000);
});

test('readLlmConfig falls back to the configured current profile for a stale per-run override', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    modelProfileId: 'deleted-profile',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'deep',
        providers: {shared: {preset: OPENAI_PRESET, apiKey: 'shared-key'}},
        models: [
          {id: 'fast', provider: 'shared', model: 'gpt-fast'},
          {id: 'deep', provider: 'shared', model: 'gpt-deep'}
        ]
      }
    }))
  });

  assert.equal(config.model, 'gpt-deep');
});

test('readLlmConfigForProfile strictly resolves the requested profile without reasoning settings', () => {
  const source = JSON.stringify({
    llm: {
      selectedModel: 'deep',
      providers: {shared: {preset: OPENAI_PRESET, apiKey: 'shared-key'}},
      models: [
        {id: 'fast', provider: 'shared', model: 'gpt-fast', reasoning: {effort: 'low', summary: 'detailed'}},
        {id: 'deep', provider: 'shared', model: 'gpt-deep', reasoning: {effort: 'high'}}
      ]
    }
  });
  const config = readLlmConfigForProfile('fast', {configPath: '/tmp/echo-config.json', readFile: readConfigFrom(source)});

  assert.equal(config.model, 'gpt-fast');
  assert.equal(config.reasoningEffort, undefined);
  assert.equal(config.reasoningSummary, undefined);
  assert.throws(
    () => readLlmConfigForProfile('deleted', {configPath: '/tmp/echo-config.json', readFile: readConfigFrom(source)}),
    /profile 不存在：deleted/
  );
});

test('resolveLlmConfigStrict keeps profile defaults, applies fixed effort, and rejects stale profiles', () => {
  const source = JSON.stringify({
    llm: {
      selectedModel: 'parent',
      providers: {shared: {preset: OPENAI_PRESET, apiKey: 'shared-key'}},
      models: [
        {id: 'parent', provider: 'shared', model: 'gpt-parent', reasoning: {effort: 'high'}},
        {id: 'reviewer', provider: 'shared', model: 'gpt-reviewer', reasoning: {effort: 'low', summary: 'concise'}}
      ]
    }
  });
  const options = {configPath: '/tmp/echo-config.json', readFile: readConfigFrom(source)};
  const targetDefault = readLlmConfigStrict('reviewer', undefined, options);
  const fixed = readLlmConfigStrict('reviewer', 'none', options);

  assert.equal(targetDefault.model, 'gpt-reviewer');
  assert.equal(targetDefault.reasoningEffort, 'low');
  assert.equal(targetDefault.reasoningSummary, 'concise');
  assert.equal(fixed.reasoningEffort, 'none');
  assert.throws(() => readLlmConfigStrict('deleted', 'max', options), /profile 不存在：deleted/u);
});

test('readLlmConfig applies effort override after resolving the per-run model profile', () => {
  const source = JSON.stringify({
    llm: {
      selectedModel: 'deep',
      providers: {shared: {preset: OPENAI_PRESET, apiKey: 'shared-key'}},
      models: [
        {id: 'fast', provider: 'shared', model: 'gpt-fast', reasoning: {effort: 'low'}},
        {id: 'deep', provider: 'shared', model: 'gpt-deep', reasoning: {effort: 'high'}}
      ]
    }
  });
  const fixed = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    modelProfileId: 'fast',
    reasoningEffortOverride: 'max',
    readFile: readConfigFrom(source)
  });
  const staleModel = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    modelProfileId: 'deleted-profile',
    reasoningEffortOverride: 'none',
    readFile: readConfigFrom(source)
  });

  assert.equal(fixed.model, 'gpt-fast');
  assert.equal(fixed.reasoningEffort, 'max');
  assert.equal(staleModel.model, 'gpt-deep');
  assert.equal(staleModel.reasoningEffort, 'none');
});

test('readLlmConfig supports multiple provider configs', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'other-provider',
        providers: {
          shared: {
            preset: OPENAI_PRESET,
            apiKey: 'shared-api-key',
            baseURL: 'https://shared.example/v1'
          },
          other: {
            preset: OPENAI_PRESET,
            apiKey: 'profile-api-key',
            baseURL: 'https://profile.example/v1'
          }
        },
        models: [
          { id: 'fast', provider: 'shared', model: 'gpt-fast' },
          {
            id: 'other-provider',
            provider: 'other',
            model: 'provider-model'
          }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'profile-api-key',
    agentType: 'openai',
    baseURL: 'https://profile.example/v1',
    model: 'provider-model',
    contextWindow: undefined,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig ignores user configured system prompt fields', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'custom',
        systemPrompt: 'user prompt must be ignored',
        prompt: 'user prompt must also be ignored',
        providers: {
          shared: {
            preset: OPENAI_PRESET,
            apiKey: 'shared-api-key',
            baseURL: 'https://shared.example/v1'
          }
        },
        models: [
          {
            id: 'custom',
            provider: 'shared',
            model: 'provider-model',
            systemPrompt: 'profile system prompt must be ignored',
            prompt: 'profile prompt must be ignored'
          }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'shared-api-key',
    agentType: 'openai',
    baseURL: 'https://shared.example/v1',
    model: 'provider-model',
    contextWindow: undefined,
    tools: DEFAULT_TOOLS
  });
  assert.equal('systemPrompt' in config, false);
  assert.equal('prompt' in config, false);
});

test('readLlmConfig uses the first profile when selectedModel is omitted', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        providers: {
          shared: { preset: OPENAI_PRESET, apiKey: 'shared-api-key' }
        },
        models: [
          { id: 'fast', provider: 'shared', model: 'gpt-fast' },
          { id: 'deep', provider: 'shared', model: 'gpt-deep' }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'shared-api-key',
    agentType: 'openai',
    baseURL: undefined,
    model: 'gpt-fast',
    contextWindow: undefined,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig uses the first profile when selectedModel points to a removed profile', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'missing',
        providers: {
          shared: { preset: OPENAI_PRESET, apiKey: 'shared-api-key' }
        },
        models: [
          { id: 'fast', provider: 'shared', model: 'gpt-fast' },
          { id: 'deep', provider: 'shared', model: 'gpt-deep' }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'shared-api-key',
    agentType: 'openai',
    baseURL: undefined,
    model: 'gpt-fast',
    contextWindow: undefined,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig reads explicit bash tool limits without the previous 30s timeout ceiling', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        providers: {
          shared: { preset: OPENAI_PRESET, apiKey: 'shared-api-key' }
        },
        models: [
          { id: 'fast', provider: 'shared', model: 'gpt-fast' }
        ]
      },
      tools: {
        bash: {
          timeoutMs: 120000,
          maxOutputBytes: 4096
        }
      }
    }))
  });

  assert.deepEqual(config.tools, {
    autoCompressImages: true,
    bash: {
      timeoutMs: 120000,
      maxOutputBytes: 4096
    },
    sandbox: {mode: 'workspace-write', network: true, extraWritablePaths: []}
  });
});

test('readLlmConfig parses sandbox tool config with workspace-write defaults', () => {
  const base = {
    llm: {
      providers: {shared: {preset: OPENAI_PRESET, apiKey: 'key'}},
      models: [{id: 'fast', provider: 'shared', model: 'gpt-fast'}]
    }
  };
  const explicit = readLlmConfig({readFile: readConfigFrom(JSON.stringify({
    ...base,
    tools: {sandbox: {mode: 'read-only', network: true, extraWritablePaths: ['/Users/me/code']}}
  }))});
  const off = readLlmConfig({readFile: readConfigFrom(JSON.stringify({...base, tools: {sandbox: {mode: 'off'}}}))});

  assert.deepEqual(explicit.tools.sandbox, {mode: 'read-only', network: true, extraWritablePaths: ['/Users/me/code']});
  assert.deepEqual(off.tools.sandbox, {mode: 'off', network: true, extraWritablePaths: []});
});

test('readLlmConfig rejects invalid sandbox tool config values', () => {
  const base = {
    llm: {
      providers: {shared: {preset: OPENAI_PRESET, apiKey: 'key'}},
      models: [{id: 'fast', provider: 'shared', model: 'gpt-fast'}]
    }
  };

  assert.throws(() => readLlmConfig({readFile: readConfigFrom(JSON.stringify({...base, tools: {sandbox: {mode: 'strict'}}}))}), /tools.sandbox.mode/);
  assert.throws(() => readLlmConfig({readFile: readConfigFrom(JSON.stringify({...base, tools: {sandbox: {network: 'yes'}}}))}), /tools.sandbox.network/);
  assert.throws(() => readLlmConfig({readFile: readConfigFrom(JSON.stringify({...base, tools: {sandbox: {extraWritablePaths: ['relative/path']}}}))}), /extraWritablePaths\[0\]/);
  assert.throws(() => readLlmConfig({readFile: readConfigFrom(JSON.stringify({...base, tools: {sandbox: 'off'}}))}), /tools.sandbox/);
});

test('runtime LLM configs ignore legacy file edit mode and expose no derived field', () => {
  const base = {
    llm: {
      providers: {shared: {preset: OPENAI_PRESET, apiKey: 'key'}},
      models: [{id: 'fast', provider: 'shared', model: 'gpt-fast'}]
    }
  };
  for (const mode of [undefined, null, 'apply_patch', 'edit_file', 'other', true, {}, []]) {
    const options = {readFile: readConfigFrom(JSON.stringify({...base, tools: {fileEdit: {mode}}}))};
    for (const config of [readLlmConfig(options), readLlmConfigForProfile('fast', options), readLlmConfigStrict('fast', undefined, options)]) {
      assert.equal(Object.hasOwn(config.tools, 'fileEditMode'), false);
      assert.deepEqual(config.tools, DEFAULT_TOOLS);
    }
  }
});

test('readLlmConfig reads and normalizes image auto compression', () => {
  const base = {
    llm: {
      providers: {shared: {preset: OPENAI_PRESET, apiKey: 'key'}},
      models: [{id: 'fast', provider: 'shared', model: 'gpt-fast'}]
    }
  };
  const disabled = readLlmConfig({readFile: readConfigFrom(JSON.stringify({...base, tools: {readFiles: {autoCompressImages: false}}}))});
  const invalid = readLlmConfig({readFile: readConfigFrom(JSON.stringify({...base, tools: {readFiles: {autoCompressImages: 'no'}}}))});

  assert.equal(disabled.tools.autoCompressImages, false);
  assert.equal(invalid.tools.autoCompressImages, true);
});

test('readLlmConfig normalizes invalid bash tool settings to safe defaults', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        providers: {
          shared: { preset: OPENAI_PRESET, apiKey: 'shared-api-key' }
        },
        models: [
          { id: 'fast', provider: 'shared', model: 'gpt-fast' }
        ]
      },
      tools: {
        bash: {
          timeoutMs: 0,
          maxOutputBytes: 1
        }
      }
    }))
  });

  assert.deepEqual(config.tools, DEFAULT_TOOLS);
});

test('readLlmConfig resolves selected provider-backed model config', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'openai-deep',
        providers: {
          example: {
            preset: OPENAI_PRESET,
            apiKey: 'example-api-key',
            baseURL: 'https://provider.example/v1'
          },
          openai: {
            preset: OPENAI_PRESET,
            apiKey: 'openai-api-key'
          }
        },
        models: [
          { id: 'example-fast', provider: 'example', model: 'example-fast' },
          { id: 'openai-deep', provider: 'openai', model: 'gpt-4.1', contextWindow: 1000000 }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'openai-api-key',
    agentType: 'openai',
    baseURL: undefined,
    model: 'gpt-4.1',
    contextWindow: 1000000,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig resolves selected model reasoning effort', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'deep',
        providers: {
          openai: { preset: OPENAI_PRESET, apiKey: 'openai-api-key' }
        },
        models: [
          {
            id: 'deep',
            provider: 'openai',
            model: 'gpt-deep',
            reasoning: { effort: 'max' }
          }
        ]
      }
    }))
  });

  assert.equal(config.reasoningEffort, 'max');
});

test('readLlmConfig resolves selected model reasoning summary', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'deep',
        providers: {
          openai: { preset: OPENAI_PRESET, apiKey: 'openai-api-key' }
        },
        models: [
          {
            id: 'deep',
            provider: 'openai',
            model: 'gpt-deep',
            reasoning: { effort: 'high', summary: 'auto' }
          }
        ]
      }
    }))
  });

  assert.equal(config.reasoningEffort, 'high');
  assert.equal(config.reasoningSummary, 'auto');
});

test('readLlmConfig resolves provider-backed headers', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'llmbox-gpt55',
        providers: {
          llmbox: {
            preset: OPENAI_PRESET,
            apiKey: 'llmbox-api-key',
            baseURL: 'https://llmbox.example/v1',
            headers: {
              'x-source': 'echo-tui'
            }
          }
        },
        models: [
          { id: 'llmbox-gpt55', provider: 'llmbox', model: 'gpt-5.5' }
        ]
      }
    }))
  });

  assert.deepEqual(config.headers, {'x-source': 'echo-tui'});
  assert.equal(config.baseURL, 'https://llmbox.example/v1');
  assert.equal(config.model, 'gpt-5.5');
});

test('readLlmConfig resolves openai-chat provider-backed model config', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'chat',
        providers: {
          chat: {
            preset: OPENAI_CHAT_PRESET,
            apiKey: 'chat-api-key',
            baseURL: 'https://chat.example/v1'
          }
        },
        models: [
          { id: 'chat', provider: 'chat', model: 'gpt-chat', contextWindow: 64000 }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'chat-api-key',
    agentType: 'openai-chat',
    baseURL: 'https://chat.example/v1',
    model: 'gpt-chat',
    contextWindow: 64000,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig resolves ollama provider with fixed local base URL and placeholder api key', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'local',
        providers: {
          local: { preset: 'ollama' }
        },
        models: [
          { id: 'local', provider: 'local', model: 'qwen2.5-coder:7b', contextWindow: 128000 }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'ollama',
    agentType: 'openai-chat',
    baseURL: 'http://localhost:11434/v1',
    model: 'qwen2.5-coder:7b',
    contextWindow: 128000,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig resolves Xiaomi Mimo token plan preset with fixed OpenAI Chat base URL', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'mimo',
        providers: {
          mimo: {
            preset: XIAOMI_MIMO_TOKEN_PLAN_PRESET,
            apiKey: 'mimo-api-key',
            baseURL: 'https://ignored.example/v1'
          }
        },
        models: [
          { id: 'mimo', provider: 'mimo', model: 'mimo-model', contextWindow: 128000 }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'mimo-api-key',
    agentType: 'openai-chat',
    baseURL: 'https://token-plan-cn.xiaomimimo.com/v1',
    model: 'mimo-model',
    contextWindow: 128000,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig resolves anthropic provider-backed model config', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'claude',
        providers: {
          anthropic: {
            preset: ANTHROPIC_PRESET,
            apiKey: 'anthropic-api-key',
            baseURL: 'https://anthropic.example/v1'
          },
          openai: {
            preset: OPENAI_PRESET,
            apiKey: 'openai-api-key'
          }
        },
        models: [
          { id: 'gpt', provider: 'openai', model: 'gpt-4.1' },
          { id: 'claude', provider: 'anthropic', model: 'claude-sonnet-4', contextWindow: 200000 }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'anthropic-api-key',
    agentType: 'anthropic',
    baseURL: 'https://anthropic.example/v1',
    model: 'claude-sonnet-4',
    contextWindow: 200000,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig keeps Chat and Anthropic effort while ignoring OpenAI-only reasoning summary', () => {
  const chatConfig = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'chat',
        providers: {
          chat: { preset: OPENAI_CHAT_PRESET, apiKey: 'chat-api-key' }
        },
        models: [
          { id: 'chat', provider: 'chat', model: 'gpt-chat', reasoning: { effort: 'high', summary: 'auto' } }
        ]
      }
    }))
  });
  const anthropicConfig = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'claude',
        providers: {
          anthropic: { preset: ANTHROPIC_PRESET, apiKey: 'anthropic-api-key' }
        },
        models: [
          { id: 'claude', provider: 'anthropic', model: 'claude-sonnet-4', reasoning: { effort: 'high', summary: 'auto' } }
        ]
      }
    }))
  });

  const responsesConfig = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'gpt',
        providers: {
          openai: { preset: OPENAI_PRESET, apiKey: 'openai-api-key' }
        },
        models: [
          { id: 'gpt', provider: 'openai', model: 'gpt-4.1', reasoning: { effort: 'medium', summary: 'auto' } }
        ]
      }
    }))
  });

  assert.equal(chatConfig.agentType, 'openai-chat');
  assert.equal(chatConfig.reasoningEffort, 'high');
  assert.equal(chatConfig.reasoningSummary, undefined);
  assert.equal(responsesConfig.agentType, 'openai');
  assert.equal(responsesConfig.reasoningEffort, 'medium');
  assert.equal(responsesConfig.reasoningSummary, 'auto');
  assert.equal(anthropicConfig.agentType, 'anthropic');
  assert.equal(anthropicConfig.reasoningEffort, 'high');
  assert.equal(anthropicConfig.reasoningSummary, undefined);
});

test('readLlmConfig resolves gemini provider effort and the built-in gemini-4-argon window', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'gemini',
        providers: {
          gemini: {
            preset: GEMINI_PRESET,
            apiKey: 'gemini-api-key',
            baseURL: 'https://generativelanguage.googleapis.com/v1beta'
          }
        },
        models: [
          { id: 'gemini', provider: 'gemini', model: 'gemini-4-argon', reasoning: { effort: 'high', summary: 'auto' } }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'gemini-api-key',
    agentType: 'gemini',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-4-argon',
    reasoningEffort: 'high',
    contextWindow: undefined,
    tools: DEFAULT_TOOLS
  });
  // profile 未配置 contextWindow 时按内置模型表回退，而不是默认窗口。
  assert.equal(resolveContextWindow({model: config.model}), 1_048_576);
});

test('readLlmConfig resolves the OpenCode Go gemini preset session header and endpoint', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'argon',
        providers: {
          argon: { preset: 'opencode-go-gemini', apiKey: 'oc-key', baseURL: 'https://ignored.example/v1' }
        },
        models: [
          { id: 'argon', provider: 'argon', model: 'gemini-4-argon' }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'oc-key',
    agentType: 'gemini',
    baseURL: 'https://opencode.ai/inference/go/google/v1beta',
    headers: {'User-Agent': 'echo-tui/1.0'},
    sessionHeader: 'x-opencode-session',
    model: 'gemini-4-argon',
    contextWindow: undefined,
    tools: DEFAULT_TOOLS
  });
});

test('readLlmConfig uses provider-backed first profile when selectedModel is omitted or stale', () => {
  const configWithoutSelection = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        providers: {
          example: { preset: OPENAI_PRESET, apiKey: 'example-api-key', baseURL: 'https://provider.example/v1' },
          openai: { preset: OPENAI_PRESET, apiKey: 'openai-api-key' }
        },
        models: [
          { id: 'example-fast', provider: 'example', model: 'example-fast' },
          { id: 'openai-deep', provider: 'openai', model: 'gpt-4.1' }
        ]
      }
    }))
  });
  const configWithStaleSelection = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'removed',
        providers: {
          example: { preset: OPENAI_PRESET, apiKey: 'example-api-key', baseURL: 'https://provider.example/v1' },
          openai: { preset: OPENAI_PRESET, apiKey: 'openai-api-key' }
        },
        models: [
          { id: 'example-fast', provider: 'example', model: 'example-fast' },
          { id: 'openai-deep', provider: 'openai', model: 'gpt-4.1' }
        ]
      }
    }))
  });

  assert.equal(configWithoutSelection.model, 'example-fast');
  assert.equal(configWithoutSelection.apiKey, 'example-api-key');
  assert.equal(configWithoutSelection.baseURL, 'https://provider.example/v1');
  assert.equal(configWithStaleSelection.model, 'example-fast');
  assert.equal(configWithStaleSelection.apiKey, 'example-api-key');
});

test('readLlmConfig rereads runtime config on each call and does not use status-line cache', () => {
  let selectedModel = 'fast';
  const readFile = () => JSON.stringify({
    llm: {
      selectedModel,
      providers: {
        openai: { preset: OPENAI_PRESET, apiKey: 'openai-api-key' }
      },
      models: [
        { id: 'fast', provider: 'openai', model: 'gpt-fast' },
        { id: 'deep', provider: 'openai', model: 'gpt-deep', reasoning: { effort: 'high' } }
      ]
    }
  });

  const firstConfig = readLlmConfig({configPath: '/tmp/echo-config.json', readFile});
  selectedModel = 'deep';
  const secondConfig = readLlmConfig({configPath: '/tmp/echo-config.json', readFile});

  assert.equal(firstConfig.model, 'gpt-fast');
  assert.equal(firstConfig.reasoningEffort, undefined);
  assert.equal(secondConfig.model, 'gpt-deep');
  assert.equal(secondConfig.reasoningEffort, 'high');
});

test('readLlmModelConfigInfo returns model list and selected profile for /model', () => {
  const info = readLlmModelConfigInfo({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'deep',
        providers: {
          fixture: { preset: OPENAI_CHAT_PRESET, apiKey: 'fixture-api-key' },
          openai: { preset: OPENAI_PRESET, apiKey: 'shared-api-key' }
        },
        models: [
          { id: 'fast', provider: 'fixture', model: 'gpt-fast' },
          { id: 'deep', provider: 'openai', model: 'gpt-deep' }
        ]
      }
    }))
  });

  assert.deepEqual(info, {
    kind: 'profiles',
    selectedModelId: 'deep',
    models: [
      { id: 'fast', provider: 'fixture', model: 'gpt-fast', contextWindow: undefined },
      { id: 'deep', provider: 'openai', model: 'gpt-deep', contextWindow: undefined }
    ]
  });
});

test('readLlmModelConfigInfo returns provider-backed models for /model', () => {
  const info = readLlmModelConfigInfo({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'deep',
        providers: {
          example: { preset: OPENAI_PRESET, apiKey: 'example-api-key', baseURL: 'https://provider.example/v1' },
          openai: { preset: OPENAI_PRESET, apiKey: 'openai-api-key' }
        },
        models: [
          { id: 'fast', provider: 'example', model: 'example-fast' },
          { id: 'deep', provider: 'openai', model: 'gpt-4.1', contextWindow: 1000000 }
        ]
      }
    }))
  });

  assert.deepEqual(info, {
    kind: 'profiles',
    selectedModelId: 'deep',
    models: [
      { id: 'fast', provider: 'example', model: 'example-fast', contextWindow: undefined },
      { id: 'deep', provider: 'openai', model: 'gpt-4.1', contextWindow: 1000000 }
    ]
  });
});

test('readLlmConfig ignores unknown provider presets and their models while keeping valid profiles usable', () => {
  const configText = JSON.stringify({
    llm: {
      selectedModel: 'legacy-model',
      providers: {
        legacy: {preset: 'future-provider-preset', apiKey: 'legacy-secret'},
        openai: {preset: OPENAI_PRESET, apiKey: 'openai-api-key'}
      },
      models: [
        {id: 'legacy-model', provider: 'legacy', model: 'future-model'},
        {id: 'current-model', provider: 'openai', model: 'gpt-4.1'}
      ]
    }
  });
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(configText)
  });
  const info = readLlmModelConfigInfo({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(configText)
  });

  assert.equal(config.model, 'gpt-4.1');
  assert.equal(config.apiKey, 'openai-api-key');
  assert.deepEqual(info, {
    kind: 'profiles',
    selectedModelId: 'current-model',
    models: [
      {id: 'current-model', provider: 'openai', model: 'gpt-4.1', contextWindow: undefined}
    ]
  });
});

test('readLlmConfig treats invalid optional model selection and context window as missing', () => {
  const configText = JSON.stringify({
    llm: {
      selectedModel: {id: 'deep'},
      providers: {
        openai: {preset: OPENAI_PRESET, apiKey: 'openai-api-key'}
      },
      models: [
        {id: 'fast', provider: 'openai', model: 'gpt-5.4', contextWindow: 'invalid'},
        {id: 'deep', provider: 'openai', model: 'gpt-deep'}
      ]
    }
  });
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(configText)
  });
  const info = readLlmModelConfigInfo({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(configText)
  });

  assert.equal(config.model, 'gpt-5.4');
  assert.equal(config.contextWindow, undefined);
  assert.equal(resolveContextWindow(config), 1_050_000);
  assert.equal(info.selectedModelId, 'fast');
  assert.equal(info.models[0].contextWindow, undefined);
});

test('readLlmConfig ignores provider fields that the selected preset does not consume', () => {
  const fakeConfig = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        providers: {
          fake: {preset: FAKE_PRESET, apiKey: {invalid: true}, baseURL: {invalid: true}}
        },
        models: [
          {id: 'fake', provider: 'fake', model: 'echo-fake-agent'}
        ]
      }
    }))
  });
  const ollamaConfig = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        providers: {
          ollama: {preset: 'ollama', apiKey: 123, baseURL: 123}
        },
        models: [
          {id: 'ollama', provider: 'ollama', model: 'qwen2.5-coder:7b'}
        ]
      }
    }))
  });

  assert.equal(fakeConfig.apiKey, '');
  assert.equal(fakeConfig.baseURL, undefined);
  assert.equal(ollamaConfig.apiKey, 'ollama');
  assert.equal(ollamaConfig.baseURL, 'http://localhost:11434/v1');
});

test('readLlmConfig reports provider-backed configuration errors safely', () => {
  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          providers: { openai: { preset: OPENAI_PRESET, apiKey: 'secret-value' } },
          models: [
            { id: 'default', model: 'test-model' }
          ]
        }
      }))
    }),
    /LLM 模型 default 缺少 provider/
  );

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          providers: { openai: { preset: OPENAI_PRESET, apiKey: 'secret-value' } },
          models: [
            { id: 'default', provider: 'missing', model: 'test-model' }
          ]
        }
      }))
    }),
    /LLM 模型 default 引用了不存在的 provider：missing/
  );

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          providers: { openai: { preset: OPENAI_PRESET, apiKey: 'secret-value' } },
          models: [
            { id: 'default', provider: 123, model: 'test-model' }
          ]
        }
      }))
    }),
    /LLM 模型 default 的 provider 必须是字符串/
  );

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          providers: [],
          models: [
            { id: 'default', provider: 'openai', model: 'test-model' }
          ]
        }
      }))
    }),
    /LLM 配置 providers 必须是对象/
  );

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          providers: { openai: { preset: OPENAI_PRESET, apiKey: 123 } },
          models: [
            { id: 'default', provider: 'openai', model: 'test-model' }
          ]
        }
      }))
    }),
    /LLM provider openai 的 apiKey 必须是字符串/
  );

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          providers: { openai: { preset: 'missing-preset', apiKey: 'secret-value' } },
          models: [
            { id: 'default', provider: 'openai', model: 'test-model' }
          ]
        }
      }))
    }),
    (thrown) => {
      assert.match(thrown.message, /没有可解析的有效 models/);
      assert.match(thrown.message, /openai \(missing-preset\)/);
      assert.doesNotMatch(thrown.message, /secret-value/);
      return true;
    }
  );

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          providers: {openai: {preset: OPENAI_PRESET, apiKey: 'secret-value', baseURL: 123}},
          models: [
            {id: 'default', provider: 'openai', model: 'test-model'}
          ]
        }
      }))
    }),
    /LLM provider openai 的 baseURL 必须是字符串/
  );

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          providers: { openai: { preset: OPENAI_PRESET, apiKey: 'secret-value' } },
          models: [
            { id: 'default', provider: 'openai', model: 'test-model', reasoning: { effort: 'minimal' } }
          ]
        }
      }))
    }),
    /LLM 模型 default 的 reasoning\.effort 必须是/
  );

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          providers: { openai: { preset: OPENAI_PRESET, apiKey: 'secret-value' } },
          models: [
            { id: 'default', provider: 'openai', model: 'test-model', reasoning: { summary: 'verbose' } }
          ]
        }
      }))
    }),
    /LLM 模型 default 的 reasoning\.summary 必须是/
  );

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          providers: { openai: { preset: OPENAI_PRESET } },
          models: [
            { id: 'default', provider: 'openai', model: 'test-model' }
          ]
        }
      }))
    }),
    (thrown) => {
      assert.match(thrown.message, /LLM provider openai 缺少 apiKey/);
      assert.doesNotMatch(thrown.message, /secret-value/);
      return true;
    }
  );
});

test('readLlmModelConfigInfo selects the first profile when selectedModel was removed', () => {
  const info = readLlmModelConfigInfo({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'missing',
        providers: {
          shared: { preset: OPENAI_PRESET, apiKey: 'shared-api-key' }
        },
        models: [
          { id: 'fast', provider: 'shared', model: 'gpt-fast' },
          { id: 'deep', provider: 'shared', model: 'gpt-deep' }
        ]
      }
    }))
  });

  assert.equal(info.selectedModelId, 'fast');
});

test('readLlmConfig reports missing config file without leaking credential-like content', () => {
  const fakeApiKey = `sk-${'secret'}`;
  const error = new Error(`missing ${fakeApiKey}`);
  error.code = 'ENOENT';

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigError(error)
    }),
    (thrown) => {
      assert.equal(thrown instanceof LlmConfigError, true);
      assert.match(thrown.message, /LLM 配置文件不存在/);
      assert.doesNotMatch(thrown.message, new RegExp(fakeApiKey));
      return true;
    }
  );

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          providers: {
            bad: { apiKey: 'secret-value' }
          },
          models: [
            { id: 'default', provider: 'bad', model: 'test-model' }
          ]
        }
      }))
    }),
    /LLM provider bad 缺少 preset/
  );
});

test('readLlmModelConfigInfo keeps openai-chat effort and ignores summary', () => {
  const configText = JSON.stringify({
    llm: {
      selectedModel: 'chat',
      providers: {
        chat: { preset: OPENAI_CHAT_PRESET, apiKey: 'chat-api-key' }
      },
      models: [
        { id: 'chat', provider: 'chat', model: 'gpt-chat', reasoning: { effort: 'high', summary: 'auto' } }
      ]
    }
  });

  const info = readLlmModelConfigInfo({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(configText)
  });

  assert.deepEqual(info.models, [
    { id: 'chat', provider: 'chat', model: 'gpt-chat', reasoningEffort: 'high', contextWindow: undefined }
  ]);
});

test('readLlmModelConfigInfo keeps codex effort for status line', () => {
  const configText = JSON.stringify({
    llm: {
      selectedModel: 'codex',
      providers: {
        codex: { preset: CODEX_OAUTH_PRESET, codexAuthFile: '/tmp/codex-auth.json' }
      },
      models: [
        { id: 'codex', provider: 'codex', model: 'gpt-5.5', reasoning: { effort: 'high' } }
      ]
    }
  });

  const info = readLlmModelConfigInfo({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(configText)
  });

  assert.deepEqual(info.models, [
    { id: 'codex', provider: 'codex', model: 'gpt-5.5', reasoningEffort: 'high', contextWindow: undefined }
  ]);
});

test('readLlmConfig reports invalid JSON', () => {
  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom('{not-json')
    }),
    /LLM 配置文件不是有效 JSON/
  );
});

test('readLlmConfig validates required fields without echoing field values', () => {
  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({
        llm: {
          models: [
            { id: 'default', provider: 'default', model: 'test-model' }
          ]
        }
      }))
    }),
    /LLM 配置缺少 providers/
  );

  assert.throws(
    () => readLlmConfig({
      configPath: '/tmp/echo-config.json',
      readFile: readConfigFrom(JSON.stringify({ llm: { providers: { default: { preset: OPENAI_PRESET, apiKey: 'secret-value' } }, model: 'removed-model' } }))
    }),
    (thrown) => {
      assert.match(thrown.message, /LLM 配置缺少 models/);
      assert.doesNotMatch(thrown.message, /secret-value/);
      return true;
    }
  );
});

test('readLlmConfig surfaces opencode go session header and preset headers', () => {
  const config = readLlmConfig({
    configPath: '/tmp/echo-config.json',
    readFile: readConfigFrom(JSON.stringify({
      llm: {
        selectedModel: 'default',
        providers: {
          default: {
            preset: 'opencode-go',
            apiKey: 'test-api-key'
          }
        },
        models: [
          { id: 'default', provider: 'default', model: 'kimi-k3' }
        ]
      }
    }))
  });

  assert.deepEqual(config, {
    apiKey: 'test-api-key',
    agentType: 'openai-chat',
    baseURL: 'https://opencode.ai/inference/go/openai/v1',
    headers: {'User-Agent': 'echo-tui/1.0'},
    sessionHeader: 'x-opencode-session',
    model: 'kimi-k3',
    contextWindow: undefined,
    tools: DEFAULT_TOOLS
  });
});
