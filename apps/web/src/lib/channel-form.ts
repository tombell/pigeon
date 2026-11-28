import type { Channel, CreateChannelPayload, WebhookPreset } from "./schemas.ts";

export interface HeaderRow {
  readonly key: string;
  readonly value: string;
}

export interface ChannelFormState {
  readonly editingId: string | null;
  readonly name: string;
  readonly type: "email" | "webhook";
  readonly emailAddress: string;
  readonly webhookUrl: string;
  readonly preset: WebhookPreset;
  readonly headers: ReadonlyArray<HeaderRow>;
  readonly enabled: boolean;
}

export interface ChannelFormValidation {
  readonly payload: CreateChannelPayload | null;
  readonly error: string | null;
}

export const makeEmptyForm = (): ChannelFormState => ({
  editingId: null,
  name: "",
  type: "webhook",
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

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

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
    if (!isHttpUrl(url)) {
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
