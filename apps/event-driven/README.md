# Academic analyzer: event-driven

Текущий протокол описан в [document-pipeline.md](../../docs/document-pipeline.md).
Установка и команды monorepo — в [корневом README](../../README.md).

## Обработка и хранение

Браузер загружает PDF напрямую в приватный Vercel Blob по ограниченной подписанной
PUT-ссылке. API проверяет ticket и публикует `AnalysisRequested` в BullMQ; worker
скачивает PDF из Blob, выполняет PDF/AI-анализ, сохраняет JSON в Blob и пытается
удалить исходный PDF. JSON имеет TTL один день. Резервная ежедневная очистка PDF
старше трёх часов настроена на frontend cron host; подробности в протоколе.

S3/R2 путь удалён из API и worker, AWS SDK не используется. Загрузка PDF через
прежний multipart-контракт без ticket возвращает 400 и не создаёт задачу.
Задачи прежнего формата не обрабатываются; документ нужно загрузить через текущий UI.
S3-переменные не нужны приложению; их существование в Render не означает использование.

6 декабря 2026 пользователь проверила прежнее Cloudflare R2 хранилище: данных нет,
очистка или миграция не требуется. Повторно проверять без новых оснований или запроса
пользователя не нужно. Содержимое Redis пока не проверено; статус доступа и границы
этой проверки записаны в [протоколе](../../docs/document-pipeline.md#проверенное-состояние-прежнего-хранилища--6-декабря-2026).

Redis хранит состояние, владельца и параметры задач с подписанным ticket, правилами
и заданием; PDF и JSON-результаты находятся в Blob. Завершённые и ошибочные задачи
сейчас сохраняются в Redis (`removeOnComplete: false`, `removeOnFail: false`).

## Авторизация

Вход по bcrypt-паролю выдаёт HMAC-подписанную cookie `__Host-app-session` на 30 дней.
`SESSION_SECRET` должен содержать минимум 32 символа. Задачи доступны только той
сессии, которая их создала; другая сессия получает 404. Повторный вход создаёт новую
сессию и не переносит доступ к прежним задачам. Настройки cookie и origin описаны
в `.env.example` и общем протоколе.

## Запуск

Из корня monorepo:

```sh
npm ci
npm run build:event-driven
npm run start:event-driven
# В отдельном процессе:
npm run start:worker
```

Для разработки: `npm run dev:event-driven` и `npm run dev:worker` из корня.
API и worker требуют TCP `REDIS_URL`, общий `SESSION_SECRET` и
`BLOB_READ_WRITE_TOKEN` одного приватного store в fra1. API требует Upstash REST
credentials для rate limit; worker — настройки AI provider. Полный список в
[.env.example](.env.example). Redis: `maxmemory-policy noeviction`.
Frontend: `BACKEND_MODE=event-driven`, `EVENT_DRIVEN_BACKEND_URL` указывает на API.
Секреты остаются на сервере. Для локальных Secure cookies нужен HTTPS frontend.

## API

- `GET /health` — состояние сервиса.
- `POST /login` — вход по паролю.
- `POST /documents/prepare` — подписанная ссылка загрузки и ticket.
- `POST /analyze` — multipart с `ticket`, `rules`, `assignment`, без PDF; ответ 202
  с `jobId` либо 200 с ранее сохранённым результатом.
- `GET /jobs/:jobId` — queued/running/completed/failed.
- `GET /jobs/:jobId/result` — результат из Blob после завершения.
- `POST /documents/result` — результат по ticket.
- `POST /documents/cleanup-run` — явная очистка PDF и JSON одного запуска владельца.

Frontend опрашивает состояние каждые две секунды, затем получает результат.
Закрытие страницы останавливает клиентские запросы, но не отменяет задачу worker.
При неизвестном исходе нет автоматического повтора анализа.

## Render и очередь

`render.yaml` описывает API, worker и Redis. API/worker используют одну environment
group с настройками из `.env.example`; каждому нужен доступ к общему Blob.
Worker concurrency и global queue concurrency — 1, attempts — 1,
`maxStalledCount=0`. Автоматического повтора inference нет. При shutdown worker ждёт
текущую задачу, но ограничение платформы может завершить процесс раньше.

## Проверки

```sh
npm run build:event-driven
npm test --workspace @academic-analyzer/event-driven
node --import tsx --test scripts/tests/stored-document.test.ts
# Только изолированный тестовый Redis:
TEST_REDIS_URL=redis://127.0.0.1:16379 npm test --workspace @academic-analyzer/event-driven
```

Тесты подменяют Blob и AI, проверяют ticket → очередь → worker → результат,
удаление PDF после сохранения JSON, авторизацию, отказ старому multipart-запросу,
ошибки обработки и публикации. Redis integration требует TEST_REDIS_URL и иначе
пропускается. Реальная production цепочка этими fixtures не проверяется.
