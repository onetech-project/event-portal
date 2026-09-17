/**
 * What every admin server action does with a failure, in one place.
 *
 * There are around twenty of these actions and they fail in the same four ways:
 * the input did not validate, the session is gone, the API refused for a reason
 * worth repeating, or something else went wrong. Writing that out per action is
 * how they drift — one leaks a database error into the interface, another
 * reports a field under a name the form does not have, a third forgets to
 * authorise at all because the page it is rendered on was authorised.
 */

import { type ActionResult } from "../action-state";
import { API_CODES, ApiError } from "./api";
import { readSessionToken } from "./session";

/**
 * Refuses before doing anything if there is no session (frontend-architecture-refactor FR-006e).
 *
 * Being rendered onto an authenticated page authorises nothing: an action is
 * reachable by a direct POST, not only through the interface that offers it. The
 * framework's own guidance is explicit that render-time gating is not a security
 * boundary, and the gatekeeper agrees — it decides whether a *page* is produced,
 * never whether an *action* may run.
 *
 * This is a cheap first refusal, not the boundary. The boundary is still the
 * API's rejection of the credential (FR-012); what this buys is that an action
 * invoked with no session fails here rather than reaching the API to be told the
 * same thing.
 */
export async function requireAdminSession(): Promise<string> {
  const token = await readSessionToken();
  if (!token) {
    throw new ApiError(
      401,
      API_CODES.unauthorized,
      "Your session has expired. Please sign in again.",
    );
  }
  return token;
}

/**
 * What a form renders after a failed submission.
 *
 * The values are not carried: React Hook Form still holds them, so a rejection
 * leaves the form exactly as the user left it (FR-017). What comes back is the
 * server's objection — per field where it named fields, and otherwise a message.
 *
 * `message` is the API's own words when the failure is one the user can act on
 * (FR-019), and a generic line when it is not: an admin reading
 * "sql: connection refused" learns nothing they can use, and it is not theirs
 * to fix.
 */
export function actionFailure<TValues>(
  error: unknown,
  /** Maps an API field name onto the form's, where the two differ. */
  fieldNames: Partial<Record<string, keyof TValues & string>> = {},
): ActionResult<TValues> {
  if (!(error instanceof ApiError)) {
    return { status: "error", message: GENERIC_FAILURE };
  }

  // The code travels even when the message does not. A caller that branches on
  // 409004 to show the existing payment code needs the number regardless of
  // whether the words were fit to print.
  const envelope = { code: error.code, data: error.data };

  if (error.code === API_CODES.validation) {
    const fieldErrors = mapFieldErrors<TValues>(error.data, fieldNames);
    /*
      THE MESSAGE TRAVELS BESIDE THE FIELD ERRORS, NEVER INSTEAD OF THEM
      (spec 026 FR-016b, 2026-09-17).

      This used to return one or the other. Found a field map, it dropped the
      message — so a refusal whose field names no input carried showed NOTHING:
      a ticket save refused with its errors under `event_start_date` left the
      dialog unchanged. Whether the message is SHOWN is the form's decision now,
      made once in `splitFormErrors`: it is left out when every field error
      landed on an input, and shown when anything did not.
    */
    return Object.keys(fieldErrors).length > 0
      ? { status: "error", fieldErrors, message: error.message, ...envelope }
      : { status: "error", message: error.message, ...envelope };
  }

  return {
    status: "error",
    message: SPEAKABLE_CODES.has(error.code) ? error.message : GENERIC_FAILURE,
    ...envelope,
  };
}

/**
 * The line for a failure whose message is not written for the reader.
 *
 * Exported so a form with a more specific version of the same sentence can
 * substitute it for exactly this case — and only this case — without keeping a
 * second list of which codes are speakable.
 */
export const GENERIC_FAILURE = "Something went wrong. Please try again.";

/**
 * The codes whose message is written for the person reading it.
 *
 * Everything else — an internal error, a gateway failure — gets the generic
 * line. The distinction is deliberate rather than defensive: those messages
 * describe the system's problem, not the user's, and pasting them into an
 * interface both confuses the reader and tells the world more than it should.
 */
const SPEAKABLE_CODES = new Set<number>([
  API_CODES.insufficientQuota,
  /*
    Names what blocks the delete — the difference between an organiser
    understanding they are being protected and concluding the button is broken.

    Registered on the API as 400008 on 2026-09-12. `TICKET_TYPE_HAS_ORDERS` had
    no sub-code before that and fell back to 400000, which is not on this list,
    so "Orders reference this ticket type." reached the operator as "Something
    went wrong. Please try again." — caught by an acceptance scenario asserting
    the message rather than the alert's presence.
  */
  API_CODES.hasOrders,
  API_CODES.termsNotAccepted,
  API_CODES.unknownIcon,
  API_CODES.unauthorized,
  API_CODES.notFound,
  API_CODES.termsNotAuthored,
  API_CODES.termsMissing,
  API_CODES.termsChanged,
  API_CODES.termsNotRecorded,
  API_CODES.paymentAlreadyStarted,
  API_CODES.paymentNotStarted,
  API_CODES.paymentSessionDuplicate,
  API_CODES.ticketAlreadyUsed,
  // Names the booth and the limit. A generic line here would leave an operator
  // with a refusal they cannot explain to the visitor in front of them.
  API_CODES.awardLimitReached,
  // Tells the operator to send the visitor to the entrance. That instruction is
  // the entire refusal — without it the till looks broken and the visitor is
  // turned away rather than checked in.
  API_CODES.ticketNotAdmitted,
  // Says the first void already landed and the points are back. Generic copy
  // would leave an admin unsure whether they had reversed the sale or not.
  API_CODES.saleAlreadyVoided,
  // Same again for a booth award: says the first removal landed and the points
  // are already deducted, so an admin does not press again.
  API_CODES.awardAlreadyReversed,
  // Spec 028 FR-275: points have not opened, or have closed, at this event. The
  // sentence is true and is what the operator tells the visitor.
  API_CODES.leaderboardNotOpen,
  API_CODES.leaderboardClosed,
  /*
    Spec 029. Every refusal on the visitor surface and in Story Management is a
    sentence the reader acts on — "not registered, contact the committee", "that
    name is taken", "you can submit again tomorrow", "that story was already
    claimed" — and the spec fixes their exact words (contracts/frontend.md §7).
    Generic copy in any of them would turn a visitor's next step into a guess.
  */
  API_CODES.visitorNotRegistered,
  API_CODES.usernameTaken,
  API_CODES.storySubmissionsOff,
  API_CODES.storyDailyLimitReached,
  API_CODES.storyAlreadySubmitted,
  API_CODES.storyProofMissing,
  API_CODES.submissionAlreadyReversed,
  API_CODES.objectStoreUnavailable,
  API_CODES.visitorSurfaceUnavailable,
  API_CODES.orderExpired,
  API_CODES.rateLimited,
  API_CODES.network,
  /*
    Spec 026 FR-019a, 2026-09-17. Each of these is a sentence the reader acts
    on, and each was reaching them as the generic line — four because the API
    never registered their numbers, one because it borrowed another's, and
    FORBIDDEN because nobody had listed it.

    - the slug another event holds, which the organiser changes;
    - resending a receipt for an order that was never paid;
    - the package a ticket type belongs to, which must lose it first;
    - the leaderboard place another account already holds;
    - a wrong password, now distinct from an ended session (FR-019b);
    - "You do not have access to this." — the refusal, not a system fault.
  */
  API_CODES.slugNotUnique,
  API_CODES.orderNotPaid,
  API_CODES.packageCompositionLocked,
  API_CODES.leaderboardAccountTaken,
  API_CODES.invalidCredentials,
  API_CODES.forbidden,
]);

/**
 * Whether a field-map value is something to show a reader (FR-016a).
 *
 * DEFENCE, NOT THE FIX. The API sends sentences now; this is what stops a
 * regression there from going silent again. Until 2026-09-17 a ticket refusal's
 * map held the parent event's DATES, which were filed as field errors under
 * names no input has — so the form found "errors", dropped the message, and
 * showed nothing. A value with no letter in it, or one that is a timestamp, is
 * context rather than a message; skipping it costs nothing, because the
 * refusal's message is kept either way.
 */
function isSentence(value: string): boolean {
  const trimmed = value.trim();
  return (
    /\p{L}/u.test(trimmed) && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)
  );
}

/**
 * Turns the API's field map into one keyed by the names the form submitted
 * (FR-016).
 *
 * The API answers in its own vocabulary — `start_date`, `banner_url` — and the
 * form's inputs are named in the interface's. A message filed under a name no
 * input has is a message nobody sees, and the submission looks like it silently
 * failed.
 */
function mapFieldErrors<TValues>(
  data: unknown,
  fieldNames: Partial<Record<string, keyof TValues & string>>,
): Partial<Record<keyof TValues & string, string>> {
  const errors: Partial<Record<keyof TValues & string, string>> = {};
  if (typeof data !== "object" || data === null) return errors;

  for (const [apiField, message] of Object.entries(data)) {
    if (typeof message !== "string" || !isSentence(message)) continue;
    const field = fieldNames[apiField] ?? (apiField as keyof TValues & string);
    errors[field] ??= message;
  }

  return errors;
}
