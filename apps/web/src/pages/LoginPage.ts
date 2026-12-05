import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Command, Component, Head, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { Button, boardPanelClassName, FIELD_INPUT_CLASS, FormField } from "#components/ui.ts";
import { PigeonApi, toApiError } from "#lib/api.ts";
import { getSafeNextPath } from "#lib/auth.ts";
import { buildDocumentTitle } from "#lib/board.ts";
import { BrowserLocation } from "#lib/browser.ts";

const Password = Schema.Redacted(Schema.String);

export const LoginPageMessage = UiSchema.TaggedEnum({
  UpdatedPassword: { password: Password },
  SubmittedLoginForm: {},
  SucceededSignIn: {},
  FailedSignIn: { message: Schema.String },
});

/** Signs in with the operator secret, then loads the page the user was headed for. */
export class SignIn extends Command.Service<SignIn>()("pigeon/SignIn", {
  args: { password: Password, next: Schema.String },
  success: LoginPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { auth } = yield* PigeonApi;
      const location = yield* BrowserLocation;
      return ({ password, next }) =>
        auth.login({ payload: { password: Redacted.value(password) } }).pipe(
          Effect.mapError(toApiError),
          Effect.andThen(location.assign(next)),
          Effect.as(LoginPageMessage.SucceededSignIn()),
          Effect.catch((error) =>
            Effect.succeed(
              LoginPageMessage.FailedSignIn({
                message:
                  error.reason === "Unreachable"
                    ? "Unable to reach the login endpoint."
                    : error.reason === "Unauthorized"
                      ? error.message || "Invalid password."
                      : "Invalid password.",
              }),
            ),
          ),
        );
    }),
  );
}

export const LoginPageNoDeps = Html.component({
  name: "LoginPage",
  /** Where to go once signed in, as the `next` param or the current URL holds it. */
  props: Schema.Struct({ next: Schema.optional(Schema.String) }),
  model: Schema.Struct({
    password: Password,
    error: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
  }),
  message: LoginPageMessage,
}).make({
  init: () => ({ password: Redacted.make(""), error: null, submitting: false }),
  update: {
    UpdatedPassword: ($, { password }) => $.evolve({ password }),
    SubmittedLoginForm: ($) =>
      $.evolve({ error: () => null, submitting: true }).run(
        SignIn.make({ password: $.model.password, next: getSafeNextPath($.props.next) }),
      ),
    // The page is loading the next URL; the button stays on "Signing in…" until it does.
    SucceededSignIn: ($) => $.model,
    FailedSignIn: ($, { message }) => $.evolve({ error: () => message, submitting: false }),
  },
  head: () => [Head.title(buildDocumentTitle("Sign In"))],
  view: (h, { password, error, submitting }) =>
    h.main
      .class(
        "mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-16 font-board text-board-ink",
      )
      .children(
        h.div.class(boardPanelClassName("dialog")).children(
          h.div
            .class("flex items-center gap-3.5")
            .children(
              h.img
                .attrs({ src: "/pigeon-icon.png", alt: "", width: "44", height: "44" })
                .class("h-11 w-11 rounded-lg"),
              h.div(
                h.h1
                  .class("text-xl font-bold text-board-amber uppercase sm:text-2xl")
                  .children("Sign in"),
                h.p
                  .class("mt-1 text-xs text-board-dim uppercase")
                  .children("Dead-man's-switch monitoring"),
              ),
            ),
          h.p
            .class("mt-5 text-sm leading-6 text-board-dim")
            .children("Enter your configured operator secret to access the dashboard."),
          h.form
            .class("mt-6 space-y-5")
            .on("submit", LoginPageMessage.SubmittedLoginForm())
            .children(
              FormField(h, {
                label: "Password / Secret",
                htmlFor: "pigeon-password",
                error: error ?? undefined,
                children: [
                  h.input
                    .attrs({
                      id: "pigeon-password",
                      type: "password",
                      autocomplete: "current-password",
                      required: "",
                      placeholder: "Enter PIGEON_AUTH_SECRET",
                    })
                    .value(Redacted.value(password))
                    .class(FIELD_INPUT_CLASS)
                    .on("input", ({ value }) =>
                      LoginPageMessage.UpdatedPassword({ password: Redacted.make(value) }),
                    ),
                ],
              }),
              Button(h, {
                type: "submit",
                variant: "primary",
                size: "md",
                className: "w-full py-2.5",
              })
                .disabled(submitting)
                .children(submitting ? "Signing in…" : "Sign in"),
            ),
        ),
      ),
});

export const LoginPage = LoginPageNoDeps.pipe(
  Component.provide(SignIn.layer.pipe(Layer.provide([PigeonApi.layer, BrowserLocation.layer]))),
);
