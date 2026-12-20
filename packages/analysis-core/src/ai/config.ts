export interface AIConfig {
  provider: "openai" | "ollama" | "vercel";
  model: string;
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
  numCtx?: number;
  // Optional per-experiment override; omitted preserves the model default.
  think?: boolean;
}

const positiveInteger = (value: string, name: string): number => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0)
    throw new Error(`${name} must be a positive integer`);
  return number;
};

export const readAIConfig = (
  env: NodeJS.ProcessEnv = process.env,
): AIConfig => {
  const provider = env.AI_PROVIDER?.trim() || "vercel";

  if (provider !== "openai" && provider !== "ollama" && provider !== "vercel")
    throw new Error("AI_PROVIDER must be openai, ollama or vercel");

  const model =
    env.AI_MODEL?.trim() ||
    (provider === "vercel"
      ? "openai/gpt-6-astra"
      : provider === "openai"
        ? "openai/gpt-6-astra"
        : "");

  if (!model)
    throw new Error(
      "AI_MODEL is required for Ollama (use an installed model name)",
    );

  const baseUrl =
    (provider === "ollama"
      ? env.OLLAMA_BASE_URL
      : provider === "vercel"
        ? "https://eu.ai-gateway.vercel.sh/v1"
        : env.OPENAI_BASE_URL
    )?.trim() ||
    (provider === "ollama"
      ? "http://127.0.0.1:11434"
      : "https://api.openai.com/v1");

  const url = new URL(baseUrl);

  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "AI base URL must be an HTTP(S) URL without credentials, query or fragment",
    );
  }

  const apiKey = (
    provider === "ollama"
      ? env.OLLAMA_API_KEY
      : provider === "vercel"
        ? env.AI_GATEWAY_API_KEY
        : env.OPENAI_API_KEY
  )?.trim();

  if (provider === "openai" && !apiKey)
    throw new Error("Missing environment variables: OPENAI_API_KEY");

  if (provider === "vercel" && !apiKey)
    throw new Error("Missing environment variables: AI_GATEWAY_API_KEY");

  return {
    provider,
    model,
    baseUrl: url.href.replace(/\/$/, ""),
    apiKey,
    timeoutMs:
      provider !== "ollama"
        ? positiveInteger(env.AI_TIMEOUT_MS ?? "300000", "AI_TIMEOUT_MS")
        : undefined,
    numCtx:
      provider === "ollama" && env.OLLAMA_NUM_CTX?.trim()
        ? positiveInteger(env.OLLAMA_NUM_CTX, "OLLAMA_NUM_CTX")
        : undefined,
  };
};
