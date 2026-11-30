import { useStore } from "@nanostores/preact";
import type { TargetedSubmitEvent } from "preact";
import { useState } from "preact/hooks";

import { BoardPanel } from "#components/BoardPanel.tsx";
import { Button } from "#components/Button.tsx";
import type { TestOutcome } from "#components/channels/ChannelCard.tsx";
import { ChannelCard } from "#components/channels/ChannelCard.tsx";
import { ChannelForm } from "#components/channels/ChannelForm.tsx";
import { ConfirmDialog } from "#components/ConfirmDialog.tsx";
import { ErrorBanner } from "#components/ErrorBanner.tsx";
import { formatApiError } from "#lib/api.ts";
import { buildDocumentTitle } from "#lib/board.ts";
import type { ChannelFormState } from "#lib/channel-form.ts";
import { formFromChannel, makeEmptyForm, validateChannelForm } from "#lib/channel-form.ts";
import { formatTimestamp } from "#lib/format.ts";
import type { Channel } from "#lib/schemas.ts";
import { $channels, $deleteChannel, api, keyPrefixes, revalidateKeys } from "#lib/stores.ts";
import { useDocumentTitle } from "#lib/useDocumentTitle.ts";

const triggerRefresh = () => revalidateKeys(keyPrefixes.channels);

export function ChannelsView() {
  useDocumentTitle(buildDocumentTitle("Channels"));
  const channelsResult = useStore($channels);
  const deleteChannel = useStore($deleteChannel);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ChannelFormState>(makeEmptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Channel | null>(null);
  const [testState, setTestState] = useState<Record<string, TestOutcome>>({});
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [toggleError, setToggleError] = useState<string | null>(null);

  const channels = channelsResult.data?.channels ?? [];
  const loading = !channelsResult.data && channelsResult.loading;
  const deleting = deleteChannel.loading === true;
  const loadError = channelsResult.error ?? deleteChannel.error;
  const error = toggleError ?? (loadError ? formatApiError(loadError) : null);

  const handleRefresh = () => {
    setToggleError(null);
    triggerRefresh();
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

  const handleToggleEnabled = async (channel: Channel) => {
    setToggleError(null);
    setTogglingIds((prev) => new Set(prev).add(channel.id));
    try {
      await api.channels.update(channel.id, { enabled: !channel.enabled });
      revalidateKeys(keyPrefixes.channels);
    } catch (error_) {
      setToggleError(formatApiError(error_));
    } finally {
      setTogglingIds((prev) => {
        const next = new Set(prev);
        next.delete(channel.id);
        return next;
      });
    }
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
    <BoardPanel
      aria-label="Notification channels"
      padding="board"
      className="font-board text-board-ink"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-[0.28em] text-board-amber uppercase sm:text-[28px]">
            Notification channels
          </h1>
          <p className="mt-1 text-xs tracking-[0.22em] text-board-dim uppercase">
            Cloudflare Email Sending and HTTP webhooks
          </p>
        </div>

        <Button
          variant="primary"
          size="md"
          className="self-start sm:self-auto"
          onClick={openCreateForm}
        >
          + Add channel
        </Button>
      </div>

      {error && (
        <div className="mt-5">
          <ErrorBanner message={error} onRetry={handleRefresh} />
        </div>
      )}

      {formOpen && (
        <div className="mt-5">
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
        </div>
      )}

      {loading ? (
        <p className="py-12 text-center text-sm tracking-[0.16em] text-board-dim uppercase">
          Loading channels…
        </p>
      ) : channels.length === 0 ? (
        <div className="mt-5 border-t border-board-edge py-12 text-center">
          <h2 className="text-base font-bold tracking-[0.18em] text-board-ink uppercase">
            No notification channels yet
          </h2>
          <p className="mx-auto mt-2.5 max-w-lg text-sm leading-6 text-board-dim">
            Add an email address or a Discord, Slack, ntfy, or custom JSON webhook to receive alerts
            when checks go down or recover.
          </p>
          <Button variant="primary" size="md" className="mt-6" onClick={openCreateForm}>
            Add your first channel
          </Button>
        </div>
      ) : (
        <div className="mt-5 divide-y divide-board-row border-t border-board-edge">
          {channels.map((channel) => (
            <ChannelCard
              key={channel.id}
              channel={channel}
              testOutcome={testState[channel.id] ?? { kind: "idle" }}
              toggling={togglingIds.has(channel.id)}
              onToggleEnabled={() => {
                void handleToggleEnabled(channel);
              }}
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
    </BoardPanel>
  );
}
