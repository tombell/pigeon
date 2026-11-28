import { useStore } from "@nanostores/preact";
import type { TargetedSubmitEvent } from "preact";
import { useState } from "preact/hooks";

import type { TestOutcome } from "../components/channels/ChannelCard.tsx";
import { ChannelCard } from "../components/channels/ChannelCard.tsx";
import { ChannelForm } from "../components/channels/ChannelForm.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { ErrorBanner } from "../components/ErrorBanner.tsx";
import { formatApiError } from "../lib/api.ts";
import type { ChannelFormState } from "../lib/channel-form.ts";
import { formFromChannel, makeEmptyForm, validateChannelForm } from "../lib/channel-form.ts";
import { formatTimestamp } from "../lib/format.ts";
import type { Channel } from "../lib/schemas.ts";
import { $channels, $deleteChannel, api, keyPrefixes, revalidateKeys } from "../lib/stores.ts";

const triggerRefresh = () => revalidateKeys(keyPrefixes.channels);

export function ChannelsView() {
  const channelsResult = useStore($channels);
  const deleteChannel = useStore($deleteChannel);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ChannelFormState>(makeEmptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Channel | null>(null);
  const [testState, setTestState] = useState<Record<string, TestOutcome>>({});

  const channels = channelsResult.data?.channels ?? [];
  const loading = !channelsResult.data && channelsResult.loading;
  const deleting = deleteChannel.loading === true;
  const loadError = channelsResult.error ?? deleteChannel.error;
  const error = loadError ? formatApiError(loadError) : null;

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
      await (form.editingId
        ? api.channels.update(form.editingId, payload)
        : api.channels.create(payload));
      revalidateKeys(keyPrefixes.channels);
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
    await deleteChannel.mutate(deleteTarget.id);
    setDeleteTarget(null);
  };

  const handleTestChannel = async (channel: Channel) => {
    setTestState((prev) => ({ ...prev, [channel.id]: { kind: "sending" } }));
    try {
      const res = await api.channels.test(channel.id, {
        message: `Test alert from Pigeon dashboard for "${channel.name}".`,
      });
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
        <ChannelForm
          form={form}
          setForm={setForm}
          error={formError}
          saving={saving}
          onSubmit={(event) => {
            void handleSave(event);
          }}
          onClose={() => setFormOpen(false)}
        />
      )}

      {loading ? (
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
          {channels.map((channel) => (
            <ChannelCard
              key={channel.id}
              channel={channel}
              testOutcome={testState[channel.id] ?? { kind: "idle" }}
              onTest={() => {
                void handleTestChannel(channel);
              }}
              onEdit={() => openEditForm(channel)}
              onDelete={() => setDeleteTarget(channel)}
            />
          ))}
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
