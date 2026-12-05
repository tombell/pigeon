import type { Channel, CreateChannelPayload } from "@pigeon/contract";
import {
  ChannelId,
  ChannelType,
  EmailAddress,
  isValidHttpUrl,
  WebhookPreset,
} from "@pigeon/contract";
import * as Schema from "effect/Schema";

export const HeaderRow = Schema.Struct({ key: Schema.String, value: Schema.String });
export type HeaderRow = typeof HeaderRow.Type;

/** The channel form as typed; `editingId` is the channel being edited, `null` for a new one. */
export const ChannelFormState = Schema.Struct({
  editingId: Schema.NullOr(ChannelId),
  name: Schema.String,
  type: ChannelType,
  emailAddress: Schema.String,
  webhookUrl: Schema.String,
  preset: WebhookPreset,
  headers: Schema.Array(HeaderRow),
  enabled: Schema.Boolean,
});
export type ChannelFormState = typeof ChannelFormState.Type;

export interface ChannelFormValidation {
  readonly payload: CreateChannelPayload | null;
  readonly error: string | null;
}

export const makeEmptyForm = (): ChannelFormState => ({
  editingId: null,
  name: "",
  type: "email",
  emailAddress: "",
  webhookUrl: "",
  preset: "discord",
  headers: [],
  enabled: true,
});

export const formFromChannel = (channel: Channel): ChannelFormState => {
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

const isEmailAddress = Schema.is(EmailAddress);

export const validateChannelForm = (form: ChannelFormState): ChannelFormValidation => {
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
    if (!isEmailAddress(address)) {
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

  return { payload: candidate, error: null };
};
