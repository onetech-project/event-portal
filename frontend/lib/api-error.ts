/**
 * The one place the difference between "does not exist" and "could not be read"
 * is decided (frontend-architecture-refactor FR-026c, FR-026d).
 *
 * It is one line of code and two very different outcomes: a missing subject is
 * raised as a dead end, while a transient failure reaches the route's error
 * boundary. Reporting an outage as permanently gone tells a crawler to drop the
 * page and tells the guest to stop trying — so the two must not be decided
 * twice, in two files, by two copies that can drift apart.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Checked by **shape**, not by class, and that is not laziness.
 *
 * This codebase carries two `ApiError` classes — one in `lib/server/api.ts` for
 * the ticketing API, one in `lib/api-client.ts` for this application's own
 * endpoints — and they are distinct constructors. An `instanceof` check would
 * silently answer `false` for whichever side it was not written against, and
 * the symptom would be a dead end rendered as an outage. Importing the server's
 * class here is not an option either: it reaches `next/headers`, which a module
 * shared with client code must never pull in (FR-003a).
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** The API's not-found envelope code (`backend/pkg/apperr`). */
const NOT_FOUND_CODE = 404001;

/** Whether an error means the subject does not exist, as against could not be read. */
export function isMissing(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;

  const { status, code } = error as { status?: unknown; code?: unknown };
  return status === 404 || code === NOT_FOUND_CODE;
}
