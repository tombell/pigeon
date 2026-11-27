import * as Schema from "effect/Schema";

/**
 * Structured field-level validation issue returned inside {@link ValidationError}.
 */
export const ValidationIssue = Schema.Struct({
  path: Schema.String,
  message: Schema.String,
});
export type ValidationIssue = typeof ValidationIssue.Type;

/**
 * Returned when a check ID does not exist (HTTP 404).
 */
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

/**
 * Returned when a public `/ping/:key` token does not match any check (HTTP 404).
 */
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

/**
 * Returned when a notification channel ID does not exist (HTTP 404).
 */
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

/**
 * Returned when a request is missing or fails authentication (HTTP 401).
 */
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

/**
 * Returned when a check's schedule configuration is invalid (HTTP 400).
 */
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

/**
 * Returned when request parameters or payloads fail domain validation (HTTP 400).
 */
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

/**
 * Returned when sending a test notification to a channel fails (HTTP 502).
 */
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

/**
 * Union of all domain-level tagged API errors. Clients can narrow on `error._tag`.
 */
export type PigeonApiError =
  | CheckNotFound
  | PingKeyNotFound
  | ChannelNotFound
  | Unauthorized
  | InvalidSchedule
  | ValidationError
  | ChannelDeliveryError;
