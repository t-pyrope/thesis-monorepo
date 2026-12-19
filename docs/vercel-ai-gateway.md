# AI analysis through Vercel AI Gateway

The shared analysis provider supports Vercel serverless, Render traditional backend,
and Render event-driven workers. Set these server-side environment variables:

```dotenv
AI_PROVIDER=vercel
AI_MODEL=openai/gpt-6-astra
AI_GATEWAY_API_KEY=<AI Gateway key from the Vercel team holding your credits>
```

Configure them on the Vercel frontend for serverless mode, on the traditional
Render service, and on the event-driven Render worker. `render.yaml` includes
these settings, with the key supplied manually as a secret. Existing deployed
services and local `.env` files must also be updated; editing the examples does
not change their environment.

Gateway mode fixes the Responses API URL to `https://eu.ai-gateway.vercel.sh/v1`
and sends `providerOptions.gateway.inferenceRegion` with scope `zone` and
geoRegion `eu` on every request. It also sends `store: false`. It does not fall
back to direct OpenAI or another region. The existing JSON schema is preserved.
An EU-unavailable model must fail rather than removing the regional restriction.

Regional hosting and inference do not guarantee that all Gateway records stay
in the EU: Vercel documents US storage for logs, usage and billing records.
See https://vercel.com/docs/ai-gateway/security-and-compliance/regional-hosting.

The gateway test uses an injected mock fetch: it validates URL, authentication,
model, JSON schema and EU pin without network requests or credit usage. It does
not verify account balance, model entitlement or successful live EU inference.
