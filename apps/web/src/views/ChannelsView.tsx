import type { Channel, CreateChannelPayload, WebhookPreset } from "@pigeon/contract";
import {
  ChannelId,
  CreateChannelPayload as CreateChannelPayloadSchema,
  isValidHttpUrl,
} from "@pigeon/contract";
import * as Schema from "effect/Schema";
import type { TargetedSubmitEvent } from "preact";
import { useEffect, useState } from "preact/hooks";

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

  const handleSave = async (event: TargetedSubmitEvent<HTMLFormElement>) => {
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
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Notification channels
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Deliver down, fail, and recovery alerts via Cloudflare Email Sending or HTTP webhooks.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateForm}
          className="self-start rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 sm:self-auto sm:text-sm"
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
          className="space-y-4 rounded-2xl border border-slate-700 bg-slate-900/80 p-5 sm:p-6"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-white">
              {form.editingId ? "Edit channel" : "New notification channel"}
            </h2>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="text-xs font-medium text-slate-400 hover:text-white"
            >
              Close
            </button>
          </div>

          {formError && <ErrorBanner message={formError} />}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="channel-name" className="block text-sm font-medium text-slate-200">
                Channel name <span className="text-rose-400">*</span>
              </label>
              <input
                id="channel-name"
                type="text"
                value={form.name}
                onInput={({ currentTarget: { value } }) =>
                  setForm((prev) => ({ ...prev, name: value }))
                }
                placeholder="Ops Discord #alerts"
                className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <span className="block text-sm font-medium text-slate-200">Channel type</span>
              <div className="mt-1.5 inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, type: "webhook" }))}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    form.type === "webhook"
                      ? "bg-emerald-500 text-slate-950"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Webhook
                </button>
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, type: "email" }))}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    form.type === "email"
                      ? "bg-emerald-500 text-slate-950"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Email
                </button>
              </div>
            </div>
          </div>

          {form.type === "email" ? (
            <div>
              <label htmlFor="channel-email" className="block text-sm font-medium text-slate-200">
                Destination email address <span className="text-rose-400">*</span>
              </label>
              <input
                id="channel-email"
                type="email"
                value={form.emailAddress}
                onInput={({ currentTarget: { value } }) =>
                  setForm((prev) => ({ ...prev, emailAddress: value }))
                }
                placeholder="ops@example.com"
                className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500"
              />
              <p className="mt-1 text-xs text-slate-500">
                Must be a verified destination address in Cloudflare Email Routing (simulated
                locally during alchemy dev).
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <span className="block text-sm font-medium text-slate-200">Webhook preset</span>
                <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {WEBHOOK_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, preset }))}
                      className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                        form.preset === preset
                          ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300"
                          : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      {WEBHOOK_PRESET_LABELS[preset]}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="channel-url" className="block text-sm font-medium text-slate-200">
                  Webhook URL <span className="text-rose-400">*</span>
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
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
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
                    className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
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
                      className="w-1/3 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white outline-none focus:border-emerald-500"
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
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white outline-none focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          headers: prev.headers.filter((_, idx) => idx !== index),
                        }))
                      }
                      className="rounded-lg border border-slate-800 px-2.5 py-1.5 text-xs text-slate-400 hover:border-slate-600 hover:text-rose-300"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-200">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={({ currentTarget: { checked } }) =>
                setForm((prev) => ({ ...prev, enabled: checked }))
              }
              className="h-4 w-4 rounded border-slate-600 bg-slate-900 accent-emerald-500"
            />
            Channel enabled
          </label>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="rounded-xl border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {saving ? "Saving..." : form.editingId ? "Save changes" : "Create channel"}
            </button>
          </div>
        </form>
      )}

      {loading && channels.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
          Loading channels...
        </div>
      ) : channels.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
          <h2 className="text-lg font-semibold text-white">No notification channels yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">
            Add an email address or a Discord, Slack, ntfy, or custom JSON webhook to receive alerts
            when checks go down or recover.
          </p>
          <button
            type="button"
            onClick={openCreateForm}
            className="mt-5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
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
                className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-white">{channel.name}</h3>
                      <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-xs font-medium text-slate-200">
                        {channel.config.type === "email"
                          ? "Email"
                          : WEBHOOK_PRESET_LABELS[channel.config.preset]}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-xs font-medium ${
                          channel.enabled
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            : "border-slate-700 bg-slate-900 text-slate-400"
                        }`}
                      >
                        {channel.enabled ? "Enabled" : "Disabled"}
                      </span>
                    </div>

                    <p className="mt-1.5 truncate font-mono text-xs text-slate-400">
                      {channel.config.type === "email"
                        ? channel.config.address
                        : channel.config.url}
                    </p>

                    {outcome.kind === "success" && (
                      <p className="mt-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200">
                        {outcome.message}
                      </p>
                    )}
                    {outcome.kind === "error" && (
                      <p className="mt-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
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
                      className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                    >
                      {outcome.kind === "sending" ? "Sending test..." : "Send test"}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditForm(channel)}
                      className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 hover:text-white"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(channel)}
                      className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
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
