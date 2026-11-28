import type { TargetedSubmitEvent } from "preact";
import { useState } from "preact/hooks";

import { PigeonMark } from "../components/PigeonMark.tsx";
import { getSafeNextPath, submitPasswordLogin } from "../lib/auth.ts";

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
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-16">
      <div className="rounded-2xl border border-board-edge bg-board p-8 shadow-xl">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-board-amber/30 bg-board-amber/10 text-board-amber">
            <PigeonMark className="h-6 w-6" />
          </span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-board-ink">
              Sign in to Pigeon
            </h1>
            <p className="text-xs text-board-dim">Dead-man&apos;s-switch monitoring</p>
          </div>
        </div>

        <p className="mt-4 text-sm text-board-ink">
          Enter your configured operator secret to access the dashboard.
        </p>

        <form
          className="mt-6 space-y-4"
          onSubmit={(event) => {
            void handleLogin(event);
          }}
        >
          <div>
            <label
              htmlFor="pigeon-password"
              className="block text-xs font-medium uppercase tracking-wider text-board-dim"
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
              className="mt-2 w-full rounded-lg border border-board-edge bg-board px-3 py-2 text-sm text-board-ink outline-none focus:border-board-amber"
              placeholder="Enter PIGEON_AUTH_SECRET"
            />
          </div>

          {loginError && <p className="text-sm text-board-red">{loginError}</p>}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-board-amber px-4 py-2 text-sm font-semibold text-board transition hover:brightness-110 disabled:opacity-50"
          >
            {submitting ? "Signing in..." : "Sign in"}
          </button>
        </form>
      </div>
    </main>
  );
}
