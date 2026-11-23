const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createGeminiAgent,
  createGeminiEndpoint,
  createGeminiRequest,
  parseGeminiSseStream,
  readGeminiStream
} = require('../../src/agent/gemini/agent');
const {
  SKIP_THOUGHT_SIGNATURE_VALIDATOR,
  convertTranscriptToGeminiContents
} = require('../../src/agent/gemini/transcript-converter');
const { convertToolDefinitionsToGeminiTools } = require('../../src/agent/gemini/tool-converter');
const { runWithMockedRetryTimers } = require('./retry-test-helpers');

const TEST_CONFIG = {
  agentType: 'gemini',
  apiKey: 'test-api-key',
  baseURL: 'https://gemini.example/v1beta',
  model: 'gemini-4-argon',
  tools: {
    bash: {
      timeoutMs: null,
      maxOutputBytes: 65536
    }
  }
};

async function* streamFrom(events) {
  for (const event of events) {
    if (event instanceof Error) {
      throw event;
    }

    yield event;
  }
}

/** 把若干字节分片伪装成 fetch 响应体，用来验证跨分片的 SSE 行解析。 */
function createByteStream(chunks) {
  let index = 0;

  return {
    getReader() {
      return {
        async read() {
          if (index >= chunks.length) {
            return {done: true};
          }

          return {done: false, value: Buffer.from(chunks[index++], 'utf8')};
        }
      };
    }
  };
}

/** 直接注入字节分片，用来验证多字节字符被切在两个 chunk 之间时的解码结果。 */
function createByteBufferStream(chunks) {
  let index = 0;

  return {
    getReader() {
      return {
        async read() {
          if (index >= chunks.length) {
            return {done: true};
          }

          return {done: false, value: chunks[index++]};
        }
      };
    }
  };
}

function createEmptyToolRegistry() {
  return {
    isEmpty() {
      return true;
    },
    listDefinitions() {
      return [];
    },
    getHandler() {
      return undefined;
    }
  };
}

function createToolRegistry() {
  return {
    isEmpty() {
      return false;
    },
    listDefinitions() {
      return [
        {
          name: 'run_bash_command',
          description: 'Run bash',
          parameters: { type: 'object' }
        }
      ];
    },
    getHandler() {
      return undefined;
    }
  };
}

function createGeminiThinkingRecord(parts) {
  return {
    role: 'extension',
    text: '',
    extension: {kind: 'gemini_thinking', parts}
  };
}

function createHarness(eventsOrFactory, registry = createEmptyToolRegistry(), configOverrides = {}) {
  const requests = [];
  const requestOptions = [];
  const client = {
    async streamGenerateContent(request, options) {
      requests.push(request);
      requestOptions.push(options);
      const events = typeof eventsOrFactory === 'function' ? eventsOrFactory(request) : eventsOrFactory;
      return streamFrom(events);
    }
  };
  const agent = createGeminiAgent({ ...TEST_CONFIG, ...configOverrides }, registry, {
    createClient() {
      return client;
    }
  });

  return {
    requestOptions,
    requests,
    runTurn(records, callbacks, options) {
      return agent.runTurn(records, callbacks, options);
    }
  };
}

test('Gemini tool converter keeps the full JSON schema in parametersJsonSchema', () => {
  const parameters = {
    type: 'object',
    additionalProperties: false,
    required: ['pattern'],
    properties: {
      pattern: { type: 'string' },
      paths: {type: 'array', items: {type: 'string'}},
      safe_search: {type: 'string', enum: ['off', 'moderate', 'strict']}
    }
  };

  assert.deepEqual(
    convertToolDefinitionsToGeminiTools([{ name: 'glob', description: 'Find files', parameters }]),
    [{
      functionDeclarations: [{
        name: 'glob',
        description: 'Find files',
        parametersJsonSchema: parameters
      }]
    }]
  );
  assert.deepEqual(convertToolDefinitionsToGeminiTools([]), []);
});

test('convertTranscriptToGeminiContents maps turns, merges system text and filters local records', () => {
  assert.deepEqual(
    convertTranscriptToGeminiContents([
      { role: 'system', text: '系统一' },
      { role: 'user', text: 'inspect' },
      { role: 'assistant', text: 'I will inspect.' },
      { role: 'tool_call', text: '', toolCallId: 'call_1', toolName: 'run_bash_command', argumentsText: '{"command":"pwd"}' },
      { role: 'tool_result', text: 'exit_code: 0', toolCallId: 'call_1', toolName: 'run_bash_command', ok: true, details: {kind: 'bash'} },
      { role: 'system', text: '系统二' },
      { role: 'error', text: 'timeout' },
      { role: 'local_notice', text: '已中断' },
      { role: 'reasoning_summary', text: 'thinking' },
      { role: 'extension', text: '', extension: {kind: 'openai_reasoning', item: {type: 'reasoning', encrypted_content: 'hidden'}} },
      { role: 'extension', text: '', extension: {kind: 'anthropic_thinking', block: {type: 'thinking', thinking: 'x', signature: 'sig'}} },
      { role: 'tool_result', text: 'orphan', toolCallId: 'call_missing', toolName: 'glob', ok: true, details: {kind: 'glob', truncated: false} },
      { role: 'user', text: 'continue' }
    ]),
    {
      systemInstruction: {parts: [{text: '系统一'}, {text: '系统二'}]},
      contents: [
        { role: 'user', parts: [{ text: 'inspect' }] },
        {
          role: 'model',
          parts: [
            { text: 'I will inspect.' },
            { functionCall: { args: { command: 'pwd' }, id: 'call_1', name: 'run_bash_command' }, thoughtSignature: SKIP_THOUGHT_SIGNATURE_VALIDATOR }
          ]
        },
        { role: 'user', parts: [{ functionResponse: { id: 'call_1', name: 'run_bash_command', response: { content: 'exit_code: 0' } } }] },
        { role: 'user', parts: [{ text: 'continue' }] }
      ]
    }
  );
});

test('convertTranscriptToGeminiContents aggregates thinking, text and parallel tool calls in one model turn', () => {
  assert.deepEqual(
    convertTranscriptToGeminiContents([
      { role: 'user', text: 'inspect' },
      createGeminiThinkingRecord([
        { text: 'Need parallel calls.', thought: true, thoughtSignature: 'sig-thought' },
        { thoughtSignature: 'sig-empty' }
      ]),
      { role: 'assistant', text: 'Running parallel tools.' },
      { role: 'tool_call', text: '', toolCallId: 'call_00', toolName: 'run_bash_command', argumentsText: '{"command":"pwd"}' },
      { role: 'tool_call', text: '', toolCallId: 'call_01', toolName: 'glob', argumentsText: '{"pattern":"*.ts"}' },
      { role: 'tool_result', text: 'exit_code: 0', toolCallId: 'call_00', toolName: 'run_bash_command', ok: true, details: {kind: 'bash'} },
      { role: 'tool_result', text: 'no matches', toolCallId: 'call_01', toolName: 'glob', ok: true, details: {kind: 'glob', truncated: false} }
    ]),
    {
      contents: [
        { role: 'user', parts: [{ text: 'inspect' }] },
        {
          role: 'model',
          parts: [
            { text: 'Need parallel calls.', thought: true, thoughtSignature: 'sig-thought' },
            { text: '', thoughtSignature: 'sig-empty' },
            { text: 'Running parallel tools.' },
            // 该回合的签名只属于思考块，functionCall 自身仍无签名，因此首个调用补齐哨兵。
            { functionCall: { args: { command: 'pwd' }, id: 'call_00', name: 'run_bash_command' }, thoughtSignature: SKIP_THOUGHT_SIGNATURE_VALIDATOR },
            { functionCall: { args: { pattern: '*.ts' }, id: 'call_01', name: 'glob' } }
          ]
        },
        {
          role: 'user',
          parts: [
            { functionResponse: { id: 'call_00', name: 'run_bash_command', response: { content: 'exit_code: 0' } } },
            { functionResponse: { id: 'call_01', name: 'glob', response: { content: 'no matches' } } }
          ]
        }
      ]
    }
  );
});

test('convertTranscriptToGeminiContents replays tool signatures onto matching function calls', () => {
  const projection = convertTranscriptToGeminiContents([
    { role: 'user', text: 'inspect' },
    createGeminiThinkingRecord([{ toolCallId: 'call_1', thoughtSignature: 'sig-tool' }]),
    { role: 'tool_call', text: '', toolCallId: 'call_1', toolName: 'run_bash_command', argumentsText: '{"command":"pwd"}' },
    { role: 'tool_result', text: 'exit_code: 0', toolCallId: 'call_1', toolName: 'run_bash_command', ok: true, details: {kind: 'bash'} },
    createGeminiThinkingRecord([{ text: 'Second step.', thought: true, thoughtSignature: 'sig-second' }]),
    { role: 'tool_call', text: '', toolCallId: 'call_2', toolName: 'glob', argumentsText: '{"pattern":"*.ts"}' }
  ]);

  assert.deepEqual(projection.contents, [
    { role: 'user', parts: [{ text: 'inspect' }] },
    {
      role: 'model',
      parts: [
        { functionCall: { args: { command: 'pwd' }, id: 'call_1', name: 'run_bash_command' }, thoughtSignature: 'sig-tool' }
      ]
    },
    { role: 'user', parts: [{ functionResponse: { id: 'call_1', name: 'run_bash_command', response: { content: 'exit_code: 0' } } }] },
    {
      role: 'model',
      parts: [
        { text: 'Second step.', thought: true, thoughtSignature: 'sig-second' },
        { functionCall: { args: { pattern: '*.ts' }, id: 'call_2', name: 'glob' }, thoughtSignature: SKIP_THOUGHT_SIGNATURE_VALIDATOR }
      ]
    }
  ]);
});

test('convertTranscriptToGeminiContents only adds the skip sentinel when a turn has no signature', () => {
  const unsignedTurn = convertTranscriptToGeminiContents([
    { role: 'tool_call', text: '', toolCallId: 'call_1', toolName: 'glob', argumentsText: '{"pattern":"a"}' },
    { role: 'tool_call', text: '', toolCallId: 'call_2', toolName: 'glob', argumentsText: '{"pattern":"b"}' }
  ]).contents[0].parts;

  // 同轮全部未签名：只为首个 functionCall 补哨兵，其余保持原样。
  assert.deepEqual(unsignedTurn.map((part) => part.thoughtSignature), [SKIP_THOUGHT_SIGNATURE_VALIDATOR, undefined]);

  const partiallySignedTurn = convertTranscriptToGeminiContents([
    { role: 'tool_call', text: '', toolCallId: 'call_1', toolName: 'glob', argumentsText: '{"pattern":"a"}' },
    { role: 'tool_call', text: '', toolCallId: 'call_2', toolName: 'glob', argumentsText: '{"pattern":"b"}' },
    createGeminiThinkingRecord([{ toolCallId: 'call_2', thoughtSignature: 'sig-real' }])
  ]).contents[0].parts;

  // 同轮已有真实签名时不得混入哨兵，否则服务端会认为签名被篡改。
  assert.deepEqual(partiallySignedTurn.map((part) => part.thoughtSignature), [undefined, 'sig-real']);
});

test('convertTranscriptToGeminiContents keeps tool signatures scoped to their own model turn', () => {
  const records = [
    { role: 'user', text: 'go' },
    createGeminiThinkingRecord([{ toolCallId: 'gemini-fn-0', thoughtSignature: 'sig-A' }]),
    { role: 'tool_call', text: '', toolCallId: 'gemini-fn-0', toolName: 'glob', argumentsText: '{"pattern":"a"}' },
    { role: 'tool_result', text: 'a.ts', toolCallId: 'gemini-fn-0', toolName: 'glob', ok: true, details: {kind: 'glob', truncated: false} },
    createGeminiThinkingRecord([{ toolCallId: 'gemini-fn-0', thoughtSignature: 'sig-B' }]),
    { role: 'tool_call', text: '', toolCallId: 'gemini-fn-0', toolName: 'read_files', argumentsText: '{"files":[]}' },
    { role: 'tool_result', text: 'ok', toolCallId: 'gemini-fn-0', toolName: 'read_files', ok: true, details: {kind: 'read_files', truncated: false} }
  ];

  const signaturesOf = (projection) => projection.contents
    .filter((content) => content.role === 'model')
    .map((content) => content.parts.filter((part) => part.functionCall).map((part) => part.thoughtSignature));

  // 两轮共用同一个 call id 时签名必须各归本 turn：全局回填会把后一轮的 sig-B 写到第一轮。
  assert.deepEqual(signaturesOf(convertTranscriptToGeminiContents(records)), [['sig-A'], ['sig-B']]);
});

test('convertTranscriptToGeminiContents never reuses a previous turn signature', () => {
  const projection = convertTranscriptToGeminiContents([
    createGeminiThinkingRecord([{ toolCallId: 'gemini-fn-0', thoughtSignature: 'sig-A' }]),
    { role: 'tool_call', text: '', toolCallId: 'gemini-fn-0', toolName: 'glob', argumentsText: '{"pattern":"a"}' },
    { role: 'tool_result', text: 'a.ts', toolCallId: 'gemini-fn-0', toolName: 'glob', ok: true, details: {kind: 'glob', truncated: false} },
    { role: 'tool_call', text: '', toolCallId: 'gemini-fn-0', toolName: 'read_files', argumentsText: '{"files":[]}' },
    { role: 'tool_result', text: 'ok', toolCallId: 'gemini-fn-0', toolName: 'read_files', ok: true, details: {kind: 'read_files', truncated: false} }
  ]);
  const signatures = projection.contents
    .filter((content) => content.role === 'model')
    .map((content) => content.parts.filter((part) => part.functionCall).map((part) => part.thoughtSignature));

  // 第二轮没有任何签名时必须退回跨 provider 哨兵，而不是继承上一轮的 sig-A。
  assert.deepEqual(signatures, [['sig-A'], [SKIP_THOUGHT_SIGNATURE_VALIDATOR]]);
});

test('convertTranscriptToGeminiContents maps tool result images and user attachments', () => {
  assert.deepEqual(
    convertTranscriptToGeminiContents([
      {
        role: 'user',
        text: '看 @image.png',
        attachments: [
          {kind: 'image', mediaType: 'image/png', dataBase64: 'dXNlcg==', path: 'image.png', sizeBytes: 4},
          {kind: 'image', mediaType: 'image/bmp', dataBase64: 'ignored', path: 'c.bmp', sizeBytes: 4}
        ]
      },
      { role: 'tool_call', text: '', toolCallId: 'call_img', toolName: 'read_files', argumentsText: '{"files":[{"path":"a.png"}]}' },
      {
        role: 'tool_result',
        text: 'image_attached: true',
        toolCallId: 'call_img',
        toolName: 'read_files',
        ok: true,
        details: {kind: 'read_files', truncated: false},
        attachments: [{kind: 'image', mediaType: 'image/webp', dataBase64: 'dG9vbA==', path: 'a.webp', sizeBytes: 4}]
      }
    ]),
    {
      contents: [
        {
          role: 'user',
          parts: [
            {text: '看 @image.png'},
            {inlineData: {data: 'dXNlcg==', mimeType: 'image/png'}}
          ]
        },
        {
          role: 'model',
          parts: [
            {functionCall: {args: {files: [{path: 'a.png'}]}, id: 'call_img', name: 'read_files'}, thoughtSignature: SKIP_THOUGHT_SIGNATURE_VALIDATOR}
          ]
        },
        {
          role: 'user',
          parts: [{
            functionResponse: {
              id: 'call_img',
              name: 'read_files',
              response: {content: 'image_attached: true'},
              parts: [{inlineData: {data: 'dG9vbA==', mimeType: 'image/webp'}}]
            }
          }]
        }
      ]
    }
  );
});

test('convertTranscriptToGeminiContents reports tool errors, shell records and invalid arguments', () => {
  assert.deepEqual(
    convertTranscriptToGeminiContents([
      {
        role: 'shell',
        text: '$ pwd',
        command: 'pwd',
        exitCode: 0,
        includeInContext: true,
        output: '/workspace',
        timedOut: false,
        truncated: false
      },
      {
        role: 'shell',
        text: '$ cat secret [local]',
        command: 'cat secret',
        exitCode: 0,
        includeInContext: false,
        output: 'secret',
        timedOut: false,
        truncated: false
      },
      { role: 'tool_call', text: '', toolCallId: 'call_bad', toolName: 'glob', argumentsText: '{"pattern":"*.ts", "paths": ' },
      { role: 'tool_result', text: 'bad args', toolCallId: 'call_bad', toolName: 'glob', ok: false, details: {kind: 'glob', truncated: false} },
      { role: 'tool_call', text: '', toolCallId: 'call_ok', toolName: 'read_files', argumentsText: '{"files":[{"path":"missing"}]}' },
      { role: 'tool_result', text: 'not found', toolCallId: 'call_ok', toolName: 'read_files', ok: false, details: {kind: 'read_files', truncated: false} }
    ]).contents,
    [
      {
        role: 'user',
        parts: [{ text: 'The user ran a local bash command.\ncommand: pwd\nexit_code: 0\n\nterminal_output:\n/workspace' }]
      },
      {
        role: 'user',
        parts: [{
          text: 'On the last attempt the model called the tool glob, but the call arguments were invalid. The tool arguments were not a valid JSON object, so the tool was not executed. Raw arguments: {"pattern":"*.ts", "paths":\n\nError returned by the tool: bad args\nFix the arguments and call the tool again.'
        }]
      },
      {
        role: 'model',
        parts: [
          {functionCall: {args: {files: [{path: 'missing'}]}, id: 'call_ok', name: 'read_files'}, thoughtSignature: SKIP_THOUGHT_SIGNATURE_VALIDATOR}
        ]
      },
      {
        role: 'user',
        parts: [{ functionResponse: { id: 'call_ok', name: 'read_files', response: { error: 'not found' } } }]
      }
    ]
  );
});

test('createGeminiRequest maps reasoning effort onto thinkingConfig', () => {
  const records = [{ role: 'user', text: 'hello' }];
  const thinkingConfigOf = (overrides) => createGeminiRequest(records, { ...TEST_CONFIG, ...overrides }).generationConfig;

  assert.deepEqual(thinkingConfigOf({}), { thinkingConfig: { includeThoughts: true } });
  assert.deepEqual(thinkingConfigOf({ reasoningEffort: 'none' }), undefined);
  assert.deepEqual(thinkingConfigOf({ reasoningEffort: 'low' }), { thinkingConfig: { includeThoughts: true, thinkingLevel: 'low' } });
  assert.deepEqual(thinkingConfigOf({ reasoningEffort: 'max' }), { thinkingConfig: { includeThoughts: true, thinkingLevel: 'high' } });
  assert.deepEqual(
    thinkingConfigOf({ model: 'gemini-2.5-pro', reasoningEffort: 'medium' }),
    { thinkingConfig: { includeThoughts: true, thinkingBudget: 4096 } }
  );
  assert.deepEqual(
    thinkingConfigOf({ model: 'gemini-2.5-pro', reasoningEffort: 'none' }),
    { thinkingConfig: { thinkingBudget: 0 } }
  );
});

test('createGeminiRequest carries tools but disables calls for compaction requests', () => {
  const records = [{ role: 'user', text: 'summarize' }];

  assert.deepEqual(createGeminiRequest(records, TEST_CONFIG, createToolRegistry()).tools, [
    { functionDeclarations: [{ name: 'run_bash_command', description: 'Run bash', parametersJsonSchema: { type: 'object' } }] }
  ]);
  assert.equal('toolConfig' in createGeminiRequest(records, TEST_CONFIG, createToolRegistry()), false);

  const compactionRequest = createGeminiRequest(records, TEST_CONFIG, createToolRegistry(), {isCompaction: true, includeToolDefinitions: true});

  assert.deepEqual(compactionRequest.tools, [
    { functionDeclarations: [{ name: 'run_bash_command', description: 'Run bash', parametersJsonSchema: { type: 'object' } }] }
  ]);
  assert.deepEqual(compactionRequest.toolConfig, { functionCallingConfig: { mode: 'NONE' } });

  // 引用总结等一次性摘要请求缺省剥离工具定义，因此也不需要禁止调用的 toolConfig。
  const summaryOnly = createGeminiRequest(records, TEST_CONFIG, createToolRegistry(), {isCompaction: true});

  assert.equal('tools' in summaryOnly, false);
  assert.equal('toolConfig' in summaryOnly, false);
});

test('createGeminiEndpoint normalizes model prefixes and default base URL', () => {
  assert.equal(
    createGeminiEndpoint({ model: 'models/gemini-4-argon', baseURL: 'https://gateway.example/v1beta/' }),
    'https://gateway.example/v1beta/models/gemini-4-argon:streamGenerateContent?alt=sse'
  );
  assert.equal(
    createGeminiEndpoint({ model: 'models/models/gemini-4-argon' }),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-argon:streamGenerateContent?alt=sse'
  );
});

test('createGeminiAgent posts an SSE request with x-goog-api-key and provider headers', async () => {
  const harness = createHarness(
    [{ candidates: [{ content: { parts: [{ text: 'hi' }] }, finishReason: 'STOP' }] }],
    createEmptyToolRegistry(),
    { headers: { 'User-Agent': 'echo-tui/1.0', 'x-opencode-session': 'session-1' } }
  );

  const result = await harness.runTurn([{ role: 'user', text: 'hello' }], {});

  assert.equal(result.draft, 'hi');
  assert.equal(harness.requests[0].url, 'https://gemini.example/v1beta/models/gemini-4-argon:streamGenerateContent?alt=sse');
  assert.deepEqual(harness.requests[0].headers, {
    'Content-Type': 'application/json',
    'User-Agent': 'echo-tui/1.0',
    'x-opencode-session': 'session-1',
    'x-goog-api-key': 'test-api-key'
  });
  assert.deepEqual(JSON.parse(harness.requests[0].body), {
    contents: [{ role: 'user', parts: [{ text: 'hello' }] }],
    generationConfig: { thinkingConfig: { includeThoughts: true } }
  });
  assert.equal(harness.requestOptions[0].signal instanceof AbortSignal, true);
});

test('createGeminiAgent streams answer text, thought drafts and usage metadata', async () => {
  const harness = createHarness([
    { candidates: [{ content: { parts: [{ text: 'Need', thought: true }] } }] },
    { candidates: [{ content: { parts: [{ text: ' to look.', thought: true, thoughtSignature: 'sig-1' }] } }] },
    { candidates: [{ content: { parts: [{ text: 'Done.' }] } }] },
    {
      candidates: [{ content: { parts: [] }, finishReason: 'STOP' }],
      usageMetadata: {
        promptTokenCount: 40,
        toolUsePromptTokenCount: 3,
        cachedContentTokenCount: 100,
        candidatesTokenCount: 5,
        thoughtsTokenCount: 7
      }
    }
  ]);
  const callbacks = [];

  const result = await harness.runTurn([{ role: 'user', text: 'think' }], {
    onReasoningUpdate(update) {
      callbacks.push(['reasoning', update]);
    },
    onToken(delta, draft) {
      callbacks.push(['token', delta, draft]);
    }
  });

  assert.deepEqual(result, {
    draft: 'Done.',
    providerRecords: [createGeminiThinkingRecord([{ text: 'Need to look.', thought: true, thoughtSignature: 'sig-1' }])],
    toolCalls: [],
    usage: {inputTokens: 43, cacheReadInputTokens: 100, outputTokens: 12},
    usageInputTokens: 43
  });
  assert.deepEqual(callbacks, [
    ['reasoning', {kind: 'draft', text: 'Need'}],
    ['reasoning', {kind: 'draft', text: 'Need to look.'}],
    ['token', 'Done.', 'Done.'],
    ['reasoning', {kind: 'complete', text: 'Need to look.'}]
  ]);
});

test('createGeminiAgent keeps reading usage metadata after the terminal finish reason', async () => {
  const harness = createHarness([
    { candidates: [{ content: { parts: [{ text: 'done' }] }, finishReason: 'STOP' }] },
    { usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4 } }
  ]);

  // 终止原因与 usage 分属两个事件时必须都吸收，否则上下文用量与 /usage 会丢统计。
  const result = await harness.runTurn([{ role: 'user', text: 'hello' }]);

  assert.equal(result.draft, 'done');
  assert.deepEqual(result.usage, {inputTokens: 12, outputTokens: 4});
  assert.equal(result.usageInputTokens, 12);
});

test('createGeminiAgent persists function call signatures for the next round trip', async () => {
  const harness = createHarness([
    { candidates: [{ content: { parts: [{ text: 'Need a tool.', thought: true }] } }] },
    {
      candidates: [{
        content: {
          parts: [{ functionCall: { id: 'call_1', name: 'run_bash_command', args: { command: 'pwd' } }, thoughtSignature: 'sig-tool' }]
        }
      }]
    },
    { candidates: [{ content: { parts: [] }, finishReason: 'STOP' }] }
  ], createToolRegistry());

  const result = await harness.runTurn([{ role: 'user', text: 'inspect' }]);

  assert.deepEqual(result.toolCalls, [{ callId: 'call_1', toolName: 'run_bash_command', argumentsText: '{"command":"pwd"}' }]);
  assert.deepEqual(result.providerRecords, [createGeminiThinkingRecord([
    { text: 'Need a tool.', thought: true },
    { thoughtSignature: 'sig-tool', toolCallId: 'call_1' }
  ])]);

  // 第二轮必须把签名回传到同一个 functionCall part，否则 Gemini 会拒绝继续推理。
  const [{ parts }] = convertTranscriptToGeminiContents([
    { role: 'user', text: 'inspect' },
    ...result.providerRecords,
    {
      role: 'tool_call',
      text: '',
      toolCallId: result.toolCalls[0].callId,
      toolName: result.toolCalls[0].toolName,
      argumentsText: result.toolCalls[0].argumentsText
    },
    { role: 'tool_result', text: 'exit_code: 0', toolCallId: 'call_1', toolName: 'run_bash_command', ok: true, details: {kind: 'bash'} }
  ]).contents.slice(1);

  assert.deepEqual(parts, [
    { text: 'Need a tool.', thought: true },
    { functionCall: { args: { command: 'pwd' }, id: 'call_1', name: 'run_bash_command' }, thoughtSignature: 'sig-tool' }
  ]);
});

test('createGeminiAgent synthesizes stable call ids and defaults missing args', async () => {
  const harness = createHarness([
    {
      candidates: [{
        content: {
          parts: [
            { functionCall: { name: 'glob', args: { pattern: '*.ts' } } },
            { functionCall: { name: 'read_files' } }
          ]
        }
      }]
    },
    { candidates: [{ content: { parts: [] }, finishReason: 'STOP' }] }
  ], createToolRegistry());

  const result = await harness.runTurn([{ role: 'user', text: 'inspect' }]);

  assert.deepEqual(result.toolCalls, [
    { callId: 'gemini-fn-0', toolName: 'glob', argumentsText: '{"pattern":"*.ts"}' },
    { callId: 'gemini-fn-1', toolName: 'read_files', argumentsText: '{}' }
  ]);
});

test('createGeminiAgent avoids colliding synthesized call ids with server ids', async () => {
  const harness = createHarness([
    {
      candidates: [{
        content: {
          parts: [
            { functionCall: { id: 'gemini-fn-1', name: 'glob', args: { pattern: 'a' } } },
            { functionCall: { name: 'glob', args: { pattern: 'b' } } }
          ]
        }
      }]
    },
    { candidates: [{ finishReason: 'STOP' }] }
  ], createToolRegistry());

  const result = await harness.runTurn([{ role: 'user', text: 'inspect' }]);

  // 第二个调用没有 id，合成值必须避开服务端已占用的 gemini-fn-1。
  assert.deepEqual(result.toolCalls.map((call) => call.callId), ['gemini-fn-1', 'gemini-fn-1-1']);
});

test('createGeminiAgent keeps synthesized call ids unique across resumed turns', async () => {
  const attempts = [
    [
      { candidates: [{ content: { parts: [{ functionCall: { name: 'glob', args: { pattern: 'a' } } }] } }] },
      { candidates: [{ finishReason: 'STOP' }] }
    ],
    [
      { candidates: [{ content: { parts: [{ functionCall: { name: 'glob', args: { pattern: 'b' } } }] } }] },
      { candidates: [{ finishReason: 'STOP' }] }
    ]
  ];
  let attemptIndex = 0;
  const harness = createHarness(() => attempts[Math.min(attemptIndex++, attempts.length - 1)], createToolRegistry());

  // 第一轮没有服务端 id，合成 gemini-fn-0。
  const first = await harness.runTurn([{ role: 'user', text: 'go' }]);

  assert.deepEqual(first.toolCalls.map((call) => call.callId), ['gemini-fn-0']);

  // 续轮时历史已占用该 id；新的无 id 调用必须避让，否则签名与配对键会跨轮串用。
  const second = await harness.runTurn([
    { role: 'user', text: 'go' },
    { role: 'tool_call', text: '', toolCallId: 'gemini-fn-0', toolName: 'glob', argumentsText: '{"pattern":"a"}' },
    { role: 'tool_result', text: 'a.ts', toolCallId: 'gemini-fn-0', toolName: 'glob', ok: true, details: {kind: 'glob', truncated: false} }
  ]);

  assert.deepEqual(second.toolCalls.map((call) => call.callId), ['gemini-fn-0-1']);
});

test('createGeminiAgent reports tool arguments as stream deltas', async () => {
  const deltas = [];

  await createHarness([
    { candidates: [{ content: { parts: [{ functionCall: { name: 'glob', args: { pattern: '*.ts' } } }] } }] },
    { candidates: [{ finishReason: 'STOP' }] }
  ], createToolRegistry()).runTurn([{ role: 'user', text: 'inspect' }], {
    onStreamDelta(text) {
      deltas.push(text);
    }
  });

  // 纯工具调用回合也要上报输出量，否则大参数工具的状态栏速率恒为 0 t/s。
  assert.deepEqual(deltas, ['{"pattern":"*.ts"}']);
});

test('createGeminiAgent rejects malformed function call arguments instead of executing empty args', async () => {
  for (const args of ['not-an-object', 42, ['cmd'], true]) {
    await assert.rejects(
      () => createHarness([
        { candidates: [{ content: { parts: [{ functionCall: { name: 'glob', args } }] } }] },
        { candidates: [{ finishReason: 'STOP' }] }
      ], createToolRegistry()).runTurn([{ role: 'user', text: 'inspect' }], {}),
      /不完整工具调用/,
      JSON.stringify(args)
    );
  }

  // 无参工具可能省略 args 或返回 null，这两种情况必须保持可调用。
  const result = await createHarness([
    {
      candidates: [{
        content: {
          parts: [
            { functionCall: { name: 'glob' } },
            { functionCall: { name: 'glob', args: null } }
          ]
        }
      }]
    },
    { candidates: [{ finishReason: 'STOP' }] }
  ], createToolRegistry()).runTurn([{ role: 'user', text: 'inspect' }]);

  assert.deepEqual(result.toolCalls.map((call) => call.argumentsText), ['{}', '{}']);
});

test('createGeminiAgent rejects unsupported finish reasons and incomplete streams', async () => {
  await assert.rejects(
    () => createHarness([{ candidates: [{ finishReason: 'MAX_TOKENS' }] }]).runTurn([{ role: 'user', text: 'hello' }], {}),
    /模型响应达到 max_tokens 限制/
  );
  await assert.rejects(
    () => createHarness([{ candidates: [{ finishReason: 'SAFETY' }] }]).runTurn([{ role: 'user', text: 'hello' }], {}),
    /模型响应被服务端安全策略拒绝/
  );
  await assert.rejects(
    () => createHarness([{ candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL' }] }]).runTurn([{ role: 'user', text: 'hello' }], {}),
    /格式错误的工具调用/
  );
  await assert.rejects(
    () => createHarness([{ candidates: [{ finishReason: 'SOMETHING_NEW' }] }]).runTurn([{ role: 'user', text: 'hello' }], {}),
    /不支持的停止原因/
  );
  await assert.rejects(
    () => createHarness([{ candidates: [{ content: { parts: [{ text: 'partial' }] } }] }]).runTurn([{ role: 'user', text: 'hello' }], {}),
    /模型响应流未完成/
  );
});

test('createGeminiAgent terminates prompt-level content blocks without retrying', async () => {
  const harness = createHarness([{ promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: { promptTokenCount: 5 } }]);

  await assert.rejects(
    () => runWithMockedRetryTimers(() => harness.runTurn([{ role: 'user', text: 'hello' }], {})),
    (error) => {
      assert.equal(error.kind, 'content_filter');
      assert.match(error.message, /安全策略拒绝/);
      assert.match(error.message, /SAFETY/);
      return true;
    }
  );

  // 提示词级拦截不可恢复，重试只会重复被拒。
  assert.equal(harness.requests.length, 1);
});

test('createGeminiAgent classifies in-stream errors, retries rate limits and redacts credentials', async () => {
  const attempts = [
    [{ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota per minute exceeded' } }],
    [{ candidates: [{ content: { parts: [{ text: 'recovered' }] }, finishReason: 'STOP' }] }]
  ];
  let attemptIndex = 0;
  const retries = [];
  const harness = createHarness(() => attempts[Math.min(attemptIndex++, attempts.length - 1)]);

  const result = await runWithMockedRetryTimers(() => harness.runTurn([{ role: 'user', text: 'hello' }], {
    onProviderRetry(retry) {
      retries.push(retry);
    }
  }));

  assert.equal(result.draft, 'recovered');
  assert.equal(harness.requests.length, 2);
  assert.deepEqual(retries.map((retry) => [retry.kind, retry.retryCount]), [['rate_limit', 1]]);

  // 超时类 gRPC 码必须进入瞬时错误重试，而不是被当成未知失败直接失败。
  const timeoutAttempts = [
    [{ error: { status: 'DEADLINE_EXCEEDED', message: 'deadline exceeded' } }],
    [{ candidates: [{ content: { parts: [{ text: 'late' }] }, finishReason: 'STOP' }] }]
  ];
  let timeoutIndex = 0;
  const timeoutHarness = createHarness(() => timeoutAttempts[Math.min(timeoutIndex++, timeoutAttempts.length - 1)]);
  const timeoutResult = await runWithMockedRetryTimers(() => timeoutHarness.runTurn([{ role: 'user', text: 'hello' }], {}));

  assert.equal(timeoutResult.draft, 'late');
  assert.equal(timeoutHarness.requests.length, 2);

  // 网关可能原样回显未标注形态的凭据，模式匹配覆盖不到，必须按真实值替换。
  const fatalHarness = createHarness(
    [{ error: { status: 'UNAUTHENTICATED', message: 'rejected key test-api-key and header hidden-header-value' } }],
    createEmptyToolRegistry(),
    { headers: {'x-source': 'hidden-header-value'} }
  );

  await assert.rejects(
    () => fatalHarness.runTurn([{ role: 'user', text: 'hello' }], {}),
    (error) => {
      assert.equal(error.kind, 'auth');
      assert.match(error.message, /Gemini 模型服务错误/);
      assert.doesNotMatch(error.message, /test-api-key/);
      assert.doesNotMatch(error.message, /hidden-header-value/);
      assert.match(error.message, /<redacted>/);
      return true;
    }
  );
});

test('readGeminiStream treats abort as user interruption instead of service failure', async () => {
  const controller = new AbortController();

  await assert.rejects(
    () => readGeminiStream(streamFrom([{ candidates: [{ content: { parts: [{ text: 'partial' }] } }] }]), {}, {}),
    /模型响应流未完成/
  );

  controller.abort();

  await assert.rejects(
    () => readGeminiStream(streamFrom([{ candidates: [{ content: { parts: [{ text: 'partial' }] } }] }]), {}, { abortSignal: controller.signal }),
    (error) => {
      assert.equal(error.name, 'AgentAbortError');
      assert.doesNotMatch(error.message, /模型响应流异常/);
      return true;
    }
  );
});

test('createGeminiAgent surfaces mid-stream cancellation as AgentAbortError', async () => {
  const controller = new AbortController();
  const agent = createGeminiAgent(TEST_CONFIG, createEmptyToolRegistry(), {
    createClient() {
      return {
        async streamGenerateContent() {
          return (async function* () {
            yield { candidates: [{ content: { parts: [{ text: 'first' }] } }] };
            controller.abort();
            const error = new Error('aborted by caller');
            error.name = 'AbortError';
            throw error;
          })();
        }
      };
    }
  });

  // 进行中取消不能被包装成模型服务失败，否则 app 会把用户中断显示成 provider 错误。
  await assert.rejects(
    () => agent.runTurn([{ role: 'user', text: 'hi' }], {}, { abortSignal: controller.signal }),
    (error) => {
      assert.equal(error.name, 'AgentAbortError');
      assert.doesNotMatch(error.message, /模型响应流异常/);
      return true;
    }
  );
});

test('parseGeminiSseStream splits chunked events and tolerates CRLF plus a trailing event', async () => {
  const events = [];
  const stream = createByteStream([
    'data: {"candidates":[{"content":{"parts":[{"te',
    'xt":"hi"}]},"finishReason":"STOP"}]}\r\n\r\n',
    ': keep-alive\n\n',
    'data: {"usageMetadata":{"promptTokenCount":7}}\n\n',
    'data: {"usageMetadata":{"promptTokenCount":9}}'
  ]);

  for await (const event of parseGeminiSseStream(stream)) {
    events.push(event);
  }

  assert.deepEqual(events, [
    { candidates: [{ content: { parts: [{ text: 'hi' }] }, finishReason: 'STOP' }] },
    { usageMetadata: { promptTokenCount: 7 } },
    { usageMetadata: { promptTokenCount: 9 } }
  ]);
});

test('parseGeminiSseStream rejects malformed event payloads as incomplete streams', async () => {
  await assert.rejects(
    async () => {
      for await (const _event of parseGeminiSseStream(createByteStream(['data: {not-json}\n\n']))) {
        // 消费整条流以触发解析失败。
      }
    },
    (error) => {
      assert.equal(error.kind, 'stream_incomplete');
      assert.match(error.message, /无效的事件负载/);
      return true;
    }
  );
});

test('parseGeminiSseStream keeps multi-byte characters intact across byte chunks', async () => {
  const payload = 'data: {"candidates":[{"content":{"parts":[{"text":"中文🙂"}]},"finishReason":"STOP"}]}\n\n';
  const bytes = Buffer.from(payload, 'utf8');
  const emojiOffset = bytes.indexOf(Buffer.from('🙂', 'utf8'));

  // 自校验：必须真的把 4 字节 emoji 切开，否则用例没有覆盖解码边界。
  assert.ok(emojiOffset > 0);

  const events = [];

  for await (const event of parseGeminiSseStream(createByteBufferStream([
    bytes.subarray(0, emojiOffset + 2),
    bytes.subarray(emojiOffset + 2)
  ]))) {
    events.push(event);
  }

  assert.deepEqual(events, [{ candidates: [{ content: { parts: [{ text: '中文🙂' }] }, finishReason: 'STOP' }] }]);
});

test('createGeminiAgent requires a client that can stream generateContent', () => {
  assert.throws(
    () => createGeminiAgent(TEST_CONFIG, createEmptyToolRegistry(), { createClient: () => ({}) }),
    /无法启动模型响应/
  );
});
