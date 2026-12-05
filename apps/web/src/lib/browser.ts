import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/**
 * Full-page navigation. Signing in and out reload the dashboard, so every cached query starts
 * over under the new session, as the Preact app did.
 */
export class BrowserLocation extends Context.Service<
  BrowserLocation,
  { readonly assign: (url: string) => Effect.Effect<void> }
>()("pigeon/web/BrowserLocation") {
  static readonly layer = Layer.succeed(
    BrowserLocation,
    BrowserLocation.of({ assign: (url) => Effect.sync(() => window.location.assign(url)) }),
  );
}
