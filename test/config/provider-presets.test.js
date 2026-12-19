const test = require('node:test');
const assert = require('node:assert/strict');

const { getProviderPreset, listProviderPresets } = require('../../src/config/provider-presets');

test('provider preset list hides fake agent from /config choices', () => {
  assert.equal(getProviderPreset('fake-agent').agentType, 'fake');
  assert.equal(listProviderPresets().some((preset) => preset.id === 'fake-agent'), false);
});

test('ollama preset targets the local OpenAI-compatible endpoint without api key', () => {
  const preset = getProviderPreset('ollama');

  assert.equal(preset.agentType, 'openai-chat');
  assert.equal(preset.apiKeyRequired, false);
  assert.equal(preset.defaultApiKey, 'ollama');
  assert.equal(preset.baseURLMode, 'fixed');
  assert.equal(preset.baseURL, 'http://localhost:11434/v1');
  assert.deepEqual(preset.suggestedModels, ['llama3.1:8b', 'qwen2.5-coder:7b', 'deepseek-r1:7b']);
});

test('opencode go presets pin inference endpoints and declare the session affinity header', () => {
  const chat = getProviderPreset('opencode-go');
  const responses = getProviderPreset('opencode-go-responses');
  const anthropic = getProviderPreset('opencode-go-anthropic');

  assert.equal(chat.agentType, 'openai-chat');
  assert.equal(chat.baseURL, 'https://opencode.ai/inference/go/openai/v1');
  assert.equal(chat.sessionHeader, 'x-opencode-session');
  assert.deepEqual(chat.headers, {'User-Agent': 'echo-tui/1.0'});
  assert.deepEqual(chat.suggestedModels, ['glm-5.2', 'kimi-k3', 'deepseek-v4-pro', 'mimo-v2.5', 'omen-alpha']);

  assert.equal(responses.agentType, 'openai');
  assert.equal(responses.baseURL, 'https://opencode.ai/inference/go/openai/v1');
  assert.equal(responses.sessionHeader, 'x-opencode-session');
  assert.deepEqual(responses.suggestedModels, ['gpt-5.6-luna', 'grok-4.6']);

  assert.equal(anthropic.agentType, 'anthropic');
  assert.equal(anthropic.baseURL, 'https://opencode.ai/inference/go/anthropic');
  assert.equal(anthropic.sessionHeader, 'x-opencode-session');
  assert.deepEqual(anthropic.suggestedModels, ['minimax-m3', 'qwen3.8-max', 'qwen3.7-plus']);
});

test('openai codex preset declares the session affinity header used by ChatGPT cache routing', () => {
  const preset = getProviderPreset('openai-codex-oauth');

  assert.equal(preset.agentType, 'codex');
  assert.equal(preset.sessionHeader, 'session-id');
});

test('gemini compatible preset targets the native generateContent protocol', () => {
  const preset = getProviderPreset('gemini-compatible-api');

  assert.equal(preset.agentType, 'gemini');
  assert.equal(preset.baseURLMode, 'optional');
  assert.equal(preset.baseURL, undefined);
  assert.deepEqual(preset.suggestedModels, ['gemini-3.1-pro-preview', 'gemini-3.5-flash']);
});

test('opencode go gemini preset pins the inference v1beta endpoint and session header', () => {
  const preset = getProviderPreset('opencode-go-gemini');

  assert.equal(preset.agentType, 'gemini');
  assert.equal(preset.baseURLMode, 'fixed');
  assert.equal(preset.baseURL, 'https://opencode.ai/inference/go/google/v1beta');
  assert.equal(preset.sessionHeader, 'x-opencode-session');
  assert.deepEqual(preset.headers, {'User-Agent': 'echo-tui/1.0'});
  assert.deepEqual(preset.suggestedModels, ['gemini-4-argon']);
  assert.ok(listProviderPresets().some((candidate) => candidate.id === 'opencode-go-gemini'));
});
