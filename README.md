# @sailfish/sandbox

Purpose-built proxy and cache for the Scratch API, used by [Sailfish Studio](https://github.com/Sailfish-Studio).
It only implements a few routes that the editor needs; it is not a general-purpose proxy. It uses very
heavy caching to reduce the amount of requests sent to the upstream Scratch API.

The app assumes it is behind a reverse proxy such as nginx.

## Requirements

- [Bun](https://bun.sh/) 1.4+

## Development

```bash
bun install
bun src/server.ts        # or: bun run start
bun run typecheck        # tsc --noEmit (strict)
bun run test             # vitest
```

Environment variables:

| Variable | Description |
| --- | --- |
| `PORT` | Port or unix socket path to listen on (default `8080`). |
| `CACHE_DIRECTORY` | Directory for the SQLite caches (default: repository root). |
| `LOGS_DIRECTORY` | Directory for the rotating log files (default `logs`). |
| `METRICS_PORT` | If set, expose Prometheus metrics on `127.0.0.1:<port>`. |
| `SAILFISH_API_ORIGIN`, `SAILFISH_UPLOADS_ORIGIN`, `SAILFISH_ASSETS_ORIGIN`, ... | Override upstream service origins. |

## Routes

- `/api/projects/:id`, `/api/users/:username`, `/api/studios/:id/projects` (also under `/proxy/...`)
- `/thumbnails/:id`, `/avatars/:id`, `/avatars/by-username/:username`
- `/translate/translate`, `/tts/synth`

## Tools

```bash
bun tools/takedowns.ts list
bun tools/token-health.ts path/to/trampoline-1.db
bun tools/token-prober.ts
```
