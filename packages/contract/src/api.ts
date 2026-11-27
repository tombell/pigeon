import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";

export const HealthResponse = Schema.Struct({
  status: Schema.Literals(["ok", "degraded"]),
  service: Schema.String,
  database: Schema.Literals(["ok", "error"]),
  schemaVersion: Schema.NullOr(Schema.String),
  timestamp: Schema.String,
});
export type HealthResponse = typeof HealthResponse.Type;

export const PingResponse = Schema.Struct({
  ok: Schema.Boolean,
  slug: Schema.String,
  receivedAt: Schema.String,
});
export type PingResponse = typeof PingResponse.Type;

export const HealthGroup = HttpApiGroup.make("health").add(
  HttpApiEndpoint.get("check", "/api/health", {
    success: HealthResponse,
  }),
);

export const PingGroup = HttpApiGroup.make("ping")
  .add(
    HttpApiEndpoint.get("get", "/ping/:slug", {
      params: { slug: Schema.String },
      success: PingResponse,
    }),
  )
  .add(
    HttpApiEndpoint.post("post", "/ping/:slug", {
      params: { slug: Schema.String },
      success: PingResponse,
    }),
  );

export const PigeonApi = HttpApi.make("pigeon").add(HealthGroup).add(PingGroup);
