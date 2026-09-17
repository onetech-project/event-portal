/**
 * The API's numeric envelope codes, as a registry of names.
 *
 * Split out of `api.ts` when that module crossed the 500-line rule. The seam is
 * the CONTRACT against the TRANSPORT: this file changes whenever the backend
 * adds a refusal, `api.ts` only when the way a request is sent does. `api.ts`
 * re-exports it, so every caller keeps importing from one place.
 */

/**
 * Numeric envelope codes callers branch on. Source of truth: `apperr.Numeric`
 * in `backend/pkg/apperr/apperr.go` — named rather than line-numbered, because
 * the range drifts every time a code is added. Callers branch on these rather
 * than on message text, which is why the numbers are the contract.
 */
export const API_CODES = {
  success: 200000,
  validation: 400001,
  insufficientQuota: 400002,
  hasOrders: 400008, // An ordered ticket type or package cannot be deleted.
  termsNotAccepted: 400003,
  /**
   * An icon key outside the recognised catalogue, from the admin content
   * editor. Reachable from the frontend and missing from the client this
   * replaces (FR-003) — without it the admin sees a generic failure for a
   * mistake the API described precisely.
   */
  unknownIcon: 400004,
  /** Spec 029: a story submission missing one of its three proofs. */
  storyProofMissing: 400009,
  /**
   * Spec 026 FR-019a. Both were declared on the API and never registered, so
   * both rendered 400000 — a number nothing here knew — and their sentences
   * reached the reader as "Something went wrong".
   */
  slugNotUnique: 400010,
  orderNotPaid: 400011,
  unauthorized: 401001,
  /**
   * Spec 026 FR-019b: a wrong password, given its own number. It shared 401001
   * with an ended session, so the change-password form could not tell "the
   * password you typed is wrong" from "you are no longer signed in".
   */
  invalidCredentials: 401003,
  /**
   * An actor reaching something it may not, or something that does not exist —
   * deliberately indistinguishable (spec 027 FR-029). Speakable since spec 026
   * FR-019a: "You do not have access to this." is written for the reader.
   */
  forbidden: 403001,
  /**
   * Spec 029: the visitor token is missing, expired, tampered or for another
   * event. Not an authentication failure — the visitor identity is an assertion
   * (Constitution Principle XII) — so the caller clears the cookie and asks for
   * the email again.
   */
  visitorTokenInvalid: 401002,
  notFound: 404001,
  termsNotAuthored: 404002,
  /** Spec 029 FR-017: no live ticket holds this email at this event. */
  visitorNotRegistered: 404003,
  termsMissing: 409001,
  termsChanged: 409002,
  termsNotRecorded: 409003,
  paymentAlreadyStarted: 409004,
  paymentNotStarted: 409005,
  /**
   * A second payment session for one order, hit by a guest double-submitting
   * checkout — the difference between "you are already paying, here is the
   * code" and an unexplained error. Missing from the client this replaces.
   */
  paymentSessionDuplicate: 409006,
  /**
   * A booth's allowance for one ticket is spent (spec 027 FR-100).
   *
   * A CONFLICT, deliberately not a 404 or a 403: the ticket is valid and the
   * operator is entitled. Its message names the booth and the limit, which is
   * what an operator repeats to the person in front of them — so it is in
   * SPEAKABLE_CODES below and must stay there.
   */
  awardLimitReached: 409010,
  /**
   * A ticket presented twice at a gate (spec 027 FR-143).
   *
   * Its message names WHEN the ticket was first used, which is the whole point
   * of the refusal — so this belongs in SPEAKABLE_CODES and must stay there.
   * Without it the gate keeper reads "Something went wrong" and a ticket passed
   * back over a fence looks like a system fault.
   */
  ticketAlreadyUsed: 409011,
  /**
   * A ticket that has not been through the gate, presented at a till or a booth
   * (spec 027 FR-170).
   *
   * A CONFLICT and deliberately not a 404: the ticket is real and at the right
   * event, and the operator's next action — send this person to the entrance —
   * is only in the message. So it belongs in SPEAKABLE_CODES and must stay
   * there; generic, a cashier would turn a paying customer away instead of
   * pointing them at the gate.
   */
  ticketNotAdmitted: 409012,
  /**
   * A sale an admin is voiding for the second time (spec 027 FR-184).
   *
   * Belongs in SPEAKABLE_CODES: the message says the FIRST void worked and the
   * points are already back. Generic copy here would leave an admin unsure
   * whether they had reversed the sale once or not at all — and a void is not
   * idempotent in effect, so guessing is expensive.
   */
  saleAlreadyVoided: 409013,
  /**
   * A booth award removed for the second time (FR-186). The booth twin of the
   * code above, speakable for the same reason — but decided elsewhere: a sale
   * is a row with a flag, while a booth award is a ledger entry that cannot be
   * stamped, so this one comes from a unique index refusing the correction.
   */
  awardAlreadyReversed: 409014,
  leaderboardNotOpen: 409015, // Spec 028 FR-275: outside the leaderboard window.
  leaderboardClosed: 409016, // Both carry `{ from, to }`; see lib/server/scan-refusal.ts.
  // Spec 029. Each refusal's sentence is what the visitor or admin acts on, so
  // every one of these is speakable (lib/server/action-result.ts).
  usernameTaken: 409017,
  storySubmissionsOff: 409018,
  storyDailyLimitReached: 409019,
  storyAlreadySubmitted: 409020,
  submissionAlreadyReversed: 409021,
  /**
   * Spec 026 FR-019a: a ticket type that belongs to a package cannot stop
   * selling. Declared and never registered until then, so the sentence naming
   * the package rendered 409000.
   */
  packageCompositionLocked: 409022,
  /**
   * Spec 026 FR-019b: a second social link claiming the leaderboard place. It
   * borrowed 409008 before, which the social links card words as a duplicate
   * platform.
   */
  leaderboardAccountTaken: 409023,
  orderExpired: 410001,
  rateLimited: 429001,
  internal: 500000,
  paymentInitiationFailed: 502001,
  /** Spec 029: VISITOR_TOKEN_SECRET is unset, so identification is unavailable. */
  visitorSurfaceUnavailable: 503002,
  /** Spec 029 FR-054: the object store is off or unreachable. */
  objectStoreUnavailable: 503003,
  network: 0, // Transport failure — the server never answered.
} as const;
