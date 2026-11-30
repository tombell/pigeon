import type { Dispatch, StateUpdater } from "preact/hooks";

import { BoardPanel } from "#components/BoardPanel.tsx";
import { FIELD_INPUT_CLASS, FormField } from "#components/FormField.tsx";
import type { CheckFormValidation, CheckFormValues } from "#lib/schedule.ts";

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
    <BoardPanel className="space-y-5">
      <h2 className="text-sm font-bold tracking-[0.26em] text-board-amber uppercase">Details</h2>

      <FormField
        label="Name"
        htmlFor="check-name"
        required
        error={showNameError ? errors.name : undefined}
      >
        <input
          id="check-name"
          type="text"
          value={values.name}
          onInput={({ currentTarget: { value } }) =>
            setValues((prev) => ({ ...prev, name: value }))
          }
          placeholder="Nightly Postgres backup"
          className={FIELD_INPUT_CLASS}
        />
      </FormField>

      <FormField
        label="Description"
        htmlFor="check-description"
        hint="optional"
        error={errors.description}
      >
        <textarea
          id="check-description"
          rows={2}
          value={values.description}
          onInput={({ currentTarget: { value } }) =>
            setValues((prev) => ({ ...prev, description: value }))
          }
          placeholder="pg_dump to R2 bucket from prod-db-01"
          className={FIELD_INPUT_CLASS}
        />
      </FormField>

      <FormField label="Tags" htmlFor="check-tags" hint="comma-separated" error={errors.tags}>
        <input
          id="check-tags"
          type="text"
          value={values.tagsText}
          onInput={({ currentTarget: { value } }) =>
            setValues((prev) => ({ ...prev, tagsText: value }))
          }
          placeholder="backups, prod, database"
          className={FIELD_INPUT_CLASS}
        />
      </FormField>
    </BoardPanel>
  );
}
