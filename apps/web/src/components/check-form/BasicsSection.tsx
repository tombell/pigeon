import type { Dispatch, StateUpdater } from "preact/hooks";

import type { CheckFormValidation, CheckFormValues } from "../../lib/schedule.ts";

/** Name, description, and tags of the check being edited. */
export function BasicsSection({
  values,
  setValues,
  errors,
  showNameError,
}: {
  readonly values: CheckFormValues;
  readonly setValues: Dispatch<StateUpdater<CheckFormValues>>;
  readonly errors: CheckFormValidation["errors"];
  /** The empty-name error only shows once the user has tried to submit. */
  readonly showNameError: boolean;
}) {
  return (
    <section className="space-y-4 rounded-2xl border border-board-edge bg-board p-5 sm:p-6">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-board-ink">Details</h2>

      <div>
        <label htmlFor="check-name" className="block text-sm font-medium text-board-ink">
          Name <span className="text-board-red">*</span>
        </label>
        <input
          id="check-name"
          type="text"
          value={values.name}
          onInput={({ currentTarget: { value } }) =>
            setValues((prev) => ({ ...prev, name: value }))
          }
          placeholder="Nightly Postgres backup"
          className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
        />
        {showNameError && errors.name && (
          <p className="mt-1 text-xs text-board-red">{errors.name}</p>
        )}
      </div>

      <div>
        <label htmlFor="check-description" className="block text-sm font-medium text-board-ink">
          Description <span className="text-xs font-normal text-board-faint">(optional)</span>
        </label>
        <textarea
          id="check-description"
          rows={2}
          value={values.description}
          onInput={({ currentTarget: { value } }) =>
            setValues((prev) => ({ ...prev, description: value }))
          }
          placeholder="pg_dump to R2 bucket from prod-db-01"
          className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
        />
        {errors.description && <p className="mt-1 text-xs text-board-red">{errors.description}</p>}
      </div>

      <div>
        <label htmlFor="check-tags" className="block text-sm font-medium text-board-ink">
          Tags <span className="text-xs font-normal text-board-faint">(comma-separated)</span>
        </label>
        <input
          id="check-tags"
          type="text"
          value={values.tagsText}
          onInput={({ currentTarget: { value } }) =>
            setValues((prev) => ({ ...prev, tagsText: value }))
          }
          placeholder="backups, prod, database"
          className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
        />
        {errors.tags && <p className="mt-1 text-xs text-board-red">{errors.tags}</p>}
      </div>
    </section>
  );
}
