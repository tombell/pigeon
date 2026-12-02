import type { TargetedSubmitEvent } from "preact";
import { useState } from "preact/hooks";

import { ChannelForm } from "#components/channels/ChannelForm.tsx";
import { Modal } from "#components/Modal.tsx";
import { formatApiError } from "#lib/api.ts";
import type { ChannelFormState } from "#lib/channel-form.ts";
import { makeEmptyForm, validateChannelForm } from "#lib/channel-form.ts";
import type { Channel } from "#lib/schemas.ts";
import { api, keyPrefixes, revalidateKeys } from "#lib/stores.ts";

/**
 * Create a notification channel without leaving the check form. The dialog unmounts its form
 * state on close, so each open starts from an empty channel.
 */
export function NewChannelDialog({
  open,
  onClose,
  onCreated,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onCreated: (channel: Channel) => void;
}) {
  return open ? <NewChannelModal onClose={onClose} onCreated={onCreated} /> : null;
}

function NewChannelModal({
  onClose,
  onCreated,
}: {
  readonly onClose: () => void;
  readonly onCreated: (channel: Channel) => void;
}) {
  const [form, setForm] = useState<ChannelFormState>(makeEmptyForm);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const validated = validateChannelForm(form);
    const payload = validated.payload;
    if (!payload) {
      setError(validated.error ?? "Invalid channel settings.");
      return;
    }

    setSaving(true);
    try {
      const channel = await api.channels.create(payload);
      revalidateKeys(keyPrefixes.channels);
      onCreated(channel);
    } catch (error_) {
      setError(formatApiError(error_));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      busy={saving}
      labelledBy="channel-form-title"
      className="max-w-2xl"
      onClose={onClose}
    >
      <ChannelForm
        form={form}
        setForm={setForm}
        error={error}
        saving={saving}
        className="p-6"
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        onClose={onClose}
      />
    </Modal>
  );
}
