import { type ActionResult } from "@/lib/action-state";

/**
 * What a form does with a refused submission, decided in one place
 * (frontend-architecture-refactor FR-016b, FR-016c; contracts/refusals.md §3).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE FORM SAYS WHICH FIELDS IT RENDERS, AND EVERYTHING ELSE IS SHOWN ANYWAY.
 *
 * A refusal arrives as field errors keyed by name and a message. Before this
 * existed each form decided for itself which names to read, and a name it did
 * not read vanished: a ticket save refused with its errors filed under
 * `event_start_date` showed NOTHING, because no input has that name and the
 * message had been dropped for having field errors at all (2026-09-17).
 *
 * So a form declares the names it has an error slot for. A field error under one
 * of those is PLACED, on its input. Anything else is UNPLACED, and is toasted
 * (`useFormErrors` does it — FR-016b, amended 2026-09-24). Nothing a refusal
 * carries can fall between the two.
 *
 * The list is explicit rather than derived. A validation schema's keys are not
 * error slots — a switch has none, a date range shows one of its two — most
 * forms have no schema, and the form library's own registry is internal.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** The part of an action result a refusal is made of. */
export type Refusal = Pick<
  ActionResult<Record<string, unknown>>,
  "status" | "message" | "code"
> & {
  fieldErrors?: Partial<Record<string, string>>;
};

export type SplitErrors = {
  /** Field errors under a name the form renders, keyed by the name they came under. */
  placed: Partial<Record<string, string>>;
  /** Sentences no rendered input will show, in the order to show them. */
  unplaced: readonly string[];
};

const NOTHING: SplitErrors = { placed: {}, unplaced: [] };

/**
 * Whether a field error under `name` belongs to the rendered slot `slot`.
 *
 * Exactly, or as a path beneath it: a form rendering `attendees` owns
 * `attendees.0.email` and `attendees[0].email`, and one rendering `components`
 * owns `components.0.quantity`. A bare prefix is not enough — `name` must not
 * claim `name_suffix`.
 */
function belongsTo(name: string, slot: string): boolean {
  if (name === slot) return true;
  const rest = name.slice(slot.length);
  return (
    name.startsWith(slot) && (rest.startsWith(".") || rest.startsWith("["))
  );
}

/**
 * Whether a refusal carries any field error at all.
 *
 * For a form deciding whether a refusal says anything before falling back to a
 * line of its own. Asked HERE, so no form reads `fieldErrors` itself
 * (`contract/form-errors-shared`) — the read that picks names is the one that
 * lost a refusal on 2026-09-17.
 */
export function hasFieldErrors(result: Refusal | null | undefined): boolean {
  return Object.values(result?.fieldErrors ?? {}).some(Boolean);
}

/**
 * Splits a refusal into what lands on inputs and what the toast says.
 *
 * THE DISPLAY RULE. The message is shown when anything is unplaced, or when
 * nothing was placed at all. When every field error landed on an input it is
 * left out: "Some fields are missing or invalid." above errors that already say
 * which fields is noise. It comes FIRST when shown, as the heading the specific
 * sentences explain.
 *
 * An identical sentence appears once. Several API refusals repeat the field
 * sentence as the message, and an alert printing it twice reads as a glitch.
 */
export function splitFormErrors(
  result: Refusal | null | undefined,
  rendered: readonly string[],
): SplitErrors {
  if (!result || result.status !== "error") return NOTHING;

  const placed: Partial<Record<string, string>> = {};
  const loose: string[] = [];

  for (const [name, sentence] of Object.entries(result.fieldErrors ?? {})) {
    if (!sentence) continue;
    if (rendered.some((slot) => belongsTo(name, slot))) {
      placed[name] = sentence;
    } else {
      loose.push(sentence);
    }
  }

  const anythingPlaced = Object.keys(placed).length > 0;
  const shown =
    result.message && (loose.length > 0 || !anythingPlaced)
      ? [result.message, ...loose]
      : loose;

  return { placed, unplaced: [...new Set(shown)] };
}
