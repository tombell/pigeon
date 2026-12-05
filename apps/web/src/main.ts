import "./index.css";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";

import { App } from "./App.ts";
import { AppRoute } from "./routes.ts";

// The entry provides platform Layers only: the Router and the HTTP client. Every page provides
// its own queries and Commands.
const Main = Layer.suspend(() => {
  const root = document.getElementById("root");
  if (root === null) {
    throw new Error("Missing #root mount element");
  }
  return BrowserHost.mount(App, Router.props(AppRoute), root);
}).pipe(
  Layer.provide([BrowserRouter.layer({ routes: AppRoute, restore: false }), FetchHttpClient.layer]),
);

Layer.launch(Main).pipe(Effect.runFork);
