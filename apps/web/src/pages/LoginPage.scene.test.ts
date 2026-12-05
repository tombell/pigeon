import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { LoginPageMessage, LoginPageNoDeps, SignIn } from "./LoginPage.ts";

const password = HtmlLocator.label("Password / Secret");
const signIn = HtmlLocator.role("button", { name: "Sign in" });

describe("LoginPage", () => {
  it.effect("signs in and returns to the page the user was headed for", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(LoginPageNoDeps, { next: "/checks/abc" });
      s.type(password, "hunter2")
        .click(signIn)
        .expectExact(SignIn.make({ password: Redacted.make("hunter2"), next: "/checks/abc" }))
        .expect(HtmlLocator.role("button", { name: "Signing in…" }))
        .toBeDisabled()
        .resolve(SignIn, LoginPageMessage.SucceededSignIn())
        .expect(HtmlLocator.role("button", { name: "Signing in…" }))
        .toBeDisabled();
    }),
  );

  it.effect("ignores an unsafe next path", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(LoginPageNoDeps, { next: "//evil.example" });
      s.type(password, "hunter2")
        .submit(password)
        .expectExact(SignIn.make({ password: Redacted.make("hunter2"), next: "/" }))
        .resolve(SignIn, LoginPageMessage.SucceededSignIn());
    }),
  );

  it.effect("shows why sign in failed and lets the user retry", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(LoginPageNoDeps, {});
      s.type(password, "wrong")
        .click(signIn)
        .resolve(SignIn, LoginPageMessage.FailedSignIn({ message: "Invalid credentials." }))
        .expect(Locator.text("Invalid credentials."))
        .toExist()
        .expect(signIn)
        .toBeDisabled(false)
        .click(signIn)
        .expect(Locator.text("Invalid credentials."))
        .toBeAbsent()
        .resolve(SignIn, LoginPageMessage.SucceededSignIn());
    }),
  );
});
