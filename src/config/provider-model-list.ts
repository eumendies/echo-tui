import {randomUUID} from 'node:crypto';

import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';

import {redactSensitiveText} from '../agent/agent-errors';
import {CODEX_OAUTH_MODELS_URL, resolveCodexOAuthCredential} from './codex-oauth';
import {isOpencodeGoBaseUrl} from './opencode-usage';
import {getProviderPreset, providerRequiresApiKey} from './provider-presets';
import type {AgentType, CodexOAuthCredential, CodexOAuthRuntimeConfig} from '../types/agent';
import type {CommandConfigListModelsResult, ConfigProviderDraft, ConfigRemoteModel} from '../types/command';

type ClientOptions = {apiKey: string; baseURL?: string; defaultHeaders?: Record<string, string>; maxRetries?: number};

type OpenAiModelListClient = {
  models?: {
    list?: () => Promise<unknown>;
  };
};

type AnthropicModelListClient = {
  models?: {
    list?: (params?: unknown) => Promise<unknown>;
  };
};

type ProviderModelListDependencies = {
  AnthropicClient?: new (options: ClientOptions) => unknown;
  fetch?: typeof fetch;
  OpenAIClient?: new (options: ClientOptions) => unknown;
  resolveCodexOAuthCredential?: (config: CodexOAuthRuntimeConfig) => Promise<CodexOAuthCredential>;
};

type ProviderModelListKind = 'openai' | 'anthropic' | 'gemini' | 'codex';

type ProviderConnection = {
  apiKey: string;
  baseURL?: string;
  codexAuthFile?: string;
  headers?: Record<string, string>;
  listKind: ProviderModelListKind;
};

const MODEL_LIST_KIND_BY_AGENT_TYPE: Partial<Record<AgentType, ProviderModelListKind>> = {
  'openai': 'openai',
  'openai-chat': 'openai',
  'anthropic': 'anthropic',
  'gemini': 'gemini',
  'codex': 'codex'
};

const MODEL_LIST_MAX_RETRIES = 3;
const MODEL_LIST_LIMIT = 100;
const GEMINI_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
// OpenCode Go 各协议共用 /v1/models；OpenAI SDK 追加 /models，Anthropic SDK 追加 /v1/models。
const OPENCODE_GO_CATALOG_BASE = 'https://opencode.ai/inference/go';

function resolveProviderConnection(provider: ConfigProviderDraft): CommandConfigListModelsResult | ProviderConnection {
  const preset = getProviderPreset(provider.preset);
  const providerLabel = provider.label || provider.id;

  if (!preset) {
    return {ok: false, reason: 'invalid', error: `provider ${providerLabel} 的 preset 不存在：${provider.preset || '<empty>'}`};
  }

  const listKind = MODEL_LIST_KIND_BY_AGENT_TYPE[preset.agentType];

  if (!listKind) {
    return {ok: false, reason: 'unsupported', error: `provider ${providerLabel} 不支持自动列出模型`};
  }

  if (providerRequiresApiKey(preset) && provider.apiKey.trim() === '') {
    return {ok: false, reason: 'invalid', error: `provider ${providerLabel} 缺少 API key`};
  }

  if (preset.baseURLMode === 'required' && !provider.baseURL) {
    return {ok: false, reason: 'invalid', error: `provider ${providerLabel} 缺少 Base URL`};
  }

  const headers = {
    ...(preset.headers || {}),
    ...(provider.headers || {}),
    // 列模型请求不属于任何会话；强制会话亲和 header 的网关用一次性 UUID 满足要求。
    ...(preset.sessionHeader ? {[preset.sessionHeader]: randomUUID()} : {})
  };

  return {
    apiKey: provider.apiKey || preset.defaultApiKey || '',
    baseURL: preset.baseURLMode === 'fixed' ? preset.baseURL : provider.baseURL,
    codexAuthFile: provider.codexAuthFile,
    ...(Object.keys(headers).length > 0 ? {headers} : {}),
    listKind
  };
}

/**
 * 基于 provider 草稿调用对应厂商 models API；只返回 UI 需要的模型 id。
 */
async function listProviderModels(provider: ConfigProviderDraft, dependencies: ProviderModelListDependencies = {}): Promise<CommandConfigListModelsResult> {
  const connection = resolveProviderConnection(provider);

  if ('ok' in connection) {
    return connection;
  }

  try {
    const models = await loadProviderModels(connection, dependencies);

    return {
      ok: true,
      models: models.slice(0, MODEL_LIST_LIMIT),
      ...(models.length > MODEL_LIST_LIMIT ? {truncated: true} : {})
    };
  } catch (error: unknown) {
    return {
      ok: false,
      reason: 'error',
      error: redactProviderModelListError(error, provider)
    };
  }
}

/**
 * 按 provider 协议选择厂商 models 接口，并把响应归一化为模型 id 列表。
 */
async function loadProviderModels(connection: ProviderConnection, dependencies: ProviderModelListDependencies): Promise<ConfigRemoteModel[]> {
  switch (connection.listKind) {
    case 'codex':
      return extractCodexModels(await listCodexModels(connection, dependencies.fetch || fetch, dependencies.resolveCodexOAuthCredential || resolveCodexOAuthCredential));
    case 'gemini':
      return extractGeminiModels(await listGeminiModels(connection, dependencies.fetch || fetch));
    case 'anthropic':
      return extractModels(await listAnthropicModels(connection, dependencies.AnthropicClient || Anthropic));
    case 'openai':
      return extractModels(await listOpenAiModels(connection, dependencies.OpenAIClient || OpenAI));
  }
}

async function listOpenAiModels(connection: ProviderConnection, OpenAIClient: new (options: ClientOptions) => unknown): Promise<unknown> {
  const client = new OpenAIClient({
    apiKey: connection.apiKey,
    baseURL: isOpencodeGoBaseUrl(connection.baseURL) ? `${OPENCODE_GO_CATALOG_BASE}/v1` : connection.baseURL,
    defaultHeaders: connection.headers,
    maxRetries: MODEL_LIST_MAX_RETRIES
  }) as OpenAiModelListClient;

  if (typeof client.models?.list !== 'function') {
    throw new Error('OpenAI client does not support models.list');
  }

  return client.models.list();
}

async function listAnthropicModels(connection: ProviderConnection, AnthropicClient: new (options: ClientOptions) => unknown): Promise<unknown> {
  const client = new AnthropicClient({
    apiKey: connection.apiKey,
    baseURL: isOpencodeGoBaseUrl(connection.baseURL) ? OPENCODE_GO_CATALOG_BASE : connection.baseURL,
    defaultHeaders: connection.headers,
    maxRetries: MODEL_LIST_MAX_RETRIES
  }) as AnthropicModelListClient;

  if (typeof client.models?.list !== 'function') {
    throw new Error('Anthropic client does not support models.list');
  }

  return client.models.list({limit: MODEL_LIST_LIMIT});
}

async function listCodexModels(connection: ProviderConnection, requestFetch: typeof fetch, credentialResolver: (config: CodexOAuthRuntimeConfig) => Promise<CodexOAuthCredential>): Promise<unknown> {
  const credential = await credentialResolver(connection.codexAuthFile ? {authFilePath: connection.codexAuthFile} : {});
  const response = await requestFetch(CODEX_OAUTH_MODELS_URL, {
    method: 'GET',
    headers: {
      ...(connection.headers || {}),
      Authorization: `Bearer ${credential.accessToken}`,
      ...(credential.accountId ? {'ChatGPT-Account-ID': credential.accountId} : {})
    }
  });
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${text}`);
  }

  return text ? JSON.parse(text) : {};
}

/**
 * 调用 Gemini models 目录：标准端点用 `x-goog-api-key` 鉴权，
 * OpenCode Go 网关（面向 @ai-sdk/google 设计）同样接受该 header。
 */
async function listGeminiModels(connection: ProviderConnection, requestFetch: typeof fetch): Promise<unknown> {
  const response = await requestFetch(resolveGeminiModelsUrl(connection.baseURL), {
    method: 'GET',
    headers: {
      ...(connection.headers || {}),
      ...(connection.apiKey ? {'x-goog-api-key': connection.apiKey} : {})
    }
  });
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${text}`);
  }

  return text ? JSON.parse(text) : {};
}

/** OpenCode Go 网关使用统一模型目录；其余 baseURL 走标准 `<baseURL>/models`。 */
function resolveGeminiModelsUrl(baseURL: string | undefined): string {
  if (isOpencodeGoBaseUrl(baseURL)) {
    return `${OPENCODE_GO_CATALOG_BASE}/v1/models`;
  }

  const base = (baseURL || GEMINI_DEFAULT_BASE_URL).replace(/\/+$/u, '');
  return base.endsWith('/models') ? base : `${base}/models`;
}

function extractModels(response: unknown): ConfigRemoteModel[] {
  const entries = Array.isArray(response)
    ? response
    : isRecord(response) && Array.isArray(response.data)
      ? response.data
      : [];
  const seen = new Set<string>();
  const models: ConfigRemoteModel[] = [];

  for (const entry of entries) {
    const id = readModelId(entry);

    if (!id || seen.has(id)) {
      continue;
    }

    seen.add(id);
    models.push({id});
  }

  return models;
}

/**
 * 归一化 Gemini 模型目录：标准端点返回 `{models:[{name, supportedGenerationMethods}]}`，
 * OpenCode Go 返回统一目录（`api['generate-content']` 表示支持 Gemini 生成）。
 * 模型名的 `models/` 前缀必须剥离，避免请求 URL 出现双层前缀。
 */
function extractGeminiModels(response: unknown): ConfigRemoteModel[] {
  const entries = isRecord(response) && Array.isArray(response.models)
    ? response.models
    : isRecord(response) && Array.isArray(response.data)
      ? response.data
      : Array.isArray(response)
        ? response
        : [];
  const seen = new Set<string>();
  const models: ConfigRemoteModel[] = [];

  for (const entry of entries) {
    if (!supportsGeminiGeneration(entry)) {
      continue;
    }

    const id = readGeminiModelId(entry);

    if (!id || seen.has(id)) {
      continue;
    }

    seen.add(id);
    models.push({id});
  }

  return models;
}

/** 目录未声明能力时保留模型；声明了则要求支持 Gemini 生成。 */
function supportsGeminiGeneration(entry: unknown): boolean {
  if (!isRecord(entry)) {
    return true;
  }

  if (Array.isArray(entry.supportedGenerationMethods)) {
    return entry.supportedGenerationMethods.includes('generateContent');
  }

  if (isRecord(entry.api)) {
    return Boolean(entry.api['generate-content']);
  }

  return true;
}

function readGeminiModelId(entry: unknown): string | undefined {
  if (typeof entry === 'string') {
    return stripGeminiModelPrefix(entry);
  }

  if (!isRecord(entry)) {
    return undefined;
  }

  const id = typeof entry.id === 'string'
    ? entry.id
    : typeof entry.name === 'string'
      ? entry.name
      : typeof entry.model === 'string'
        ? entry.model
        : undefined;

  return id === undefined ? undefined : stripGeminiModelPrefix(id);
}

function stripGeminiModelPrefix(id: string): string | undefined {
  return id.trim().replace(/^(?:models\/)+/u, '').trim() || undefined;
}

function readModelId(entry: unknown): string | undefined {
  if (typeof entry === 'string') {
    return entry.trim() || undefined;
  }

  if (!isRecord(entry)) {
    return undefined;
  }

  const id = typeof entry.id === 'string' ? entry.id : typeof entry.model === 'string' ? entry.model : undefined;
  return id?.trim() || undefined;
}

function extractCodexModels(response: unknown): ConfigRemoteModel[] {
  const entries = isRecord(response) && Array.isArray(response.models)
    ? response.models
    : isRecord(response) && Array.isArray(response.data)
      ? response.data
      : Array.isArray(response)
        ? response
        : [];
  const seen = new Set<string>();
  const models: ConfigRemoteModel[] = [];

  for (const entry of entries) {
    if (isRecord(entry) && typeof entry.visibility === 'string' && entry.visibility !== 'list') {
      continue;
    }

    const id = readCodexModelId(entry);

    if (!id || seen.has(id)) {
      continue;
    }

    seen.add(id);
    models.push({id});
  }

  return models;
}

function readCodexModelId(entry: unknown): string | undefined {
  if (typeof entry === 'string') {
    return entry.trim() || undefined;
  }

  if (!isRecord(entry)) {
    return undefined;
  }

  const id = typeof entry.slug === 'string'
    ? entry.slug
    : typeof entry.id === 'string'
      ? entry.id
      : typeof entry.model === 'string'
        ? entry.model
        : undefined;

  return id?.trim() || undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function redactProviderModelListError(error: unknown, provider: ConfigProviderDraft): string {
  const rawMessage = error instanceof Error ? error.message : String(error || '无法列出模型');
  let message = redactSensitiveText(rawMessage);
  const secrets = [provider.apiKey, ...Object.values(provider.headers || {})]
    .filter((value) => value.trim().length >= 4);

  for (const secret of secrets) {
    message = message.replace(new RegExp(escapeRegExp(secret), 'g'), '<redacted>');
  }

  return `无法列出模型：${message}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export {
  MODEL_LIST_KIND_BY_AGENT_TYPE,
  listProviderModels,
  resolveProviderConnection
};

export type {
  ProviderModelListDependencies,
  ProviderModelListKind
};
