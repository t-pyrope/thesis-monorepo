# analysis-core

Private workspace imported by frontend/serverless, traditional and event-driven. There is one implementation of every PDF check and one set of AI prompts/model/parameters/output schema.

Use subpath imports to keep server-only PDF/OpenAI dependencies out of browser bundles:

```ts
import { analyzePdf } from "@academic-analyzer/analysis-core/pdf/analyzePdf";
import { createAnalyzeDocuments } from "@academic-analyzer/analysis-core/ai";
import type { CheckResult } from "@academic-analyzer/analysis-core/types";
import { MAX_ASSIGNMENT_LENGTH } from "@academic-analyzer/analysis-core/constants";
```

`createAnalyzeDocuments()` selects a server-side provider from environment variables. The optional getter still accepts an existing OpenAI client or an `AIProvider` for tests/custom integrations. PDF checks and local text extraction are under `src/pdf`; the shared prompt is in `src/ai.ts`; provider adapters, configuration and the validated output schema are in `src/ai`; profiles are in `src/docs`. Authentication, routes, Redis queues and object storage remain in each app.

Both providers receive only extracted text, document names, physical PDF page markers and the optional assignment. PDF bytes and images are never uploaded to the AI provider. Text and semantic `rules` are sent to AI. Parameterized `pdfRules` are executed locally by the shared PDF engine; `unsupportedRules` are disclosed as unverified. See [PDF rules](../../docs/pdf-rules.md) for scopes, engines, migration and limits. Visual properties must be reported as indeterminate when text is insufficient. Scanned PDFs without a text layer require OCR and are rejected before any model request; partially scanned pages are marked as having no extractable text. This extraction path handles PDF, not DOCX.

The whole extracted text is sent in one request without application-side truncation or chunking. For long theses, configure a model and context window large enough for the document, rules and answer. Ollama requests set `truncate=false` and `shift=false` (requires Ollama 0.40.4+): context overflow fails instead of silently dropping input or shifting context during generation. This was verified locally on 0.40.4 with a 40010-token request and `num_ctx=32768`. Older servers may ignore these fields; do not use them for whole-document comparisons. Ollama calls are limited to one in flight per Node.js process; use one local backend instance. JSON output is validated for both providers before being returned.

## AI configuration

Configure the app that actually runs analysis: frontend for `serverless`, traditional backend for `traditional`, or worker for `event-driven`. These are server-side variables, never `NEXT_PUBLIC_*`. Restart the process after changing them.

| Variable          | Meaning                                                                          |
| ----------------- | -------------------------------------------------------------------------------- |
| `AI_PROVIDER`     | `vercel` (default), `openai` or `ollama`                                                   |
| `AI_MODEL`        | Defaults to `openai/gpt-6-astra` for cloud providers; required installed model name for Ollama |
| `AI_TIMEOUT_MS`   | Request timeout, default `300000` ms                                             |
| `OPENAI_API_KEY`  | Required only for OpenAI                                                         |
| `OPENAI_BASE_URL` | OpenAI API base, default `https://api.openai.com/v1`                             |
| `OLLAMA_BASE_URL` | Ollama root URL, default `http://127.0.0.1:11434`; do not append `/api` or `/v1` |
| `OLLAMA_API_KEY`  | Optional bearer token for an authenticated reverse proxy                         |
| `OLLAMA_NUM_CTX`  | Optional context window size; match model capacity and server memory             |

The Ollama adapter uses native `POST /api/chat`, `stream: false` and the same JSON schema as OpenAI. It supports HTTP errors, connection failures, timeouts and incomplete outputs without falling back to another provider. The schema is described in the [Ollama chat API](https://docs.ollama.com/api/chat); OpenAI uses [Responses structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs).

## Ollama on another computer

On the computer running Ollama, install/pull the desired model, then expose the server on its LAN/VPN interface. For a manually started server:

```sh
OLLAMA_HOST=0.0.0.0:11434 ollama serve
```

If Ollama already runs as an application/service, set `OLLAMA_HOST` for that process and restart it instead of starting a second instance. On macOS with the Ollama app:

```sh
launchctl setenv OLLAMA_HOST "0.0.0.0:11434"
```

Restart the Ollama app afterwards. Platform-specific instructions: [Ollama server configuration](https://docs.ollama.com/faq#how-do-i-configure-ollama-server).

On the machine/container running the analysis backend, configure (replace the address and model):

```dotenv
AI_PROVIDER=ollama
AI_MODEL=your-installed-model
OLLAMA_BASE_URL=http://192.168.1.50:11434
AI_TIMEOUT_MS=300000
OLLAMA_NUM_CTX=32768
```

Check connectivity **from that backend machine**, not just from your browser:

```sh
curl --fail http://192.168.1.50:11434/api/tags
```

The Ollama computer must allow incoming TCP connections on port 11434 from the backend. `localhost` in a backend container refers to that container, not the Ollama computer. A deployed Render/Vercel backend cannot reach a home LAN address directly: connect it through a reachable VPN/private gateway or an authenticated HTTPS reverse proxy/tunnel, then set `OLLAMA_BASE_URL` accordingly. Restrict access to the backend via a firewall/VPN; native Ollama should not be exposed openly to the public internet. The browser communicates only with the existing application backend, so browser-to-Ollama CORS configuration is unnecessary.

For long local-model requests, align deployment/proxy timeouts with `AI_TIMEOUT_MS`; event-driven mode allows the worker to perform the request outside a browser HTTP request lifetime. Logs retain existing OpenAI measurement fields for compatibility and add `aiCallCount`, Ollama operation events and `backend_to_ollama` HTTP attempts. For Ollama, `openaiCallCount` remains zero.

Run `npm run build:core` from the monorepo root after edits. Use the core `dev` script to watch TypeScript changes; profile JSON changes require a full build to copy assets. No registry publishing or package version bump is needed for local workspaces.

Shared HTTP/CORS and IP rate limiting live in [backend-common](../backend-common/README.md).
