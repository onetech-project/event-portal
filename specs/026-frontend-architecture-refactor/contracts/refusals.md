# Contract: Refusals That Reach the Reader

Added 2026-09-17. Governs FR-016a–d, FR-019a and FR-019b. Entities are in
[data-model.md](../data-model.md) §16–19; the reasoning is research R49–R58.

A refusal crosses four layers before anyone reads it: the API raises it, the server action
translates it, the form places it, and the lint gate keeps the next form honest. The
2026-09-17 audit found it lost at every one of them. Each section below is one layer, and
states what that layer MUST hand the next.

---

## 1. The API

### 1a. The validation field map

A `400001` refusal's `data` is **absent or a flat object of request field name → sentence**
(data-model §16).

```json
{
  "code": 400001,
  "message": "Some fields are missing or invalid.",
  "data": {
    "event_start": "Must fall within the event's own dates."
  }
}
```

- Keys are the request's JSON names. Nested: `attendees[0].email`. The one documented
  exception is `gender` for `gender_id`.
- Values are sentences for the reader. No timestamps, ids, enum spellings or fragments.
- Context — dates, balances, limits — goes in `message`, or is the frontend's to supply
  (§3c). It MUST NOT be a `data` value.
- A refusal no single field owns carries **no** `data`.

This corrects `specs/008-e2e-purchase-flow/contracts/api.md:37`, which documents the map
under a `fields` key the implementation has never sent.

### 1b. The registry

Every `Code*` constant in `backend/pkg/apperr/apperr.go` has a `case` in `Numeric`
(data-model §17). Enforced by a `go/ast` test in that package, which names each missing code.
Shared groups are permitted and documented; a fall-through to `status × 1000` is not.

| Code | Number | Raised as |
|---|---|---|
| `SLUG_NOT_UNIQUE` | **400010** | 400 |
| `ORDER_NOT_PAID` | **400011** | 400 |
| `EVENT_HAS_ORDERS` | **400008** (group) | 400 — the comment claiming 409 is corrected |
| `PACKAGE_COMPOSITION_LOCKED` | **409022** | 409 |
| `LEADERBOARD_ACCOUNT_TAKEN` | **409023** | 409 — new; replaces the borrowed `SOCIAL_PLATFORM_ALREADY_LINKED` at `event/social.go:521-524` |
| `INVALID_CREDENTIALS` | **401003** | 401 — leaves `401001` so a wrong password and an ended session can be told apart |

The object-store-off refusals at `event/assets.go:86, 115, 150`, `points/handler.go:261` and
`points/ledger.go:558` raise `OBJECTSTORE_UNAVAILABLE` (503003) instead of `CodeInternal`.

**Contract documents moved in the same change**: the registry table at
`specs/008-e2e-purchase-flow/contracts/api.md:32-50`; `EVENT_HAS_ORDERS` at
`specs/002-admin-management/contracts/api.md:44`; `ORDER_NOT_PAID` at
`specs/003-admin-ticket-validation/contracts/api.md:89` and
`specs/027-admin-document-download/contracts/api.md:66-71, 85` (which claims 400001);
`PACKAGE_COMPOSITION_LOCKED` at `specs/022-free-ticket-registration/contracts/api.md:153`;
`409008`'s mapping at `specs/024-event-social-media/contracts/api.md:91, 98, 110`. Each edit
carries a dated note rather than silently rewriting the old contract.

### 1c. The throttle refusal

Every request-rate limiter mounted through `pkg/httpx/rate_limit.go` answers a refusal with
`429001` and the message **"Too many attempts. Please wait a moment and try again."** — the
sentence booking already shows. The limiter's own "rate limit exceeded" never reaches a
response.

Thresholds, switches and the disabled pass-through are untouched (Principle IX). The staff
login lockout, the live-stream caps and the guest resend keep their own sentences.
`specs/001-guest-purchase-flow/contracts/api.md:183` and
`specs/013-booking-availability-gate/contracts/availability.md:251` quote the old text and move.

### 1d. An unparseable value names its field

A request value that fails to decode — a fee `value` of `1,5` — is refused as `400001` with
the field map `{ "value": "Enter a number, like 1.5." }`, not "Invalid request body.".
`Money.UnmarshalJSON` returns `*json.UnmarshalTypeError` so the decoder attaches the field; one
`httpx` helper converts it, used at the four fee bind sites
(`order/admin_handler.go:176, 194, 246, 272`) and the point settings bind
(`points/handler.go:496-498`). Its sentence follows the target type: "Enter a whole number."
for an integer, "Enter a number, like 1.5." otherwise. `bindBooth`
(`auth/organisation_handler.go:370-383`) decodes into a raw map first, so it names the failing
numeric key itself, with the same shape of refusal.

---

## 2. The server action

`actionFailure` (`frontend/lib/server/action-result.ts`):

| API answer | Action result |
|---|---|
| `400001` with a field map | `{ status: "error", fieldErrors, message, code, data }` — **message always carried** |
| `400001` without | `{ status: "error", message, code, data }` |
| speakable code | `{ status: "error", message: <API's words>, code, data }` |
| anything else | `{ status: "error", message: "Something went wrong. Please try again.", code, data }` |

- `mapFieldErrors` drops a value containing no letter or parsing as RFC3339 (data-model §16).
  The message survives, so nothing is lost.
- `SPEAKABLE_CODES` gains `400010`, `400011`, `409022`, `409023`, `401003`, `403001`. The
  frontend registry `lib/server/api-codes.ts` names each; the legacy `lib/api-client.ts:21-39`
  list moves with it or is removed if nothing reads it.
- `services/auth/sign-in.ts` shows `401003`'s message where it showed `401001`'s.
- `services/auth/change-password.ts` maps **only** `401003` to the current-password field.
  `401001` — the API's, or `requireAdminSession`'s own — goes through `actionFailure` and says
  the session ended.
- `services/points/visitor/change-username.ts` keeps returning `identify: true` for a missing or
  refused visitor token; §3 says who reads it.

---

## 3. The form

> **Amended 2026-09-24 (FR-016b).** What the form cannot place is TOASTED, not rendered in an
> alert inside it: every in-form alert was a layout shift. `FormErrorAlert` is deleted,
> `useFormErrors` raises the toast itself from `apply`, and `unplaced` is no longer returned.
> The display rule, the split and the gate are unchanged. Sections below are updated in place.

### 3a. The shared piece

```ts
// lib/form-errors.ts — pure, client-safe
export type Refusal = Pick<ActionResult<Record<string, unknown>>, "status" | "fieldErrors" | "message" | "code">;
export function splitFormErrors<N extends string>(
  result: Refusal | null,
  rendered: readonly N[],            // exact, or path prefix
): { placed: Partial<Record<N, string>>; unplaced: readonly string[] };

// hooks/useFormErrors.ts
export function useFormErrors<N extends string>(options: {
  rendered: readonly N[];
  place?: (name: N, message: string) => void;   // e.g. RHF setError
  title?: string;                               // names what failed: "Sale not recorded"
}): {
  apply(result: Refusal): void;      // places, and TOASTS the unplaced sentences
  clear(): void;                     // forgets the refusal and dismisses its toast
  placed: Partial<Record<N, string>>;
};

// lib/client/toast-refusal.ts
export function toastRefusal(
  sentences: readonly string[],
  options?: { id?: string | number; title?: string },
): string | number | null;
```

Signatures are the contract; bodies are the implementation's. The toast's title is the first
unplaced sentence (the message, when shown) and its description the rest; with a `title`, every
sentence is the description. One toast id per hook, so a second refusal REPLACES the first.

**Display rule** (data-model §18): unplaced errors always; the message when anything is
unplaced or nothing was placed. **An identical sentence is shown once** — several API sites
repeat the field sentence as the message (`points/ranking.go:489-494`), and the toast must not
print it twice.

**Placement**: a toast (amended 2026-09-24; it was an alert **inside** the open form or
dialog). A form MUST NOT pass a refusal to its parent to render — the `onFailed` props on the
tenant, booth, edit-user and delete-user dialogs stay removed for failures (a success callback
is unaffected). A success confirmation is a toast as well.

**Hosts**: `hooks/useAction.ts` derives its `error` from `splitFormErrors(result, [])`, and
`hooks/useBlockAction.ts` toasts the same split, so non-form writes and content-block cards
obey the same rule without importing the hook.

### 3b. Per-surface obligations

| Surface | Obligation |
|---|---|
| Create-user wizard | Passes the current step's names; a placed error on an earlier step moves the wizard back to that step |
| Point settings form | `rendered` is its dotted API paths (`tenant_rule.multiply.amount`); what it cannot place is toasted, which is on screen wherever the Apply bar is (it rendered at the top of the form and beside the Apply bar until 2026-09-24) |
| Free registration form | Places `name`, `email`, `phone`, `dob`, `gender` on its holder fields |
| Visitor holder forms | Keep reading `data` for `attendees[n].x`; `attendees` and `attendees[i].id` refusals, which no input carries, are toasted |
| Change-username dialog | `onIdentify` prop; on `identify: true` the page closes the dialog and opens identification |
| Social links card | Maps `409023` to its own copy; `409008` unchanged |
| Operator scan pages (gate keeper, till, booth) | One mapping in `lib/server/scan-refusal.ts`: `404001` → not recognised; `401001` → a new `signed_out` refusal worded on the workspace home ("Your session has ended, so nothing was checked. Sign out and sign in again to keep scanning."); the leaderboard-window and not-admitted refusals unchanged; anything else rethrown to an `error.tsx` added to each operator route group. *(Amended at implementation, 2026-09-17: `401001` was planned as a redirect to the sign-in screen, but the browser still holds the session cookie and the gatekeeper sends anyone holding one away from sign-in, so the redirect would loop. A GET route clearing the cookie was rejected as a sign-out anyone could link to.)* |

### 3c. The ticket window (FR-016d)

`ticket-form-dialog.tsx` renders, under "Event Start - End" or "Sales Start - End":

> Must fall within the event: 01/09/2026, 09.23 — 24/09/2026, 09.23

- Trigger: a placed error on `eventStart`, `eventEnd` or `salesEnd` **and** the form's own
  values outside the event it holds. Otherwise the API's sentence (data-model §19).
- Dates: the event's, formatted as the range control formats a value, joined with `" — "`.
- The admission range passes `min`/`max` as `YYYY-MM-DDTHH:mm`; the sales range passes `max`
  as one. Every other date picker is unchanged.

---

## 4. The gate

Rule `contract/form-errors-shared` in `frontend/eslint-rules/`, registered beside the existing
six in `eslint.config.mjs`, `error` severity, **no baseline** — every violator is migrated in
the change that turns it on.

| Condition | Refused |
|---|---|
| **A** | A `fieldErrors` member read or destructure anywhere except the shared piece, `lib/server/**`, `services/**`, `lib/action-state.ts` and tests. *Not* extended to `API_CODES.validation`: `app/api/availability/route.ts:22` and `lib/ticket/availability.ts:135` use it legitimately and are not forms; the holder form that reads `data` directly (`visitor-form.tsx:142`) is caught by B |
| **B** | In a `"use client"` module, a call to a value imported from `@/services/**` whose result is used, in a module that imports none of `@/hooks/useFormErrors`, `@/lib/form-errors` (for surfaces that report by toast rather than inline) or a declared host (`useAction`, `useBlockAction` — listed in the rule's options) |

"Used" excludes a bare expression statement and `.bind(...)`. Type-only imports never match.
The three logout shells and `leaderboard-experience.tsx` match neither condition by
construction, so they need no exemption entry.

**Verification**: a test beside the rule runs it through ESLint's `Linter` API against inline
fixtures — one refused per condition, one accepted per exclusion — and is shown failing with
the rule's check removed. Whether `RuleTester` runs under `bun test` is unverified; `Linter`
does not depend on a test framework, so it is the fallback the test is written against.

---

## 5. What this contract does not cover

- Codes raised with a status their number disagrees with (research R50) — none silent.
- `DATABASE_UNAVAILABLE` and `CACHE_UNAVAILABLE`, string literals on operational endpoints.
- The three defects recorded in the specification's Out of Scope, and the date-of-birth
  "today" disagreement (research R58).
- Wording of refusals that already reach the reader correctly.
