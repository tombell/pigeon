import type { TargetedSubmitEvent } from "preact";
import { useState } from "preact/hooks";

import { BoardPanel } from "#components/BoardPanel.tsx";
import { Button } from "#components/Button.tsx";
import { FIELD_INPUT_CLASS, FormField } from "#components/FormField.tsx";
import { getSafeNextPath, submitPasswordLogin } from "#lib/auth.ts";
import { buildDocumentTitle } from "#lib/board.ts";
import { useDocumentTitle } from "#lib/useDocumentTitle.ts";

export function LoginView() {
  useDocumentTitle(buildDocumentTitle("Sign In"));
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleLogin = async (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginError(null);
    setSubmitting(true);

    const result = await submitPasswordLogin(password);
    if (!result.ok) {
      setLoginError(result.message);
      setSubmitting(false);
      return;
    }

    window.location.assign(getSafeNextPath());
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-16 font-board text-board-ink">
      <BoardPanel as="div" padding="dialog">
        <div className="flex items-center gap-3.5">
          <img
            src="/pigeon-icon.png"
            alt=""
            width={44}
            height={44}
            className="h-11 w-11 rounded-lg"
          />
          <div>
            <h1 className="text-xl font-bold tracking-[0.26em] text-board-amber uppercase sm:text-2xl">
              Sign in
            </h1>
            <p className="mt-1 text-xs tracking-[0.22em] text-board-dim uppercase">
              Dead-man&apos;s-switch monitoring
            </p>
          </div>
        </div>

        <p className="mt-5 text-sm leading-6 text-board-dim">
          Enter your configured operator secret to access the dashboard.
        </p>

        <form
          className="mt-6 space-y-5"
          onSubmit={(event) => {
            void handleLogin(event);
          }}
        >
          <FormField
            label="Password / Secret"
            htmlFor="pigeon-password"
            error={loginError ?? undefined}
          >
            <input
              id="pigeon-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onInput={({ currentTarget: { value } }) => setPassword(value)}
              className={FIELD_INPUT_CLASS}
              placeholder="Enter PIGEON_AUTH_SECRET"
            />
          </FormField>

          <Button
            type="submit"
            variant="primary"
            size="md"
            className="w-full py-2.5 tracking-[0.2em]"
            disabled={submitting}
          >
            {submitting ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </BoardPanel>
    </main>
  );
}
