> Новый путь обработки документов и очистки Blob описан в [протоколе v2](../../docs/document-pipeline.md). Ниже также сохранено описание прежнего batch/multipart пути.

> This app is now an npm workspace. Install dependencies and run commands from the monorepo root; see [root README](../../README.md) for current build, run and deployment instructions. The details below describe the original app's behavior.

# Academic analyzer frontend

Run `npm ci` and `npm run dev`, then open http://localhost:3000.

## Backend selection

Set server-side variables in `.env` or the frontend hosting dashboard. Restart the
frontend after changing them. See `.env.example` for a template without secrets.

| BACKEND_MODE           | Backend                | Configuration                                                                                                        |
| ---------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `serverless` (default) | Local Next.js analysis | OPENAI_API_KEY, UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, APP_PASSWORD_HASH, SESSION_SECRET (32+ characters) |
| `traditional`          | External Koa backend   | TRADITIONAL_BACKEND_URL                                                                                              |
| `event-driven`         | Future backend         | EVENT_DRIVEN_BACKEND_URL                                                                                             |

```dotenv
BACKEND_MODE=traditional
TRADITIONAL_BACKEND_URL=https://thesis-be-traditional.onrender.com
```

URLs must be HTTP(S) origins without paths, credentials, queries or fragments.
Invalid modes and missing URLs fail explicitly. Traditional uses the public backend URL embedded at build time.
The local PDF/AI implementation is loaded only in serverless mode.

## External API contract

Traditional browser requests go directly to Render `/login`, `/analyze`, `/logout`
with `credentials: "include"`. Event-driven retains the Next.js API proxy. `POST /login` receives JSON
`{ "password": "..." }` and must return success with a `__Host-app-session` cookie
(traditional returns 204), or 401 for a wrong password. For traditional, Render sets the browser cookie on its own host. Event-driven FE
stores the token in its own Secure, HttpOnly cookie and forwards it to `POST /analyze`.

PDF uploads go directly to private Vercel Blob using `/documents/prepare`.
Analysis receives multipart `rules` (profile ID), `assignment` and a signed `ticket`,
without PDF bytes. Sessions last 30 days. Successful JSON is `{ "filename.pdf": { "pdf": {...}, "ai": {...} } }`.
Backend statuses/bodies are preserved; connection failures return 502. A 401 sends
the user to login; failed analyses are not saved as results.

The backend validates its own session signature. The external page guard checks
cookie presence only. Logout clears the FE cookie; traditional has no revocation
endpoint, so the issued token expires according to its backend lifetime.

Event-driven publishes Blob ticket jobs to BullMQ; the frontend polls their status
every two seconds and reads completed results from Blob. The old S3 upload path
is removed. See [the document protocol](../../docs/document-pipeline.md).

## Render and measurements

Use the actual Render service URL. Backend secrets stay on Render and do not
need to be copied to FE. Check `/health` without running paid analysis.
Server-to-server requests do not require browser CORS or third-party cookies.

The event-driven proxy adds a browser → FE → BE hop for analysis parameters
and polling; PDF bytes are uploaded directly to Blob. Backend rate limiting sees the FE outbound IP; browser IP headers
are not forwarded. Render cold starts can also delay requests.


### Event-driven analysis

Keep `BACKEND_MODE=event-driven` and `EVENT_DRIVEN_BACKEND_URL` set to the Koa API origin. Existing remote password login and mode-specific cookies are reused. A 202 upload response returns a job ID; the client polls the authenticated status proxy every two seconds and then fetches the original result. Queued/running states are shown in the form. Polling stops on completion, failure, HTTP/network error or unmount, skips ticks during in-flight requests and never cancels backend work. Serverless and traditional paths remain synchronous.

Run polling tests with `node --test tests/event-driven.test.cjs`. Backend storage, Redis and Render deployment instructions are in the event-driven backend README.


Traditional production: set FE `BACKEND_MODE=traditional` and
`TRADITIONAL_BACKEND_URL=https://thesis-be-traditional.onrender.com`
then rebuild/redeploy FE (public configuration is embedded at build time).
On Render set
`ALLOWED_ORIGINS=https://thesis-traditional.vercel.app`, `COOKIE_SAME_SITE=none`
and `TRUST_PROXY=true`. Login, session verification (GET /analyze), multipart
POST /analyze and POST /logout go directly to Render with credentials included.
Results are returned in the synchronous analysis response and displayed in the form.
Traditional Vercel /api routes return 410; serverless and event-driven keep their paths.
Mutations require a trusted Origin, including logout. The Render session cookie is
Secure, HttpOnly, host-only, Path=/, SameSite=None; logout expires the same cookie.
Browsers blocking third-party cookies need FE/BE on the same site or cookies enabled
for Render. Login verifies cookie acceptance before opening the analysis form.

Production browser smoke check: login; confirm Render Set-Cookie and subsequent
Cookie in DevTools; upload one small PDF; confirm POST goes to Render, returns
200 JSON and renders the result in the form; logout; confirm GET /analyze returns 401 afterward.
No traditional requests should go to Vercel /api. Check a foreign Origin and a
missing Origin are rejected for POST; exact FE preflight permits credentials.
