import type { Channel, CreateChannelPayload, WebhookPreset } from "@pigeon/contract";
import {
  ChannelId,
  CreateChannelPayload as CreateChannelPayloadSchema,
  isValidHttpUrl,
} from "@pigeon/contract";
import * as Schema from "effect/Schema";
import type { FormEvent } from "react";
import { useEffect, useState } from "react";

import { ConfirmDialog, ErrorBanner } from "../components/ui.tsx";
import type { PigeonApiRunner } from "../lib/api.ts";
import { formatApiError } from "../lib/api.ts";
import { formatTimestamp, WEBHOOK_PRESET_LABELS } from "../lib/format.ts";

interface HeaderRow {
  readonly key: string;
  readonly value: string;
}

interface ChannelFormState {
  readonly editingId: string | null;
  readonly name: string;
  readonly type: "email" | "webhook";
  readonly emailAddress: string;
  readonly webhookUrl: string;
  readonly preset: WebhookPreset;
  readonly headers: ReadonlyArray<HeaderRow>;
  readonly enabled: boolean;
}

interface ChannelFormValidation {
  readonly payload: CreateChannelPayload | null;
  readonly error: string | null;
}

const makeEmptyForm = (): ChannelFormState => ({
  editingId: null,
  name: "",
  type: "webhook",
  emailAddress: "",
  webhookUrl: "",
  preset: "discord",
  headers: [],
  enabled: true,
});

const formFromChannel = (channel: Channel): ChannelFormState => {
  if (channel.config.type === "email") {
    return {
      editingId: channel.id,
      name: channel.name,
      type: "email",
      emailAddress: channel.config.address,
      webhookUrl: "",
      preset: "discord",
      headers: [],
      enabled: channel.enabled,
    };
  }
  const headerRows: Array<HeaderRow> = Object.entries(channel.config.headers ?? {}).map(
    ([key, value]) => ({ key, value }),
  );
  return {
    editingId: channel.id,
    name: channel.name,
    type: "webhook",
    emailAddress: "",
    webhookUrl: channel.config.url,
    preset: channel.config.preset,
    headers: headerRows,
    enabled: channel.enabled,
  };
};

const WEBHOOK_PRESETS: ReadonlyArray<WebhookPreset> = ["discord", "slack", "ntfy", "generic"];

type TestOutcome =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "success"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const validateChannelForm = (form: ChannelFormState): ChannelFormValidation => {
  const name = form.name.trim();
  if (name.length === 0) {
    return { payload: null, error: "Channel name is required." };
  }
  if (name.length > 120) {
    return { payload: null, error: "Channel name must be at most 120 characters." };
  }

  let candidate: CreateChannelPayload;
  if (form.type === "email") {
    const address = form.emailAddress.trim();
    if (!EMAIL_PATTERN.test(address)) {
      return { payload: null, error: "Enter a valid destination email address." };
    }
    candidate = {
      name,
      config: { type: "email", address },
      enabled: form.enabled,
    };
  } else {
    const url = form.webhookUrl.trim();
    if (!isValidHttpUrl(url)) {
      return { payload: null, error: "Enter a valid http:// or https:// webhook URL." };
    }
    const headers: Record<string, string> = {};
    for (const row of form.headers) {
      const k = row.key.trim();
      const v = row.value.trim();
      if (k.length > 0) {
        headers[k] = v;
      }
    }
    candidate =
      Object.keys(headers).length > 0
        ? {
            name,
            config: {
              type: "webhook",
              url,
              preset: form.preset,
              headers,
            },
            enabled: form.enabled,
          }
        : {
            name,
            config: {
              type: "webhook",
              url,
              preset: form.preset,
            },
            enabled: form.enabled,
          };
  }

  try {
    const decoded = Schema.decodeUnknownSync(CreateChannelPayloadSchema)(candidate);
    return { payload: decoded, error: null };
  } catch (error) {
    return {
      payload: null,
      error: error instanceof Error ? error.message : "Invalid channel configuration.",
    };
  }
};

export function ChannelsView({ api }: { readonly api: PigeonApiRunner }) {
  const [channels, setChannels] = useState<ReadonlyArray<Channel>>([]);
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ChannelFormState>(makeEmptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Channel | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [testState, setTestState] = useState<Record<string, TestOutcome>>({});

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const res = await api.run((client) => client.channels.list());
        if (!active) {
          return;
        }
        setChannels(res.channels);
        setError(null);
      } catch (error_) {
        if (active) {
          setError(formatApiError(error_));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [api, refreshTick]);

  const triggerRefresh = () => {
    setLoading(true);
    setRefreshTick((tick) => tick + 1);
  };

  const openCreateForm = () => {
    setForm(makeEmptyForm());
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (channel: Channel) => {
    setForm(formFromChannel(channel));
    setFormError(null);
    setFormOpen(true);
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);

    const validated = validateChannelForm(form);
    const payload = validated.payload;
    if (!payload) {
      setFormError(validated.error ?? "Invalid channel settings.");
      return;
    }

    setSaving(true);
    try {
      if (form.editingId) {
        const parsedId = Schema.decodeUnknownSync(ChannelId)(form.editingId);
        const updated = await api.run((client) =>
          client.channels.update({
            params: { id: parsedId },
            payload,
          }),
        );
        setChannels((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      } else {
        const created = await api.run((client) => client.channels.create({ payload }));
        setChannels((prev) => [...prev, created]);
      }
      setFormOpen(false);
      setForm(makeEmptyForm());
    } catch (error_) {
      setFormError(formatApiError(error_));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await api.run((client) => client.channels.delete({ params: { id: deleteTarget.id } }));
      setChannels((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (error_) {
      setError(formatApiError(error_));
    } finally {
      setDeleting(false);
    }
  };

  const handleTestChannel = async (channel: Channel) => {
    setTestState((prev) => ({ ...prev, [channel.id]: { kind: "sending" } }));
    try {
      const res = await api.run((client) =>
        client.channels.test({
          params: { id: channel.id },
          payload: {
            message: `Test alert from Pigeon dashboard for "${channel.name}".`,
          },
        }),
      );
      const deliveredAt = res.notification.deliveredAt ?? res.notification.attemptedAt;
      setTestState((prev) => ({
        ...prev,
        [channel.id]: {
          kind: "success",
          message: `Test notification sent (${formatTimestamp(deliveredAt)}).`,
        },
      }));
    } catch (error_) {
      setTestState((prev) => ({
        ...prev,
        [channel.id]: {
          kind: "error",
          message: formatApiError(error_),
        },
      }));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-[0.28em] text-board-amber uppercase">
            Notification channels
          </h1>
          <p className="mt-1 text-sm text-board-dim">
            Deliver down, fail, and recovery alerts via Cloudflare Email Sending or HTTP webhooks.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateForm}
          className="self-start rounded-lg bg-board-amber px-3.5 py-2 text-xs font-semibold text-board transition hover:brightness-110 sm:self-auto sm:text-sm"
        >
          + Add channel
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={triggerRefresh} />}

      {formOpen && (
        <form
          onSubmit={(event) => {
            void handleSave(event);
          }}
          noValidate
          className="space-y-4 rounded-2xl border border-board-edge bg-board p-5 sm:p-6"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-board-ink">
              {form.editingId ? "Edit channel" : "New notification channel"}
            </h2>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="text-xs font-medium text-board-dim hover:text-board-ink"
            >
              Close
            </button>
          </div>

          {formError && <ErrorBanner message={formError} />}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="channel-name" className="block text-sm font-medium text-board-ink">
                Channel name <span className="text-board-red">*</span>
              </label>
              <input
                id="channel-name"
                type="text"
                value={form.name}
                onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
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
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, emailAddress: event.target.value }))
                }
                placeholder="ops@example.com"
                className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
              />
              <p className="mt-1 text-xs text-board-faint">
                Must be a verified destination address in Cloudflare Email Routing (simulated
                locally during alchemy dev).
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
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, webhookUrl: event.target.value }))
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
                      onChange={(event) =>
                        setForm((prev) => ({
                          ...prev,
                          headers: prev.headers.map((item, idx) =>
                            idx === index ? { ...item, key: event.target.value } : item,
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
                      onChange={(event) =>
                        setForm((prev) => ({
                          ...prev,
                          headers: prev.headers.map((item, idx) =>
                            idx === index ? { ...item, value: event.target.value } : item,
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
              onChange={(event) => setForm((prev) => ({ ...prev, enabled: event.target.checked }))}
              className="h-4 w-4 rounded border-board-faint bg-board accent-board-amber"
            />
            Channel enabled
          </label>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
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
      )}

      {loading && channels.length === 0 ? (
        <div className="rounded-2xl border border-board-edge bg-board p-10 text-center text-sm text-board-dim">
          Loading channels...
        </div>
      ) : channels.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-board-edge bg-board p-10 text-center">
          <h2 className="text-lg font-semibold text-board-ink">No notification channels yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-board-dim">
            Add an email address or a Discord, Slack, ntfy, or custom JSON webhook to receive alerts
            when checks go down or recover.
          </p>
          <button
            type="button"
            onClick={openCreateForm}
            className="mt-5 rounded-lg bg-board-amber px-4 py-2 text-sm font-semibold text-board transition hover:brightness-110"
          >
            Add your first channel
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {channels.map((channel) => {
            const outcome = testState[channel.id] ?? { kind: "idle" };
            return (
              <article
                key={channel.id}
                className="rounded-2xl border border-board-edge bg-board p-4 sm:p-5"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-board-ink">{channel.name}</h3>
                      <span className="rounded-full border border-board-edge bg-board-selected px-2.5 py-0.5 text-xs font-medium text-board-ink">
                        {channel.config.type === "email"
                          ? "Email"
                          : WEBHOOK_PRESET_LABELS[channel.config.preset]}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-xs font-medium ${
                          channel.enabled
                            ? "border-board-green/30 bg-board-green/10 text-board-green"
                            : "border-board-edge bg-board text-board-dim"
                        }`}
                      >
                        {channel.enabled ? "Enabled" : "Disabled"}
                      </span>
                    </div>

                    <p className="mt-1.5 truncate font-mono text-xs text-board-dim">
                      {channel.config.type === "email"
                        ? channel.config.address
                        : channel.config.url}
                    </p>

                    {outcome.kind === "success" && (
                      <p className="mt-2.5 rounded-lg border border-board-green/30 bg-board-green/10 px-3 py-1.5 text-xs text-board-green">
                        {outcome.message}
                      </p>
                    )}
                    {outcome.kind === "error" && (
                      <p className="mt-2.5 rounded-lg border border-board-red/30 bg-board-red/10 px-3 py-1.5 text-xs text-board-red">
                        Test failed: {outcome.message}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                    <button
                      type="button"
                      disabled={outcome.kind === "sending"}
                      onClick={() => {
                        void handleTestChannel(channel);
                      }}
                      className="rounded-lg border border-board-amber/40 bg-board-amber/10 px-3 py-1.5 text-xs font-medium text-board-amber transition hover:bg-board-amber/20 disabled:opacity-50"
                    >
                      {outcome.kind === "sending" ? "Sending test..." : "Send test"}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditForm(channel)}
                      className="rounded-lg border border-board-edge px-3 py-1.5 text-xs font-medium text-board-ink transition hover:border-board-faint hover:bg-board-selected hover:text-board-ink"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(channel)}
                      className="rounded-lg border border-board-red/40 bg-board-red/10 px-3 py-1.5 text-xs font-medium text-board-red transition hover:bg-board-red/20"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete notification channel?"
        description={
          deleteTarget
            ? `Delete "${deleteTarget.name}"? Checks using this channel will no longer receive alerts through it.`
            : ""
        }
        confirmLabel="Delete channel"
        busy={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          void handleDelete();
        }}
      />
    </div>
  );
}
