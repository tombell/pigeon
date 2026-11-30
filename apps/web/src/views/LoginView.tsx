import type { TargetedSubmitEvent } from "preact";
import { useState } from "preact/hooks";

import { getSafeNextPath, submitPasswordLogin } from "#lib/auth.ts";

export function LoginView() {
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
      <div className="rounded-xl border border-board-edge bg-board p-7 shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] sm:p-8">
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
          <div>
            <label
              htmlFor="pigeon-password"
              className="block text-xs tracking-[0.2em] text-board-dim uppercase"
            >
              Password / Secret
            </label>
            <input
              id="pigeon-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onInput={({ currentTarget: { value } }) => setPassword(value)}
              className="mt-2 w-full rounded-md border border-board-edge bg-transparent px-3.5 py-2.5 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
              placeholder="Enter PIGEON_AUTH_SECRET"
            />
          </div>

          {loginError && <p className="text-sm text-board-red">{loginError}</p>}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded bg-board-amber px-4 py-2.5 text-xs font-bold tracking-[0.2em] text-board uppercase transition hover:brightness-110 disabled:opacity-50"
          >
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </main>
  );
}
