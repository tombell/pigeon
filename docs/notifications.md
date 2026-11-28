# Notification channels

Pigeon delivers `down`, `fail`, `recovery`, and `test` alerts via **Cloudflare Email Sending** (zero external API keys) and **HTTP webhooks** (`generic`, `discord`, `slack`, `ntfy`), logging every attempt to the `notifications` table and deduplicating per-incident `down`/`recovery` alerts.

Email verification and dashboard setup are summarized in the [README](../README.md#alerts).

## Cloudflare Email Sending

Pigeon binds Cloudflare Email Sending natively through Alchemy (`Cloudflare.Email.SendEmail` / `Cloudflare.Email.Send`) — no Resend, Postmark, or SMTP credentials required. Cloudflare Email Sending is free on the **Workers Free** plan (as of 24 Nov 2026) for verified destination addresses.

- **Note:** Setting `PIGEON_ALERT_EMAIL` restricts the Worker's `send_email` binding to that single destination address; leave it unset at deploy time if you want to send to multiple verified destination addresses configured via `/api/channels`.
- During local `pnpm dev` (`alchemy dev`), outbound emails are simulated locally as `.eml` files under `.alchemy/local/email` without requiring any Cloudflare credentials or verified addresses.

## Default single-owner email fallback

Checks are subscribed to channels via `check_channels`. For zero-friction single-owner self-hosting, if a check has **no linked channels** in `check_channels` and `PIGEON_ALERT_EMAIL` is set, Pigeon automatically creates and uses a `Default Email` channel (`chn_default_email`) pointing to `PIGEON_ALERT_EMAIL`. You can inspect, update, or disable this channel at any time via `/api/channels`.

## Webhooks & presets

Create webhook channels via `POST /api/channels` (and verify delivery with `POST /api/channels/:id/test`). Treat webhook URLs and any custom `headers` as secrets — Pigeon never writes them to logs and redacts them from persisted delivery errors.

| Preset    | Example URL                                                                     | Notes                                                                                                                        |
| --------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `discord` | `https://discord.com/api/webhooks/<webhook_id>/<webhook_token>`                 | Sends color-coded embeds with check status, last ping, deadline, and link.                                                   |
| `slack`   | `https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX` | Sends Incoming Webhook attachments with status fields and check link.                                                        |
| `ntfy`    | `https://ntfy.sh/<your-private-topic>`                                          | Sends plain text with `Title`, `Priority`, `Tags`, and `Click` headers; add `Authorization` in `headers` for private topics. |
| `generic` | `https://hooks.example.com/pigeon`                                              | Sends `POST` with `Content-Type: application/json` using the payload below.                                                  |

### Generic JSON webhook payload

```json
{
  "service": "pigeon",
  "event": "down",
  "occurredAt": "2026-11-27T21:00:00.000Z",
  "message": "Check \"Nightly Backup\" missed its expected deadline and is now DOWN.",
  "check": {
    "id": "chk_01",
    "name": "Nightly Backup",
    "status": "down",
    "lastPingAt": "2026-11-26T21:00:00.000Z",
    "nextDeadlineAt": null,
    "url": "https://pigeon.example.com/checks/chk_01"
  },
  "incidentId": "inc_01",
  "exitCode": null,
  "pingSnippet": null
}
```
