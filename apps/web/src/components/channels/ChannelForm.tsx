import type { TargetedSubmitEvent } from "preact";
import type { Dispatch, StateUpdater } from "preact/hooks";

import type { ChannelFormState } from "../../lib/channel-form.ts";
import { WEBHOOK_PRESET_LABELS } from "../../lib/format.ts";
import type { WebhookPreset } from "../../lib/schemas.ts";
import { ErrorBanner } from "../ErrorBanner.tsx";

const WEBHOOK_PRESETS: ReadonlyArray<WebhookPreset> = ["discord", "slack", "ntfy", "generic"];

/** Create or edit a notification channel (email, or a webhook with optional headers). */
export function ChannelForm({
  form,
  setForm,
  error,
  saving,
  onSubmit,
  onClose,
}: {
  readonly form: ChannelFormState;
  readonly setForm: Dispatch<StateUpdater<ChannelFormState>>;
  readonly error: string | null;
  readonly saving: boolean;
  readonly onSubmit: (event: TargetedSubmitEvent<HTMLFormElement>) => void;
  readonly onClose: () => void;
}) {
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="space-y-4 rounded-2xl border border-board-edge bg-board p-5 sm:p-6"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-board-ink">
          {form.editingId ? "Edit channel" : "New notification channel"}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="text-xs font-medium text-board-dim hover:text-board-ink"
        >
          Close
        </button>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="channel-name" className="block text-sm font-medium text-board-ink">
            Channel name <span className="text-board-red">*</span>
          </label>
          <input
            id="channel-name"
            type="text"
            value={form.name}
            onInput={({ currentTarget: { value } }) =>
              setForm((prev) => ({ ...prev, name: value }))
            }
            placeholder="Ops Discord #alerts"
            className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
          />
        </div>

        <div>
          <span className="block text-sm font-medium text-board-ink">Channel type</span>
          <div className="mt-1.5 inline-flex rounded-xl border border-board-edge bg-board p-1">
            <button
              type="button"
              onClick={() => setForm((prev) => ({ ...prev, type: "webhook" }))}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                form.type === "webhook"
                  ? "bg-board-amber text-board"
                  : "text-board-dim hover:text-board-ink"
              }`}
            >
              Webhook
            </button>
            <button
              type="button"
              onClick={() => setForm((prev) => ({ ...prev, type: "email" }))}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                form.type === "email"
                  ? "bg-board-amber text-board"
                  : "text-board-dim hover:text-board-ink"
              }`}
            >
              Email
            </button>
          </div>
        </div>
      </div>

      {form.type === "email" ? (
        <div>
          <label htmlFor="channel-email" className="block text-sm font-medium text-board-ink">
            Destination email address <span className="text-board-red">*</span>
          </label>
          <input
            id="channel-email"
            type="email"
            value={form.emailAddress}
            onInput={({ currentTarget: { value } }) =>
              setForm((prev) => ({ ...prev, emailAddress: value }))
            }
            placeholder="ops@example.com"
            className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
          />
          <p className="mt-1 text-xs text-board-faint">
            Must be a verified destination address in Cloudflare Email Routing (simulated locally
            during alchemy dev).
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <span className="block text-sm font-medium text-board-ink">Webhook preset</span>
            <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {WEBHOOK_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, preset }))}
                  className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                    form.preset === preset
                      ? "border-board-amber/50 bg-board-amber/10 text-board-amber"
                      : "border-board-edge bg-board text-board-ink hover:border-board-edge"
                  }`}
                >
                  {WEBHOOK_PRESET_LABELS[preset]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="channel-url" className="block text-sm font-medium text-board-ink">
              Webhook URL <span className="text-board-red">*</span>
            </label>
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
              className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 font-mono text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-wider text-board-dim">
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
                className="text-xs font-medium text-board-amber hover:text-board-amber"
              >
                + Add header
              </button>
            </div>

            {form.headers.map((row, index) => (
              <div key={index} className="flex gap-2">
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
                  className="w-1/3 rounded-lg border border-board-edge bg-board px-3 py-1.5 font-mono text-xs text-board-ink outline-none focus:border-board-amber"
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
                  className="flex-1 rounded-lg border border-board-edge bg-board px-3 py-1.5 font-mono text-xs text-board-ink outline-none focus:border-board-amber"
                />
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      headers: prev.headers.filter((_, idx) => idx !== index),
                    }))
                  }
                  className="rounded-lg border border-board-edge px-2.5 py-1.5 text-xs text-board-dim hover:border-board-faint hover:text-board-red"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-board-ink">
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

      <div className="flex items-center justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border border-board-edge px-4 py-2 text-sm font-medium text-board-ink transition hover:border-board-faint hover:text-board-ink"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-xl bg-board-amber px-5 py-2 text-sm font-semibold text-board transition hover:brightness-110 disabled:opacity-50"
        >
          {saving ? "Saving..." : form.editingId ? "Save changes" : "Create channel"}
        </button>
      </div>
    </form>
  );
}
