import type {ToolDefinition} from '../../types/tool';

export type GeminiFunctionDeclaration = {
  name: string; // provider-neutral 工具名，与本地 registry 完全一致。
  description: string; // 模型可见的工具说明。
  parametersJsonSchema: Record<string, unknown>; // 原样保留的完整 JSON Schema。
};

export type GeminiTool = {
  functionDeclarations: GeminiFunctionDeclaration[]; // 同一请求共享的一组工具声明。
};

/**
 * 把 provider-neutral 工具定义投影成 Gemini `tools.functionDeclarations`。
 * 使用 `parametersJsonSchema` 而不是 `parameters`，避免 OpenAPI subset 丢弃
 * `additionalProperties`、nullable 与嵌套 required 等字段。
 */
function convertToolDefinitionsToGeminiTools(definitions: ToolDefinition[]): GeminiTool[] {
  if (definitions.length === 0) {
    return [];
  }

  return [{
    functionDeclarations: definitions.map((definition) => ({
      name: definition.name,
      description: definition.description,
      parametersJsonSchema: definition.parameters
    }))
  }];
}

export {convertToolDefinitionsToGeminiTools};
