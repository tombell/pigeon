# Pigeon documentation

User-facing setup, pings, auth, and alerts: [README](../README.md).

Implementation and operations detail:

| Doc                                      | Topics                                                      |
| ---------------------------------------- | ----------------------------------------------------------- |
| [architecture.md](./architecture.md)     | Monorepo layout, local dev stack, lint/format/test commands |
| [ping-ingestion.md](./ping-ingestion.md) | Ping state machine, D1 write path, Workers CPU budget       |
| [authentication.md](./authentication.md) | JWT verification, route matrix, security headers            |
| [database.md](./database.md)             | Migrations, schema conventions, indexes, retention          |
| [notifications.md](./notifications.md)   | Email binding, webhooks, presets, generic JSON payload      |
