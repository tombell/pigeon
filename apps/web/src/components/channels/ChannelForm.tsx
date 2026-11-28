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
      className="space-y-4 rounded-xl border border-board-edge bg-board p-4 shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] sm:p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xs font-bold tracking-[0.26em] text-board-amber uppercase">
          {form.editingId ? "Edit channel" : "New notification channel"}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="text-[10.5px] tracking-[0.16em] text-board-dim uppercase transition hover:text-board-ink"
        >
          Close
        </button>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="channel-name"
            className="block text-[10px] tracking-[0.2em] text-board-dim uppercase"
          >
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
            className="mt-1.5 w-full rounded-md border border-board-edge bg-transparent px-3 py-1.5 text-xs text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
          />
        </div>

        <div>
          <span className="block text-[10px] tracking-[0.2em] text-board-dim uppercase">
            Channel type
          </span>
          <div className="mt-1.5 inline-flex rounded-md border border-board-edge bg-board p-0.5">
            <button
              type="button"
              onClick={() => setForm((prev) => ({ ...prev, type: "webhook" }))}
              className={`rounded px-2.5 py-1 text-[10.5px] tracking-[0.16em] uppercase transition ${
                form.type === "webhook"
                  ? "bg-board-amber font-bold text-board"
                  : "text-board-dim hover:text-board-ink"
              }`}
            >
              Webhook
            </button>
            <button
              type="button"
              onClick={() => setForm((prev) => ({ ...prev, type: "email" }))}
              className={`rounded px-2.5 py-1 text-[10.5px] tracking-[0.16em] uppercase transition ${
                form.type === "email"
                  ? "bg-board-amber font-bold text-board"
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
          <label
            htmlFor="channel-email"
            className="block text-[10px] tracking-[0.2em] text-board-dim uppercase"
          >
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
            className="mt-1.5 w-full rounded-md border border-board-edge bg-transparent px-3 py-1.5 text-xs text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
          />
          <p className="mt-1.5 text-[11px] text-board-faint">
            Must be a verified destination address in Cloudflare Email Routing (simulated locally
            during alchemy dev).
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <span className="block text-[10px] tracking-[0.2em] text-board-dim uppercase">
              Webhook preset
            </span>
            <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {WEBHOOK_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, preset }))}
                  className={`rounded-md border px-3 py-1.5 text-[10.5px] tracking-[0.14em] uppercase transition ${
                    form.preset === preset
                      ? "border-board-amber/50 bg-board-amber/10 text-board-amber"
                      : "border-board-edge bg-board text-board-ink hover:border-board-faint"
                  }`}
                >
                  {WEBHOOK_PRESET_LABELS[preset]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="channel-url"
              className="block text-[10px] tracking-[0.2em] text-board-dim uppercase"
            >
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
              className="mt-1.5 w-full rounded-md border border-board-edge bg-transparent px-3 py-1.5 text-xs text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] tracking-[0.2em] text-board-dim uppercase">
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
                className="text-[10.5px] tracking-[0.16em] text-board-amber uppercase transition hover:text-board-ink"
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
                  className="w-1/3 rounded-md border border-board-edge bg-transparent px-3 py-1.5 text-xs text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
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
                  className="flex-1 rounded-md border border-board-edge bg-transparent px-3 py-1.5 text-xs text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
                />
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      headers: prev.headers.filter((_, idx) => idx !== index),
                    }))
                  }
                  className="rounded border border-board-edge px-2.5 py-1 text-[10.5px] tracking-[0.14em] text-board-dim uppercase transition hover:border-board-red/50 hover:text-board-red"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-board-ink">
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

      <div className="flex items-center justify-end gap-2.5 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded border border-board-edge px-3.5 py-1.5 text-[11px] tracking-[0.16em] text-board-ink uppercase transition hover:border-board-faint"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded bg-board-amber px-4 py-1.5 text-[11px] font-bold tracking-[0.16em] text-board uppercase transition hover:brightness-110 disabled:opacity-50"
        >
          {saving ? "Saving…" : form.editingId ? "Save changes" : "Create channel"}
        </button>
      </div>
    </form>
  );
}
