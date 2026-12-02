import type { TargetedSubmitEvent } from "preact";
import type { Dispatch, StateUpdater } from "preact/hooks";

import { Button } from "#components/Button.tsx";
import { ErrorBanner } from "#components/ErrorBanner.tsx";
import { FIELD_INPUT_CLASS, FormField } from "#components/FormField.tsx";
import type { SegmentedOption } from "#components/SegmentedControl.tsx";
import { SegmentedControl } from "#components/SegmentedControl.tsx";
import type { ChannelFormState } from "#lib/channel-form.ts";
import { WEBHOOK_PRESET_LABELS } from "#lib/format.ts";
import type { WebhookPreset } from "#lib/schemas.ts";

const WEBHOOK_PRESETS: ReadonlyArray<WebhookPreset> = ["discord", "slack", "ntfy", "generic"];

const CHANNEL_TYPE_OPTIONS: ReadonlyArray<SegmentedOption<ChannelFormState["type"]>> = [
  { value: "email", label: "Email" },
  { value: "webhook", label: "Webhook" },
];

const GENERIC_WEBHOOK_EXAMPLE = JSON.stringify(
  {
    service: "pigeon",
    event: "down",
    occurredAt: "2026-12-01T03:15:00.000Z",
    message: 'Check "Nightly Postgres backup" missed its expected deadline and is now DOWN.',
    check: {
      id: "chk_01j9...",
      name: "Nightly Postgres backup",
      status: "down",
      lastPingAt: "2026-11-30T03:00:12.000Z",
      nextDeadlineAt: "2026-12-01T03:15:00.000Z",
      url: "https://pigeon.example.com/checks/chk_01j9...",
    },
    incidentId: "inc_01j9...",
    exitCode: null,
    pingSnippet: null,
  },
  null,
  2,
);

/** Create or edit a notification channel (email, or a webhook with optional headers). */
export function ChannelForm({
  form,
  setForm,
  error,
  saving,
  onSubmit,
  onClose,
  className = "rounded-md border border-board-edge bg-board-deep/40 p-5",
}: {
  readonly form: ChannelFormState;
  readonly setForm: Dispatch<StateUpdater<ChannelFormState>>;
  readonly error: string | null;
  readonly saving: boolean;
  readonly onSubmit: (event: TargetedSubmitEvent<HTMLFormElement>) => void;
  readonly onClose: () => void;
  /** Surface classes; defaults to an inset panel for use inline on the Channels page. */
  readonly className?: string;
}) {
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      aria-labelledby="channel-form-title"
      className={`space-y-5 ${className}`}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="channel-form-title" className="text-sm font-bold text-board-amber uppercase">
          {form.editingId ? "Edit channel" : "New notification channel"}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-board-dim uppercase transition hover:text-board-ink"
        >
          Close
        </button>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="grid gap-5 sm:grid-cols-2">
        <FormField label="Channel name" htmlFor="channel-name" required>
          <input
            id="channel-name"
            type="text"
            value={form.name}
            onInput={({ currentTarget: { value } }) =>
              setForm((prev) => ({ ...prev, name: value }))
            }
            placeholder={form.type === "email" ? "Ops email" : "Ops Discord #alerts"}
            className={FIELD_INPUT_CLASS}
          />
        </FormField>

        <FormField label="Channel type">
          <SegmentedControl
            options={CHANNEL_TYPE_OPTIONS}
            value={form.type}
            onChange={(type) => setForm((prev) => ({ ...prev, type }))}
          />
        </FormField>
      </div>

      {form.type === "email" ? (
        <FormField
          label="Destination email address"
          htmlFor="channel-email"
          required
          helpText={
            <>
              Must be a verified destination address in{" "}
              <a
                href="https://developers.cloudflare.com/email-service/get-started/route-emails/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-board-dim underline decoration-board-edge underline-offset-2 transition hover:text-board-amber hover:decoration-board-amber"
              >
                Cloudflare Email Routing
              </a>
              .
            </>
          }
        >
          <input
            id="channel-email"
            type="email"
            value={form.emailAddress}
            onInput={({ currentTarget: { value } }) =>
              setForm((prev) => ({ ...prev, emailAddress: value }))
            }
            placeholder="ops@example.com"
            className={FIELD_INPUT_CLASS}
          />
        </FormField>
      ) : (
        <div className="space-y-5">
          <FormField label="Webhook preset">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {WEBHOOK_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, preset }))}
                  className={`rounded-md border px-3.5 py-2 text-xs uppercase transition ${
                    form.preset === preset
                      ? "border-board-amber/50 bg-board-amber/10 text-board-amber"
                      : "border-board-edge bg-board text-board-ink hover:border-board-faint"
                  }`}
                >
                  {WEBHOOK_PRESET_LABELS[preset]}
                </button>
              ))}
            </div>
          </FormField>

          <FormField label="Webhook URL" htmlFor="channel-url" required>
            <input
              id="channel-url"
              type="url"
              value={form.webhookUrl}
              onInput={({ currentTarget: { value } }) =>
                setForm((prev) => ({ ...prev, webhookUrl: value }))
              }
              placeholder={
                form.preset === "discord"
                  ? "https://discord.com/api/webhooks/..."
                  : form.preset === "slack"
                    ? "https://hooks.slack.com/services/..."
                    : form.preset === "ntfy"
                      ? "https://ntfy.sh/my-pigeon-alerts"
                      : "https://example.com/webhooks/pigeon"
              }
              className={FIELD_INPUT_CLASS}
            />
          </FormField>

          {form.preset === "generic" && (
            <div className="rounded-md border border-board-edge bg-board p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-xs font-bold text-board-amber uppercase">
                  Example JSON payload
                </span>
                <span className="text-xs text-board-dim">
                  POST · application/json · event: down | fail | recovery | test
                </span>
              </div>
              <pre className="mt-2.5 overflow-x-auto rounded border border-board-edge bg-board-deep/60 p-3 font-mono text-xs leading-6 text-board-ink">
                {GENERIC_WEBHOOK_EXAMPLE}
              </pre>
            </div>
          )}

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-board-dim uppercase">
                Custom headers (optional)
              </span>
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    headers: [...prev.headers, { key: "", value: "" }],
                  }))
                }
                className="text-xs text-board-amber uppercase transition hover:text-board-ink"
              >
                + Add header
              </button>
            </div>

            {form.headers.map((row, index) => (
              <div key={index} className="flex gap-2.5">
                <input
                  type="text"
                  value={row.key}
                  onInput={({ currentTarget: { value } }) =>
                    setForm((prev) => ({
                      ...prev,
                      headers: prev.headers.map((item, idx) =>
                        idx === index ? { ...item, key: value } : item,
                      ),
                    }))
                  }
                  placeholder="Authorization"
                  aria-label="Header name"
                  className="w-1/3 rounded-md border border-board-edge bg-transparent px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
                />
                <input
                  type="text"
                  value={row.value}
                  onInput={({ currentTarget: { value } }) =>
                    setForm((prev) => ({
                      ...prev,
                      headers: prev.headers.map((item, idx) =>
                        idx === index ? { ...item, value } : item,
                      ),
                    }))
                  }
                  placeholder="Bearer ..."
                  aria-label="Header value"
                  className="flex-1 rounded-md border border-board-edge bg-transparent px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
                />
                <Button
                  variant="danger"
                  size="sm"
                  className="px-3"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      headers: prev.headers.filter((_, idx) => idx !== index),
                    }))
                  }
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm text-board-ink">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={({ currentTarget: { checked } }) =>
              setForm((prev) => ({ ...prev, enabled: checked }))
            }
            className="h-4 w-4 rounded border-board-faint bg-board accent-board-amber"
          />
          Channel enabled
        </label>

        <div className="flex items-center gap-3">
          <Button variant="secondary" size="md" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="md" disabled={saving}>
            {saving ? "Saving…" : form.editingId ? "Save changes" : "Create channel"}
          </Button>
        </div>
      </div>
    </form>
  );
}
