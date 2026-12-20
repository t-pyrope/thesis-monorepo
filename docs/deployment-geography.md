# Deployment geography and data flows

Verified in Vercel, Render and Upstash dashboards on 2026-12-20. This is maintained deployment documentation, not an experiment measurement export. Dashboard settings can differ from deployment templates.

## Shared external-AI services

| Component | Service | Location | Purpose |
|---|---|---|---|
| PDF and JSON results | Private Vercel Blob, thesis-analysis-private-fra1 | Frankfurt, Germany (fra1) | Direct browser PDF upload; processing components download PDF and save JSON results |
| Rate limiting | Upstash Redis, my-database, advanced-bear-224578 | Frankfurt, Germany (AWS eu-central-1) | Request counters; distinct from the event-driven job queue |
| AI API access | Vercel AI Gateway, https://eu.ai-gateway.vercel.sh/v1 | EU | Shared provider sends inferenceRegion={scope: zone, geoRegion: eu} and store=false |
| Model inference | OpenAI through AI Gateway | Restricted to EU; city unspecified | Text analysis |

Frontend local configuration and Render event-driven environment group were matched to the Upstash endpoint above. Traditional production Upstash credentials were not independently compared during this check. Do not infer credential equality solely from architecture.

## 3.6.4.1 Tradiční backend

| Component | Deployment | Location | Purpose |
|---|---|---|---|
| Frontend server functions | Vercel thesis-traditional-fe | Frankfurt, Germany (fra1) | Web application server routes |
| Backend | Render thesis-be-traditional | Frankfurt, Germany | Synchronous PDF processing and AI calls |

Data flow: browser uploads PDF directly to Blob; browser sends analysis request directly to Render; backend downloads PDF, calls EU AI Gateway and stores results in Blob. Browser JavaScript runs on the user's device; static assets use Vercel CDN and do not have a single execution city.

## 3.6.4.2 Serverless

| Component | Deployment | Location | Purpose |
|---|---|---|---|
| Frontend and analysis functions | Vercel thesis-serverless | Frankfurt, Germany (fra1) | UI server routes and document analysis |

Data flow: browser uploads PDF directly to Blob; Next.js handler downloads PDF, processes it, calls EU AI Gateway and stores JSON in Blob.

## 3.6.4.3 Event-driven

| Component | Deployment | Location | Purpose |
|---|---|---|---|
| Frontend server functions and proxy | Vercel thesis-event-driven | Frankfurt, Germany (fra1) | UI routes, API proxy and polling |
| API | Render thesis-event-driven-api | Frankfurt, Germany | Validate requests and enqueue jobs |
| BullMQ queue | Render thesis-queue (Valkey 8, Redis-compatible) | Frankfurt, Germany | Job parameters and state |
| Worker | Render thesis-monorepo-bg-worker | Frankfurt, Germany | Download PDF, perform analysis, call EU AI Gateway and save JSON |

Data flow: browser uploads PDF directly to Blob; Vercel proxy forwards request to Render API; API enqueues BullMQ job; worker downloads PDF from Blob, calls EU AI Gateway and stores JSON in Blob; client polls status and fetches result. Worker was suspended at the dashboard check; verify operational status before experiments. Do not resume or change plans merely to inspect geography.

## Interpretation and maintenance

- Vercel function region is configured in project settings; Render locations were read from actual services.
- Traditional frontend production deployment completed successfully in fra1: dpl_7V4uUPcoUTSxWDNDehm4i3zWFqYL, status READY, production alias thesis-traditional.vercel.app. It redeploys source commit 63788455e973de310285e5da63179b2eb1445e43 with the Frankfurt project settings.
- The EU setting describes application compute/storage and requested inference location. It does not prove that CDN traffic, provider logs, usage or billing records remain exclusively in the EU. See docs/vercel-ai-gateway.md.
- Keep secrets out of documentation and Git. Local .env files are ignored.
- A push to main can trigger connected deployment integrations; a Vercel redeploy can apply project settings without a source change.
