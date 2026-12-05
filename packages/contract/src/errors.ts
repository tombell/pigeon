import * as Schema from "effect/Schema";

export const ValidationIssue = Schema.Struct({
  path: Schema.String,
  message: Schema.String,
});
export type ValidationIssue = typeof ValidationIssue.Type;

export class CheckNotFound extends Schema.Error<CheckNotFound>("pigeon/CheckNotFound")(
  {
    _tag: Schema.tag("CheckNotFound"),
    checkId: Schema.String,
    message: Schema.String,
  },
  {
    description: "The requested check was not found.",
    httpApiStatus: 404,
  },
) {}

export class PingKeyNotFound extends Schema.Error<PingKeyNotFound>("pigeon/PingKeyNotFound")(
  {
    _tag: Schema.tag("PingKeyNotFound"),
    pingKey: Schema.String,
    message: Schema.String,
  },
  {
    description: "The requested ping key was not found.",
    httpApiStatus: 404,
  },
) {}

export class ChannelNotFound extends Schema.Error<ChannelNotFound>("pigeon/ChannelNotFound")(
  {
    _tag: Schema.tag("ChannelNotFound"),
    channelId: Schema.String,
    message: Schema.String,
  },
  {
    description: "The requested notification channel was not found.",
    httpApiStatus: 404,
  },
) {}

export class Unauthorized extends Schema.Error<Unauthorized>("pigeon/Unauthorized")(
  {
    _tag: Schema.tag("Unauthorized"),
    message: Schema.String,
  },
  {
    description: "Authentication is required or invalid.",
    httpApiStatus: 401,
  },
) {}

export class InvalidSchedule extends Schema.Error<InvalidSchedule>("pigeon/InvalidSchedule")(
  {
    _tag: Schema.tag("InvalidSchedule"),
    message: Schema.String,
    field: Schema.optional(Schema.String),
  },
  {
    description: "The provided check schedule is invalid.",
    httpApiStatus: 400,
  },
) {}

export class ValidationError extends Schema.Error<ValidationError>("pigeon/ValidationError")(
  {
    _tag: Schema.tag("ValidationError"),
    message: Schema.String,
    issues: Schema.optional(Schema.Array(ValidationIssue)),
  },
  {
    description: "The request payload or parameters failed validation.",
    httpApiStatus: 400,
  },
) {}

export class ChannelDeliveryError extends Schema.Error<ChannelDeliveryError>(
  "pigeon/ChannelDeliveryError",
)(
  {
    _tag: Schema.tag("ChannelDeliveryError"),
    channelId: Schema.String,
    message: Schema.String,
  },
  {
    description: "Failed to deliver notification through the target channel.",
    httpApiStatus: 502,
  },
) {}

export type PigeonApiError =
  | CheckNotFound
  | PingKeyNotFound
  | ChannelNotFound
  | Unauthorized
  | InvalidSchedule
  | ValidationError
  | ChannelDeliveryError;
