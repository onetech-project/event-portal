import { StatusAlert } from "@/components/ui/feedback";

/**
 * A refused form's own alert (frontend-architecture-refactor FR-016b).
 *
 * Renders the sentences no input will show — `useFormErrors().unplaced` — and
 * nothing when there are none. It belongs INSIDE the form or dialog that was
 * submitted: four dialogs used to hand their refusal to the page behind them,
 * where it sat under the dialog's backdrop and read as a button that did nothing.
 */
export function FormErrorAlert({
  errors,
  className,
}: {
  errors: readonly string[];
  className?: string;
}) {
  if (errors.length === 0) return null;

  return (
    <StatusAlert className={className}>
      {errors.length === 1 ? (
        errors[0]
      ) : (
        <ul className="space-y-1">
          {errors.map((sentence) => (
            <li key={sentence}>{sentence}</li>
          ))}
        </ul>
      )}
    </StatusAlert>
  );
}
