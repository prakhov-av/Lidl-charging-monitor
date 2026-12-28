# Lidl Charging Monitor

A lightweight, event-driven Telegram bot that monitors the availability of two EV charging connectors at one Lidl charging station in Chemnitz, Germany.

The monitor runs on **Cloudflare Workers** and checks the public station status published by **LadeStatistik**. Monitoring is started on demand from Telegram and stops automatically as soon as a connector becomes available.

> **Scope:** this project monitors one configured station only. It is not a station discovery service or a general charging-network aggregator.

## Features

- On-demand monitoring through Telegram (`Старт` / `/start` and `Стоп` / `/stop`).
- Immediate status check when monitoring is started.
- If a connector is already available, the bot notifies the user and does not start monitoring.
- If both connectors are occupied, monitoring starts and checks once per minute.
- A notification is sent when a connector changes from `OCCUPIED` to `AVAILABLE`.
- Monitoring stops automatically after the availability notification.
- Manual stop is supported at any time.
- `OFFLINE` or unknown connector states are handled conservatively to avoid false availability notifications.
- Monitoring sessions are limited to the day on which they were started.
- All time-window calculations use the `Europe/Berlin` time zone.

## Monitored station

**Lidl — Limbacher Straße 31, Chemnitz, Germany**

| Connector ID | EVSE ID |
|---|---|
| `4590` | `DE*LDL*E00004590` |
| `6871` | `DE*LDL*E00006871` |

Status source: [LadeStatistik — Lidl Limbacher Straße 31](https://ladestatistik.de/chemnitz/lidl-limbacher-strasse-31/)

The connector identifiers and source URL are configured in `src/config/constants.js`.

## How it works

### Starting a search

When the user sends `Старт` or `/start`, the Telegram webhook handler:

1. Validates the Telegram webhook secret and the configured chat ID.
2. Checks whether the current time is within the monitoring schedule.
3. Fetches the current connector statuses from LadeStatistik.
4. Applies one of the following outcomes:

| Initial status | Bot response | Monitoring state |
|---|---|---|
| At least one connector is `AVAILABLE` | `Обнаружен свободный разъём!` | Not started |
| Both connectors are `OCCUPIED` | `Все разъёмы заняты. Монитор запущен.` | Started |
| A connector is `OFFLINE`, unknown, or the source cannot be checked | `Не удалось проверить разъёмы.` | Not started |

If a monitoring session is already active for the current day, another start command does not create a duplicate session.

### Scheduled monitoring

Cloudflare Cron Triggers invoke the Worker every minute. The scheduled handler checks the monitoring flag before requesting station data. When monitoring is disabled, it exits without polling LadeStatistik.

While a session is active:

1. The Worker retrieves the current status of both connectors.
2. If either connector is `OFFLINE`, processing is paused and an `offline` baseline is recorded.
3. When both connectors are available for normal status processing again, the Worker performs a quiet baseline synchronization. This prevents notifications for changes that may have happened while a connector was offline.
4. During normal monitoring, only the transition `OCCUPIED` → `AVAILABLE` triggers a notification.
5. After sending the notification, the Worker disables monitoring and clears the session state.

### Stopping and schedule

- `Стоп` or `/stop` disables monitoring and clears its pending baseline and session date.
- Monitoring can be started Monday through Saturday, from **07:00 to 19:59**, Berlin local time.
- Sunday is treated as a non-working day.
- A session is valid only on its start date. A new day requires a new start command.
- The Cron trigger may still execute outside the allowed window, but the scheduled handler exits before accessing KV or the station source.

## Architecture

```text
Telegram user
     │
     │ Старт / Стоп
     ▼
Telegram Bot API
     │ webhook
     ▼
Cloudflare Worker (src/index.js)
     │
     ├── Telegram handler
     │     ├── validates webhook secret and chat ID
     │     ├── checks schedule
     │     └── performs the initial status check
     │
     ├── LadeStatistik service
     │     └── fetches and parses connector status HTML
     │
     ├── Monitor service
     │     └── detects OCCUPIED → AVAILABLE transitions
     │
     ├── Telegram service
     │     └── sends concise notifications
     │
     └── Cloudflare Workers KV
           ├── monitoring enabled flag
           ├── pending baseline mode
           ├── session date
           └── last known connector statuses
```

### Technology stack

- **JavaScript (ES modules)** — application code.
- **Cloudflare Workers** — serverless runtime and HTTP webhook endpoint.
- **Cloudflare Cron Triggers** — one-minute scheduled invocation.
- **Cloudflare Workers KV** — monitoring state and last known connector statuses.
- **Telegram Bot API** — user commands and notifications.
- **LadeStatistik** — public source of connector availability data.
- **Wrangler 4** — local development and deployment tooling.

## Project structure

```text
.
├── src/
│   ├── config/
│   │   └── constants.js
│   ├── handlers/
│   │   └── telegram.handler.js
│   ├── services/
│   │   ├── kv-state-store.js
│   │   ├── ladestatistik.service.js
│   │   ├── monitor.service.js
│   │   └── telegram.service.js
│   └── index.js
├── package.json
└── wrangler.jsonc
```

## Configuration

### Cloudflare resources

The Worker is configured in `wrangler.jsonc`:

- Worker name: `lidl-charging-monitor`
- Entry point: `src/index.js`
- KV binding: `CONNECTOR_STATES`
- Cron expression: `* * * * *` (once per minute)

Create a KV namespace and bind it as `CONNECTOR_STATES` if deploying a separate instance. The namespace ID in `wrangler.jsonc` belongs to the existing deployment and should not be reused for another account.

### Secrets

Set the following values as Cloudflare Worker secrets. Do not commit them to the repository.

| Secret | Purpose |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Telegram bot authentication token |
| `TELEGRAM_CHAT_ID` | Chat allowed to control the monitor and receive notifications |
| `TELEGRAM_WEBHOOK_SECRET` | Secret used to validate incoming Telegram webhook requests |

Example commands:

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_CHAT_ID
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
```

Configure the Telegram bot webhook to point to:

```text
https://<your-worker-domain>/telegram/webhook
```

The webhook must be registered with the same secret value stored as `TELEGRAM_WEBHOOK_SECRET` (Telegram sends it in the `X-Telegram-Bot-Api-Secret-Token` header).

## Local development

Requirements:

- Node.js
- npm
- A Cloudflare account for deployment
- A Telegram bot for end-to-end testing

Install dependencies:

```bash
npm install
```

Start the local Worker:

```bash
npm run dev
```

Check JavaScript syntax:

```bash
node --check src/index.js
node --check src/handlers/telegram.handler.js
node --check src/services/telegram.service.js
node --check src/services/ladestatistik.service.js
node --check src/services/monitor.service.js
```

Validate the deployment bundle without publishing it:

```bash
npx wrangler deploy --dry-run
```

Deploy:

```bash
npm run deploy
```

## HTTP endpoint

The Worker exposes a simple status endpoint:

```text
GET /api/status
```

It returns the latest parsed connector statuses from LadeStatistik. The endpoint is intended for basic diagnostics; it does not start or stop monitoring.

## Reliability and safety considerations

- The source request has a 15-second timeout.
- Responses are checked for HTTP success, HTML content type, and expected connector cards/status elements.
- Unsupported or missing status values result in an error rather than being interpreted as availability.
- Telegram updates are accepted only when the webhook secret and chat ID match the configured values.
- No bot token, chat ID, or webhook secret should be stored in source control.
- The monitor intentionally favors avoiding false notifications over continuing when connector status data is incomplete.

## Limitations

- The implementation depends on the current HTML structure and CSS classes used by LadeStatistik. Changes to that page may require updates to the parser.
- Status checks depend on the availability and freshness of the external data source.
- The application monitors only the two configured connectors at the specified Lidl location.
- It is a personal monitoring tool, not an official Lidl, LadeStatistik, or charging-network product.

## License

No license has been specified yet. If you intend to accept external contributions or allow reuse, add an explicit license file and update this section.
