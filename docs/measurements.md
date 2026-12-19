> Новый путь обработки документов и очистки Blob описан в [протоколе v2](document-pipeline.md). Ниже также сохранено описание прежнего batch/multipart пути.

# Сопоставимые измерения traditional и serverless

Маршруты остаются прежними: traditional browser → Render → OpenAI/Upstash;
serverless browser → Vercel handler → OpenAI/Upstash. Модель, prompts, retries,
rate-limit, caching, последовательность документов и параллельность внутри
приложения не изменены. JSON сериализуется один раз; нет response.clone(),
повторного чтения тела, packet capture, TLS/wire bytes или DNS/TCP/TLS timings.

## Контракт времени

| Поле                         | Единица | Начало → конец                                                               | Ограничение                                                                                                   |
| ---------------------------- | ------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| backendProcessingMs          | ms      | Вход в измеряемый обработчик до auth → результат готов, перед JSON.stringify | Внутреннее время BE, вся batch; не чистая inference                                                           |
| backendResponsePreparationMs | ms      | Тот же старт → JSON.stringify завершён                                       | Не включает доставку браузеру; не включает конструирование NextResponse/установку ctx.body после сериализации |
| clientResponseMs             | ms      | Перед настоящим browser fetch → полностью прочитан поток тела                | До JSON.parse, localStorage и отображения; null при неполном чтении/сетевой ошибке                            |
| elapsedUntilFailureMs        | ms      | До fetch → ошибка fetch/чтения                                               | Только неуспешное наблюдение; не полный response time                                                         |
| cpuUserUs / cpuSystemUs      | µs      | process.cpuUsage() delta за окно измеряемого обработчика                     | CPU всего процесса, включая параллельную работу/GC/threads; не CPU одного документа                           |
| memoryStart / memoryEnd      | bytes   | process.memoryUsage() на границах                                            | rss, heapTotal, heapUsed, external, arrayBuffers всего процесса                                               |
| sampledPeakRss               | bytes   | Максимум RSS на границах и каждые 50 ms                                      | Нижняя оценка пика; таймер задерживается при занятом event loop                                               |

Новое событие `analysis.backend` записывается **один раз на requestId**. Старое
`requestDurationMs` оставлено для совместимости: это более широкое окно обёртки,
повторяемое в `analysis.request.end` для каждого начатого документа. Для нового
сравнения используйте новые поля, а не старый таймер. Для textual 401 traditional
граница preparation означает подготовку строки без JSON; этот ответ не изменён.

Ресурсные записи имеют `processId`, `runtimeInstanceId`,
`resourceScope=process_during_request_window`, `concurrentAtStart` и
`maxActiveRequests`. Последний учитывает пересечение измеряемых окон без зависимости
от частоты RAM sampler. Другую работу того же процесса этот счётчик не обнаруживает.
Нельзя суммировать CPU overlapping окон или трактовать RSS/delta RSS как память
документа. Это не GPU/provider CPU, контейнерные cgroup-метрики или machine-wide RAM.
Сэмплирование и logging имеют собственную небольшую стоимость в обоих вариантах.

Cold start до обработчика, инициализация модулей до входа, пробуждение Render и platform queues
не измерены серверными таймерами. Старт serverless фиксируется в route POST до
динамического импорта analysis handler; этот импорт внутри handler входит в
таймеры и CPU delta. Инициализация до route POST не входит. Браузерный таймер их задержки включает, но не
выделяет. Прогрев не гарантирует прогрев всех инстансов. Уже существующий proxy
serverless может отвергнуть сессию до handler: inbound/client есть, backend timers
для такого отказа отсутствуют. Traditional CORS/origin-отказы также до handler.

## Байты HTTP-тел

| Поле/наблюдение                              | Метод                                                                             | Точность и доступность                                                                                                                           |
| -------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| browserRequestBodyBytes                      | Сумма Uint8Array/Buffer chunks в существующем multipart read/parser path          | Точные **прочитанные** байты тела, включая fields, filenames, boundaries, CRLF; полный размер только при browserRequestBodyComplete=true         |
| http.inbound requestBodyBytes (traditional)  | Наблюдение естественного req.read(), без запуска чтения                           | Точные прочитанные байты; null, если тело не читалось; requestBodyComplete отдельно                                                              |
| backendResponseBodyBytes                     | Buffer.byteLength уже сериализованной строки UTF-8                                | Точный размер подготовленного логического тела до возможной компрессии hosting                                                                   |
| http.inbound responseBodyBytes (traditional) | Байты естественных res.write()/res.end()                                          | Точные байты, переданные Node response; finish не доказывает доставку клиенту; close может означать частичную запись                             |
| analysis.client responseBodyBytes            | Сумма chunks browser Response.body при обычном чтении text                        | Точное число **декодированных Fetch** bytes; при HTTP compression не размер сжатого encoded HTTP-тела                                            |
| encodedResponseBodyBytes                     | ResourceTiming.encodedBodySize, entry сопоставляется по requestId в Server-Timing | Точные encoded HTTP-body bytes по наблюдению браузера, включая compression; null, если entry/TAO недоступны; transport headers/framing исключены |
| responseContentLengthBytes                   | Заголовок Content-Length, если доступен                                           | Заявленное значение, не независимо проверенный byte counter; null при отсутствии                                                                 |
| requestBodyBytes в браузере                  | Не измеряется до отправки FormData                                                | null; объединяется с BE по requestId; размер файлов не подставляется                                                                             |

Не смешивайте prepared/decoded body bytes со сжатым encoded HTTP-телом и полным
трафиком. Encoded body bytes при hosting compression доступны через Resource Timing только
при наличии entry с совпавшим ID; недоступное значение остаётся null;
TLS, headers и chunked-transfer overhead исключены. Content-Encoding экспортируется,
если доступен. Для отклонённых/прерванных запросов тело может быть не прочитано целиком:
null или partial + complete=false, без фиктивного нуля/размера файлов. Serverless
counter использует потоковый TransformStream перед **тем же** formData parser;
traditional использует его существующий цикл чтения. Дополнительного полного
буфера для измерений нет. Browser text-read заменяет существующий response.json()
read, JSON.parse выполняется после фиксации таймера.

Прежние approximateBytesSent/Received относятся только к оценке payload объектов
OpenAI. Они остаются отдельными approximateOpenaiPayload* в агрегации и не заменяют
HTTP-body counters. Повторные retry payload в этих старых оценках не суммируются.

## HTTP-попытки и корреляция

- OpenAI/Upstash: `undici:request:create` → `http.attempt.start`, уникальный attemptId.
  `undici:request:headers/error` → end со статусом или transportError. Retry/redirect
  создаёт новую transport attempt; `files.create`/`responses.create` остаются отдельными
  логическими SDK-операциями. End boundary — headers или transport error, а не body
  delivery. Ошибка потока после headers записывается как body_error с тем же attemptId.
- Observer устанавливается один раз на процесс; ALS contexts разделяются между
  копиями модулей Next. Local data: SDK probe не является HTTP и не считается.
  Наблюдаются native Node/Undici fetch к OpenAI host (или OPENAI_BASE_URL) и host
  UPSTASH_REDIS_REST_URL. Другой transport не покрыт; production coverage надо подтвердить.
- Upstash auto-pipelining сохранён. При нескольких одновременно активных rate-limit
  окнах HTTP attempt может быть общей. Тогда requestId отсутствует,
  candidateRequestIds перечислены, correlation=ambiguous_concurrent_upstash.
  Это кандидаты, а не доказательство вклада каждого запроса. Попытка считается один
  раз на уровне процесса/run; per-request upstashHttpAttempts=null при неоднозначности.
- Traditional `http.inbound` наблюдает Node receipt/response для всех запросов, включая
  OPTIONS, 401, 403. В serverless proxy наблюдает `/api/analyze` до auth; handler
  дополняет `http.inbound.end`. OPTIONS response совпадает с прежним автоматическим
  Next response: 204, Allow="OPTIONS, POST". Proxy и handler не считаются двумя попытками.
- Браузерный CLI runner наблюдает Chromium CDP Network.requestWillBeSent/
  responseReceived/loadingFinished/loadingFailed: ошибки до BE и preflight OPTIONS
  также остаются в экспорте. Считаются наблюдаемые Chromium HTTP transactions,
  не TCP retransmissions; скрытые внутренние браузерные переотправки не гарантированно
  раскрываются CDP. Service worker/cache flags экспортируются при наличии.
- Серверный receipt и браузерное наблюдение не складываются. CDP — источник browser
  attempts, если экспорт предоставлен, иначе server receipt — fallback. OPTIONS
  имеет свой requestId и не приписывается POST. Preflight cache может исключить OPTIONS.
  UI не добавляет custom request headers и тем самым не создаёт лишний preflight.
- X-Analysis-Request-Id возвращается в response; traditional CORS exposes его.
  Server-Timing содержит только ID для точного сопоставления Resource Timing entry,
  traditional Timing-Allow-Origin разрешает существующий доверенный origin.
  Serverless forwarding header устанавливается внутри proxy и перезаписывает
  клиентское значение. Никаких client-supplied IDs для корреляции не требуется.

## Runner и воспроизводимость

1. Войдите обычным UI на нужном frontend origin. Откройте `/measurements/runner.html`
   на **этом же origin**. Для serverless endpoint `/api/analyze`, для traditional
   задайте Render origin — запрос идёт непосредственно туда.
2. Выберите фиксированные PDF в неизменном порядке, profile ID (`czu.pef.bakalarka`),
   assignment. Нажмите Save manifest. В manifest фиксируются имена, размеры и SHA-256
   файлов, profile ID и SHA-256 assignment. Загрузите этот manifest для обоих вариантов.
   Любое отличие документов, порядка, profile или assignment блокирует запуск.
3. Задайте concurrency, repeats (число batch requests), warmup. Warmup выполняется
   до измеряемого окна и исключается из throughput. Никаких автоматических retries
   runner, изменения caching, provider settings или rate-limit нет. Учитывайте
   существующие 10 requests/60 s: 429 сохраняется как неуспех.
4. Export JSONL/CSV содержит config, client observations, validation results, summary.
   `throughputDocumentsPerSecond = successfulDocuments / (windowMs / 1000)`.
   Окно: до первого measured dispatch → после последней проверки полученного результата;
   не сумма request durations. Успех документа: batch HTTP 200, полный JSON прочитан
   и разобран, ключ имени документа содержит ожидаемые pdf/ai. Warmup и неуспехи
   сохраняются отдельными записями. Файлы хешируются вне измеряемого окна.
5. Для **полного browser HTTP-attempt observation**, включая ошибки до BE/OPTIONS,
   используйте CLI ниже. Самостоятельная страница не видит transport-layer preflight;
   эти попытки тогда видны только на BE, если дошли до него.

CLI требует установленный Playwright и настоящий Chromium/Chrome. Он не делает
HTTP-запросы вместо браузера. Login/session выполняйте через обычный UI и сохраните
Playwright storageState в отдельном файле вне git. Он содержит cookies и не является
результатом эксперимента. Для headless Chrome можно задать channel="chrome"; браузерные
cookie/CORS ограничения сохраняются.

Пример config (пути к документам/manifest/state относительно config):

```json
{
  "mode": "traditional",
  "frontendOrigin": "https://your-traditional-frontend.example",
  "backendOrigin": "https://your-backend.onrender.com",
  "storageState": "session.storage-state.json",
  "manifest": "documents-manifest.json",
  "documents": ["fixed-one.pdf", "fixed-two.pdf"],
  "assignment": "",
  "concurrency": 1,
  "repeats": 3,
  "warmup": 1,
  "headless": false,
  "channel": "chrome",
  "timeoutMs": 3600000
}
```

Для serverless: mode="serverless", соответствующий frontendOrigin; backendOrigin
не нужен. Установленный Playwright импортируется обычным способом либо через
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs.

```sh
node scripts/save-browser-session.mjs https://your-frontend.example /tmp/session.storage-state.json chrome
node scripts/run-browser-experiment.mjs /absolute/path/config.json /tmp/traditional-browser
node scripts/aggregate-measurements.mjs /tmp/traditional-results /tmp/traditional-browser.jsonl /tmp/render-events.jsonl
```

Экспортируйте JSON-события BE отдельно из Render/Vercel logs без log-prefixes,
объедините с browser JSONL. Aggregator выдаёт `.jsonl` и `.csv` (одна строка на
requestId), `.runs.jsonl` (throughput/HTTP counts), `.transport.jsonl` (unique outgoing
attempts всего экспорта, включая shared/uncorrelated). Он дедуплицирует analysisId и
attemptId, **не суммирует повторяющуюся duration batch**, CPU и RAM. Для общих
Upstash попыток per-request значение остаётся null. При наличии всех candidate IDs
одного run shared attempt учитывается на run-level один раз. При fetch failure без server ID браузер сохраняет локальный clientRequestId;
агрегатор сохраняет отдельную client-only строку с requestId=null. Это не ID BE.
Непривязанные transport попытки
остаются в raw JSONL/transport summary. Browser run counts разделены на весь запуск
с warmup и measured window; для непривязанных OPTIONS/error transactions используется
время CDP start относительно окна на той же машине. Это не синхронизация часов BE.

Перед сравнениями зафиксируйте commit, регионы frontend/BE/OpenAI/Upstash, тип и размер
инстанса, runtime/пакеты, браузер, размеры batches, условия cold/warm и ограничения
cookie/rate-limit. Не сравнивайте только успешные логи, скрывая неуспехи.

## Проверка

Локально проверены build/typecheck traditional/shared/frontend, workspace tests,
full multipart counters, одноразовая сериализация, разные timing boundaries,
real Node HTTP retries OpenAI (503→200) и Upstash (socket failure→retry), общий
Upstash auto-pipeline двух запросов, Koa bytes/OPTIONS, aggregation duplicate handling.
Настоящий Chrome fixture проверяет delayed chunked JSON read, preflight OPTIONS,
decoded и gzip encoded body bytes, fixed manifest, concurrency=2, repeats=3, warmup=1, throughput и JSONL/CSV CLI exports.
Fixture services не делают платной inference; их времена не являются benchmark.

После деплоя нужны реальные browser cookie/CORS и PDF/OpenAI/Upstash smoke runs,
проверка Undici diagnostics на текущем hosting runtime, response IDs, отсутствия
лишнего proxy/preflight, JSONL export completeness, hosting compression и долгих
request timeouts. Build/local fixtures не подтверждают production наблюдаемость.
CPU/RAM измерены только внутри process windows. Encoded body bytes ограничены
доступностью Resource Timing/TAO; body bytes не являются полным трафиком.
Cold-start decomposition и provider inference resources отсутствуют.
