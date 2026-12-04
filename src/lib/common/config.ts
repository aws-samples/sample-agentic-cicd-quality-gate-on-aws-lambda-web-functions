import { StageError } from "./errors";

export interface Config {
  modelId: string;
  knowledgeBaseId: string;
  maxInfoFindings: number;
  maxPatchBytes: number;
  maxResults: number;
  maxOutputTokens: number;
}


function intFromEnv(env: NodeJS.ProcessEnv, name: string, def: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (!raw || !/^\d+$/.test(raw)) return def;
  const n = Number(raw);
  return n >= min && n <= max ? n : def;
}

export function loadConfig(): Config {
  const env = process.env;
  return {
    modelId: env.MODEL_ID?.trim() ?? "",
    knowledgeBaseId: env.KNOWLEDGE_BASE_ID?.trim() ?? "",
    maxInfoFindings: intFromEnv(env, "MAX_INFO_FINDINGS", 10, 0, 1000),
    maxPatchBytes: intFromEnv(env, "MAX_PATCH_BYTES", 512 * 1024, 1, 4 * 1024 * 1024),
    maxResults: intFromEnv(env, "MAX_RESULTS", 100, 1, 100),
    maxOutputTokens: intFromEnv(env, "MAX_OUTPUT_TOKENS", 4096, 256, 65536),
  };
}

export function requireConfig(config: Config): void {
  if (!config.modelId || !config.knowledgeBaseId) {
    throw new StageError("internal", "required configuration is missing");
  }
}
