# Локальная проверка Ollama на этом Mac

Актуальная инструкция для qwen3:14b и проверки полноты контекста: [CONTEXT_CHECK.md](CONTEXT_CHECK.md).
Ниже сохранены сведения о первоначальном запуске qwen3:8b; текущее состояние смотрите в env-файлах.

FE и backend работают в одном Next.js процессе: существующий `BACKEND_MODE=serverless`.
Адрес: https://localhost:3000 (авторизация перенаправляет на /login).
Отдельные traditional API, event-driven API и worker запускать не нужно.

Состояние на 16 октября: локальный запуск переключён на OpenAI (`AI_PROVIDER=openai`,
`AI_MODEL=gpt-5.6-terra`, `AI_TIMEOUT_MS=300000`). Ключ берётся из существующего `.env`.
Для сравнения отправьте тот же PDF, профиль и assignment. Автоматических платных вызовов
при переключении не выполнялось.

Ниже сохранена инструкция для возврата к Ollama. Для неё запишите в игнорируемый Git
файл `apps/frontend/.env.local`:

```dotenv
BACKEND_MODE=serverless
AI_PROVIDER=ollama
AI_MODEL=qwen3:8b
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_NUM_CTX=32768
OPENAI_API_KEY=
```

Next.js загружает `.env.local` перед `.env`; пароль, SESSION_SECRET и Upstash берутся
из существующего `apps/frontend/.env`. Пустой OpenAI key в локальном override исключает
случайный оплачиваемый запуск при переключении провайдера. Переменные shell имеют
приоритет над env-файлами: перед запуском уберите старые exports, как в команде ниже.
Production-файлы, `.env`, `.env.example` и OpenAI-параметры не изменялись.

Из корня репозитория (Node >=22.14, зависимости уже установлены):

```sh
cd /Users/begaiym/WebstormProjects/thesis-monorepo
curl -sS http://localhost:11434/api/version
curl -sS http://localhost:11434/api/tags
# Если сервис не запущен: ollama serve (в другом терминале).
# Создать временный сертификат для существующих Secure / __Host- cookies:
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout /tmp/thesis-localhost-key.pem -out /tmp/thesis-localhost.pem \
  -days 30 -subj /CN=localhost -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1'
env -u BACKEND_MODE -u AI_PROVIDER -u AI_MODEL -u AI_TIMEOUT_MS \
  -u OLLAMA_BASE_URL -u OLLAMA_NUM_CTX -u OPENAI_API_KEY \
  npm run dev --workspace @academic-analyzer/frontend -- \
  --hostname localhost --port 3000 --experimental-https \
  --experimental-https-key /tmp/thesis-localhost-key.pem \
  --experimental-https-cert /tmp/thesis-localhost.pem \
  2>&1 | tee /tmp/thesis-ollama-dev.log
```

Команда `dev` сама пересобирает shared packages. Откройте https://localhost:3000,
примите локальный самоподписанный сертификат и войдите с существующим паролем приложения.
Один полный PDF, один профиль и одно задание; дождитесь окончания перед следующим запуском.
Не используйте measurement runner с concurrency >1. Адаптер отклоняет второй одновременный
Ollama-вызов в том же Node.js процессе; запускайте один backend. Ограничение времени анализа Ollama в приложении отключено.

Весь извлечённый текст всех физических страниц передаётся одним запросом; нет chunking,
обрезания или OCR. Изображения не передаются. Скан без текста отклоняется.
32 768 — общий контекст, включая шаблон модели, инструкции, документ, thinking и ответ,
а не лимит только текста PDF. Если документ не помещается, тест должен завершиться ошибкой.
Не сокращайте текст для получения формально успешного результата.

В Ollama отправляются `truncate:false` и `shift:false`; требуется Ollama 0.40.4+.
На установленной 0.40.4 проверен реальный отказ для 40 010 входных токенов при 32 768.
`done_reason:length`, пустой/незавершённый ответ и несоответствие JSON-схеме отклоняются.
В UI ошибки анализа сейчас обобщены как Internal Error; точную причину смотрите в backend-логе.
На старых версиях Ollama поля могут игнорироваться: такую версию не используйте для сравнения.

Проверка логов после одного анализа:

```sh
rg 'analysis\.ollama\.(config|start|end)|backend_to_ollama|analysis.request.end' /tmp/thesis-ollama-dev.log
rg 'analysis\.openai\.|backend_to_openai' /tmp/thesis-ollama-dev.log
```

Первая команда должна показать `model:qwen3:8b`, `numCtx:32768`, `truncate:false`,
`shift:false`, `operation:ollama.chat`, транспорт `backend_to_ollama`; успешный summary
`analysis.request.end` должен содержать `aiCallCount:1`, `openaiCallCount:0`, `success:true`.
Вторая команда не должна найти строк (exit code 1 нормален). Сопоставляйте requestId / analysisId.
Эти логи подтверждают трафик приложения, а не всех других процессов Mac.
`analysis.ollama.end success:true` означает успешный HTTP-ответ; окончательную валидность
смотрите по `analysis.request.end`. Сам текст документа и секреты не логируются.
Дополнительно `ollama ps` во время анализа показывает загруженную модель и CONTEXT 32768.
Лог сервера Ollama на Mac: `~/.ollama/logs/server.log`.

Общие данные OpenAI/Ollama проверены тестом: побайтово одинаковые извлечённый текст,
JSON input (включая assignment), инструкции с правилами профиля и JSON-схема результата;
общая Zod-валидация ответа. OpenAI в тестах полностью подменён, платных запросов нет.

Различия провайдеров:

| Параметр           | OpenAI (без изменений)                      | Локальная Ollama                                               |
| ------------------ | ------------------------------------------- | -------------------------------------------------------------- |
| Модель             | openai/gpt-6-astra через EU Gateway по умолчанию                  | qwen3:8b, Q4_K_M                                               |
| API                | /v1/responses, SDK                          | /api/chat, fetch                                               |
| Инструкции / input | instructions / input_text                   | system / user messages                                         |
| JSON               | text.format, strict:true, academic_analysis | format: та же схема, без OpenAI strict wrapper                 |
| Reasoning          | effort:medium                               | think не задан, default модели (не эквивалент medium)          |
| Temperature        | не задана                                   | 0                                                              |
| Контекст           | num_ctx не передаётся                       | options.num_ctx:32768                                          |
| Переполнение       | проверяется incomplete                      | truncate:false, shift:false; length/неполный ответ отклоняется |
| Повторы            | стандартные retries SDK                     | автоматических повторов нет                                    |
| Timeout            | AI_TIMEOUT_MS, default 300000               | без таймаута анализа                                           |
| Auth               | OPENAI_API_KEY                              | OLLAMA_API_KEY необязателен, локально не используется          |

Одинаковый payload не означает одинаковую токенизацию, chat template, reasoning или качество.
Для сравнения используйте один и тот же PDF, профиль и assignment. Реальный пользовательский
PDF не был предоставлен; smoke-тест использует полный одностраничный PDF fixture.
Реальный вызов адаптера на qwen3:8b завершился за 81.8 с: HTTP 200, JSON прошёл
общую Zod-валидацию (`local.smoke.success`). `/api/ps` подтвердил `context_length:32768`.
Лог этой проверки: `/tmp/thesis-ollama-smoke.log`; OpenAI-событий в нём нет.
Локальная страница /login проверена: HTTP 200. Все 19 тестов analysis-core прошли.

Проверки:

```sh
npm run build:shared
npm run test --workspace @academic-analyzer/analysis-core
```

Для возврата прежнего локального режима удалите/переименуйте `apps/frontend/.env.local`
и перезапустите Next.js. Production это не затрагивает.
