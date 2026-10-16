import OpenAI from "openai";
import {
  approximateJsonBytes,
  measureAICall,
} from "../instrumentation/analysis.js";
import { analysisJsonSchema } from "./result.js";
import { readAIConfig, type AIConfig } from "./config.js";

export interface AIRequest {
  instructions: string;
  input: string;
}

export interface AIProvider {
  generate(request: AIRequest): Promise<string>;
}

export const createOpenAIProvider = (
  client: OpenAI,
  model = "gpt-5.6-terra",
): AIProvider => ({
  async generate({ instructions, input }) {
    const body: OpenAI.Responses.ResponseCreateParamsNonStreaming = {
      model,
      reasoning: { effort: "medium" },
      instructions,
      input: [{ role: "user", content: [{ type: "input_text", text: input }] }],
      text: {
        format: {
          type: "json_schema",
          name: "academic_analysis",
          strict: true,
          schema: analysisJsonSchema,
        },
      },
    };

    const response = await measureAICall(
      "responses.create",
      approximateJsonBytes(body),
      () => client.responses.create(body),
    );

    if (response.status === "incomplete" || !response.output_text)
      throw new Error("OpenAI returned an incomplete or empty analysis");

    return response.output_text;
  },
});

// Shared across provider instances and Next.js bundles in this process.
const ollamaRuntime = globalThis as typeof globalThis & {
  __academicOllamaBusy?: boolean;
};

export const createOllamaProvider = (
  config: AIConfig,
  fetcher: typeof fetch = fetch,
): AIProvider => ({
  async generate({ instructions, input }) {
    if (ollamaRuntime.__academicOllamaBusy)
      throw new Error(
        "Ollama analysis already in progress; run one analysis at a time",
      );
    ollamaRuntime.__academicOllamaBusy = true;
    try {
      const body = {
        model: config.model,
        stream: false,
        // Fail on context overflow instead of dropping document text or shifting it
        // out of the context during generation (Ollama 0.40.4+).
        truncate: false,
        shift: false,
        format: analysisJsonSchema,
        messages: [
          { role: "system", content: instructions },
          { role: "user", content: input },
        ],
        options: {
          temperature: 0,
          ...(config.numCtx ? { num_ctx: config.numCtx } : {}),
        },
      };

      console.log(
        JSON.stringify({
          event: "analysis.ollama.config",
          model: config.model,
          numCtx: config.numCtx ?? null,
          truncate: body.truncate,
          shift: body.shift,
          inputBytes: Buffer.byteLength(input, "utf8"),
          instructionsBytes: Buffer.byteLength(instructions, "utf8"),
        }),
      );

      const data = await measureAICall(
        "ollama.chat",
        approximateJsonBytes(body),
        () => ({
          async withResponse() {
            let response: Response;
            try {
              response = await fetcher(`${config.baseUrl}/api/chat`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  ...(config.apiKey
                    ? { Authorization: `Bearer ${config.apiKey}` }
                    : {}),
                },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(config.timeoutMs),
              });
            } catch (error) {
              throw new Error(
                "Ollama request failed; check server reachability and AI_TIMEOUT_MS",
                { cause: error },
              );
            }
            if (!response.ok) {
              // Do not include arbitrary server bodies, which may echo document text.
              throw Object.assign(
                new Error(`Ollama returned HTTP ${response.status}`),
                { status: response.status },
              );
            }
            return {
              data: (await response.json()) as {
                message?: { content?: string };
                done?: boolean;
                done_reason?: string;
                error?: string;
              },
              response,
            };
          },
        }),
        "ollama",
      );

      if (
        data.error ||
        data.done !== true ||
        data.done_reason === "length" ||
        !data.message?.content
      ) {
        throw new Error("Ollama returned an incomplete or empty analysis");
      }

      return data.message.content;
    } finally {
      ollamaRuntime.__academicOllamaBusy = false;
    }
  },
});

export const createAIProviderFromEnv = (): AIProvider => {
  const config = readAIConfig();

  return config.provider === "ollama"
    ? createOllamaProvider(config)
    : createOpenAIProvider(
        new OpenAI({
          apiKey: config.apiKey,
          baseURL: config.baseUrl,
          timeout: config.timeoutMs,
        }),
        config.model,
      );
};
