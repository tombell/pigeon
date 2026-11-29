import "./load-env.ts";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";

import PigeonWorker from "./apps/api/src/index.ts";

export default Alchemy.Stack(
  "pigeon",
  {
    providers: Cloudflare.providers(),
    state: process.env.ALCHEMY_DEV ? Alchemy.localState() : Cloudflare.state(),
  },
  Effect.gen(function* () {
    const worker = yield* PigeonWorker;

    return {
      url: worker.url,
    };
  }),
);
