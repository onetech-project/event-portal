// Package apperr defines the single structured error type every domain returns to
// its HTTP handler, plus the machine-readable error codes the API contracts in
// specs/*/contracts/api.md promise to clients.
package apperr

import (
	"fmt"
	"net/http"
)

// Machine-readable error codes. These strings are part of the public API contract —
// clients branch on them, so they must not be renamed casually.
const (
	// Guest purchase flow (specs/001).
	CodeValidation              = "VALIDATION_ERROR"
	CodeInsufficientQuota       = "INSUFFICIENT_QUOTA"
	CodeAttendeeCountMismatch   = "ATTENDEE_COUNT_MISMATCH"
	CodeTicketTypeNotOnSale     = "TICKET_TYPE_NOT_ON_SALE"
	CodeTicketTypeNotFound      = "TICKET_TYPE_NOT_FOUND"
	CodeEventNotFound           = "EVENT_NOT_FOUND"
	CodePaymentInitiationFailed = "PAYMENT_INITIATION_FAILED"
	// CodePaymentSessionDuplicate reports that the gateway had already issued a
	// code for this order's reference and will not issue another.
	//
	// It is separate from CodePaymentInitiationFailed because the guest's
	// instruction differs: a generic failure is worth retrying, this one never is.
	// No call returns an existing code, so the order can never be paid — its seats
	// are released and the guest must start again (FR-007d, FR-007e).
	CodePaymentSessionDuplicate = "PAYMENT_SESSION_DUPLICATE"
	CodeTicketNotFound          = "TICKET_NOT_FOUND"
	// CodeTicketNotAdmitted reports a ticket that is real, at the right event,
	// and has not been through the gate.
	//
	// Separate from CodeTicketNotFound because the two are different facts and
	// lead to different actions: an unrecognised code is someone else's ticket
	// or a typo, while this one is a visitor standing at the till who needs to
	// be sent to the entrance. Answering both "not recognised" would send a
	// paying customer away (spec 027, FR-170).
	CodeTicketNotAdmitted = "TICKET_NOT_ADMITTED"
	// CodeSaleAlreadyVoided reports a tenant sale an admin is voiding for the
	// second time.
	//
	// Separate from a not-found for the same reason as above: they lead to
	// different actions. "No such sale" sends an admin looking; "already voided"
	// tells them their first click worked and the points are already back. A
	// void is not idempotent in effect -- applying it twice would deduct twice
	// what the sale ever awarded -- so the refusal has to be legible
	// (spec 027, FR-184).
	CodeSaleAlreadyVoided = "SALE_ALREADY_VOIDED"
	// CodeAwardAlreadyReversed reports a booth award an admin is removing for the
	// second time (spec 027, FR-186).
	//
	// The booth twin of CodeSaleAlreadyVoided, and it exists for the same reason:
	// removing twice would deduct twice what the award ever granted, so the
	// refusal has to say which of the two things happened. What differs is where
	// the refusal COMES FROM. A sale is a row and its second void is caught by a
	// lock and a flag; a booth award is a ledger entry that cannot be stamped, so
	// this code is raised when the compensating INSERT violates the partial
	// unique index on `reverses_ledger_entry_id`. The database decides; this
	// names what it decided.
	CodeAwardAlreadyReversed = "AWARD_ALREADY_REVERSED"
	// CodeLeaderboardNotOpen and CodeLeaderboardClosed report a till sale or a
	// booth award attempted outside the event's leaderboard window (spec 028
	// FR-275).
	//
	// Two codes rather than one, because the operator's next sentence differs:
	// "points open at nine" and "points have closed for today" are different
	// things to tell a visitor. Both carry the window in the envelope's `data`,
	// so a surface names the window without parsing a message. Separate from
	// CodeTicketNotAdmitted because the fix is not the visitor's: nobody can earn,
	// whatever they hold.
	CodeLeaderboardNotOpen = "LEADERBOARD_NOT_OPEN"
	CodeLeaderboardClosed  = "LEADERBOARD_CLOSED"
	CodeRateLimited        = "RATE_LIMITED"
	// CodeInvalidSignature reports a notification this system could not
	// authenticate. Under the Manjo contract that means a missing or wrong bearer
	// token; the code keeps its name because clients branch on it.
	CodeInvalidSignature = "INVALID_SIGNATURE"

	// CodeTicketsUnavailable reports a redelivered notification that could not
	// settle its order because the ticket type no longer covers the order's hold.
	//
	// It is the only code in this registry whose HTTP status is a success. FR-019c
	// requires it: a non-200 would spend the gateway's three retries on an attempt
	// guaranteed to fail identically, and the notification would be lost at the end
	// of it. The status line therefore cannot carry the refusal, so the envelope's
	// numeric sub-code does (FR-019e) — see Numeric.
	CodeTicketsUnavailable = "TICKETS_UNAVAILABLE"

	// The rest of the 200 band: notifications this system recorded but
	// deliberately did not act on, each answered 200 because a retry cannot change
	// any of them (FR-012c). They carry a code rather than a bare success so the
	// caller learns what the operator already learns from the signal (FR-012g).
	CodeNotificationOrderUnknown   = "NOTIFICATION_ORDER_UNKNOWN"
	CodeNotificationNotDeposit     = "NOTIFICATION_NOT_DEPOSIT"
	CodeNotificationStatusUnknown  = "NOTIFICATION_STATUS_UNKNOWN"
	CodeNotificationContradiction  = "NOTIFICATION_CONTRADICTS_PAID"
	CodeNotificationOrderCancelled = "NOTIFICATION_ORDER_CANCELLED"

	// Admin management (specs/002).
	CodeInvalidCredentials  = "INVALID_CREDENTIALS"
	CodeUnauthorized        = "UNAUTHORIZED"
	CodeSlugNotUnique       = "SLUG_NOT_UNIQUE"
	CodeInvalidDateRange    = "INVALID_DATE_RANGE"
	CodeEventHasOrders      = "EVENT_HAS_ORDERS"
	CodeTicketTypeHasOrders = "TICKET_TYPE_HAS_ORDERS"

	// Admin ticket validation (specs/003).
	CodeAlreadyUsed   = "ALREADY_USED"
	CodeOrderNotPaid  = "ORDER_NOT_PAID"
	CodeOrderNotFound = "ORDER_NOT_FOUND"

	// Ticket package bundles (specs/005).
	CodePackageNotFound          = "PACKAGE_NOT_FOUND"
	CodePackageNotOnSale         = "PACKAGE_NOT_ON_SALE"
	CodePackageUnavailable       = "PACKAGE_UNAVAILABLE"
	CodePackageHasOrders         = "PACKAGE_HAS_ORDERS"
	CodePackageCompositionLocked = "PACKAGE_COMPOSITION_LOCKED"

	// End-to-end purchase flow (specs/008).
	CodeTermsMissing          = "TERMS_MISSING"
	CodeTermsChanged          = "TERMS_CHANGED"
	CodeTermsNotAccepted      = "TERMS_NOT_ACCEPTED"
	CodeTermsNotRecorded      = "TERMS_NOT_RECORDED"
	CodePaymentAlreadyStarted = "PAYMENT_ALREADY_STARTED"

	// 409007 is RETIRED, not reassigned. It belonged to EMAIL_ALREADY_REGISTERED,
	// the spec 022 duplicate-address refusal, which FR-023 removed — an address may
	// now register as many times as remaining quota allows. The number is left
	// unused deliberately: a client or e2e fixture still keyed on it should get no
	// match rather than silently start matching some unrelated conflict.
	CodePaymentNotStarted = "PAYMENT_NOT_STARTED"
	CodeOrderExpired      = "ORDER_EXPIRED"
	CodeUnknownIcon       = "UNKNOWN_ICON"

	// Spec 024 (event social media). Every one of these is registered in Numeric
	// below as well as declared here — the switch is explicit and its default is
	// status*1000, so a code declared but not registered renders 400000/409000
	// and silently loses the sub-code the contract promises. CodeSlugNotUnique was
	// the standing example of that mistake until spec 026 registered it, and
	// TestEveryDeclaredCodeIsRegistered now refuses the next one.
	CodeInvalidSocialURL        = "INVALID_SOCIAL_URL"
	CodeUnknownSocialPlatform   = "UNKNOWN_SOCIAL_PLATFORM"
	CodeSocialPlatformLinked    = "SOCIAL_PLATFORM_ALREADY_LINKED"
	CodeSocialPlatformNameTaken = "SOCIAL_PLATFORM_NAME_TAKEN"
	// CodeLeaderboardAccountTaken reports a second social link claiming the
	// leaderboard place an event allows only one of (spec 029, raised in
	// event/social.go). Its own code since spec 026 FR-019b: it borrowed
	// CodeSocialPlatformLinked, and a client branching on that number named the
	// platform as the problem when the leaderboard place was.
	CodeLeaderboardAccountTaken = "LEADERBOARD_ACCOUNT_TAKEN"

	// Spec 026 (admin document download). A registration has no receipt at all
	// (spec 022 FR-036) — there was no payment to prove — so asking for one is a
	// bad request about a real order, distinct from ORDER_NOT_FOUND. It has its
	// own code because the admin console shows a different control for it rather
	// than an error, and a generic VALIDATION_ERROR could not drive that.
	// Registered in Numeric below as well as here.
	CodeRegistrationHasNoReceipt = "REGISTRATION_HAS_NO_RECEIPT"
	// Spec 027 (event-scoped RBAC). Both are registered in Numeric below —
	// see the spec 024 note above for why declaring without registering is a
	// silent bug rather than a cosmetic one.
	//
	// CodeForbidden is deliberately ONE code for two situations: an actor
	// reaching something it may not, and an actor reaching something that does
	// not exist. Splitting them would turn a 403 into an existence oracle, and
	// FR-029 requires the two be indistinguishable.
	CodeForbidden = "FORBIDDEN"
	// CodeAwardLimitReached is a 409 and NOT a 404 or a 403: the ticket is
	// valid, the operator is entitled, and the booth's allowance for this
	// particular ticket is simply spent (FR-100). An operator told "invalid
	// ticket" would send a legitimate visitor away.
	CodeAwardLimitReached = "AWARD_LIMIT_REACHED"
	// CodeAuthUnavailable is a 503, never a 401: the resolver did not say the
	// request was bad, it said nothing at all, and reporting silence as a
	// credential failure would send an operator to reset a password that works.
	CodeAuthUnavailable = "AUTH_UNAVAILABLE"

	// Spec 029 (visitor leaderboard and story mission). Every one is registered
	// in Numeric below: each refusal's value is the sentence it carries, and the
	// frontend shows an API message only for a code it knows.
	//
	// CodeVisitorNotRegistered answers "no live ticket holds this email at this
	// event" — and only that, whether or not the address exists elsewhere
	// (FR-017). CodeVisitorTokenInvalid is a missing, expired, tampered or
	// other-event visitor token. Neither is described as authentication: the
	// visitor identity is an assertion (Principle XII).
	CodeVisitorNotRegistered      = "VISITOR_NOT_REGISTERED"
	CodeVisitorTokenInvalid       = "VISITOR_TOKEN_INVALID"
	CodeVisitorSurfaceUnavailable = "VISITOR_SURFACE_UNAVAILABLE"
	CodeUsernameTaken             = "USERNAME_TAKEN"
	CodeStorySubmissionsOff       = "STORY_SUBMISSIONS_OFF"
	CodeStoryDailyLimitReached    = "STORY_DAILY_LIMIT_REACHED"
	CodeStoryAlreadySubmitted     = "STORY_ALREADY_SUBMITTED"
	CodeStoryProofMissing         = "STORY_PROOF_MISSING"
	CodeSubmissionAlreadyReversed = "SUBMISSION_ALREADY_REVERSED"
	// CodeObjectStoreUnavailable is a 503: the store is off or unreachable, so
	// an upload cannot start. Its own code so a visitor surface can say "try
	// again in a few minutes" rather than "something went wrong" (spec 029
	// FR-054).
	CodeObjectStoreUnavailable = "OBJECTSTORE_UNAVAILABLE"

	// Transport-level fallbacks used by the shared HTTP error handler.
	CodeNotFound = "NOT_FOUND"
	CodeInternal = "INTERNAL_ERROR"
)

// numericGroups is the numeric registry: NUMBER first, then every code that
// renders as it.
//
// ─────────────────────────────────────────────────────────────────────────────
// KEYED BY NUMBER, NOT BY CODE, AND THAT IS THE POINT.
//
// This was a ~185-line switch, and its comments were a running record of one
// failure mode: numbers assigned by hand, next to the code that needed one,
// with no way to see what was already taken. "400007, not 400004: that number
// belongs to CodeUnknownIcon above" and "400009, not 400008: that number is
// shared by the two HasOrders codes below" are both notes someone had to write
// after reading the whole switch to avoid a collision.
//
// Keyed this way, a number appears EXACTLY ONCE. Codes that deliberately share
// one — and several do — sit together under it, so sharing is a visible
// decision rather than something to reconstruct by scanning. A code listed
// under two numbers is now impossible to miss: `numericByCode` panics at
// package initialisation rather than silently honouring whichever came first.
//
// It is NOT a map[string]int for that reason. Code-keyed, duplicate NUMBERS are
// legal to the compiler and invisible to a reader, which is the exact hazard
// the old comments were hand-managing.
// ─────────────────────────────────────────────────────────────────────────────
var numericGroups = map[int][]string{
	// --- 200: outcomes that must not be retried ---------------------------
	//
	// Registering each is load-bearing rather than tidy. The fallback below is
	// status*1000, so an unregistered code on a 200 renders 200000 —
	// byte-identical to httpx.SuccessCode. It would then announce itself as a
	// success, and no test asserting on the status line would catch it, because
	// 200 is correct in every one of these cases by design (FR-019e, FR-012g).
	200001: {CodeTicketsUnavailable},
	200002: {CodeNotificationOrderUnknown},
	200003: {CodeNotificationNotDeposit},
	200004: {CodeNotificationStatusUnknown},
	200005: {CodeNotificationContradiction},
	200006: {CodeNotificationOrderCancelled},

	// --- 400 ---------------------------------------------------------------
	400001: {
		CodeValidation, CodeAttendeeCountMismatch, CodeInvalidDateRange,
		CodeTicketTypeNotOnSale, CodePackageNotOnSale, CodePackageUnavailable,
	},
	400002: {CodeInsufficientQuota},
	400003: {CodeTermsNotAccepted},
	400004: {CodeUnknownIcon},
	400005: {CodeInvalidSocialURL},
	400006: {CodeUnknownSocialPlatform},
	400007: {CodeRegistrationHasNoReceipt},
	// "SOMETHING ALREADY DEPENDS ON THIS", AND THE MESSAGE IS WORTH READING.
	//
	// These fell back to 400000 until 2026-09-12, and that number is not on the
	// console's speakable list — so a refusal explaining exactly what blocks the
	// delete arrived as "Something went wrong. Please try again."
	//
	// FR-019 asks for the API's own sentence precisely here: it is the
	// difference between an organiser understanding they are being protected and
	// concluding the button is broken.
	//
	// `CodeEventHasOrders` joined on 2026-09-17 (spec 026 FR-019a). An earlier
	// comment excluded it as "raised as a 409", which was never true: both raise
	// sites are BadRequests (event/admin_service.go), and the admin handler test
	// and the acceptance suite pin the 400. Believing the comment, nobody
	// registered it, so it rendered 400000.
	400008: {CodeTicketTypeHasOrders, CodePackageHasOrders, CodeEventHasOrders},
	400009: {CodeStoryProofMissing},
	// 400010 and 400011 (spec 026 FR-019a). Both were declared and never
	// registered, so both rendered 400000 — TestEveryDeclaredCodeIsRegistered
	// now refuses that.
	400010: {CodeSlugNotUnique},
	400011: {CodeOrderNotPaid},

	// --- 401 ---------------------------------------------------------------
	401001: {CodeUnauthorized, CodeInvalidSignature},
	401002: {CodeVisitorTokenInvalid},
	// OUT of the 401001 group (spec 026 FR-019b). A wrong password and an ended
	// session shared a number, so the change-password form could not tell them
	// apart and told an admin whose session had been ended elsewhere that the
	// password they typed correctly was wrong. The status stays 401, so the
	// sign-in lockout, which counts 401s, is unaffected.
	401003: {CodeInvalidCredentials},

	// --- 403 / 404 ---------------------------------------------------------
	403001: {CodeForbidden},
	404001: {
		CodeNotFound, CodeEventNotFound, CodeTicketTypeNotFound,
		CodeTicketNotFound, CodeOrderNotFound, CodePackageNotFound,
	},
	// 404002 is NOT here: it is TERMS_MISSING's answer on a read, and
	// TERMS_MISSING is the one status-dependent code. `Numeric` overrides it.
	404003: {CodeVisitorNotRegistered},

	// --- 409 ---------------------------------------------------------------
	//
	// The through-line for most of these: the refusal's whole value is the
	// SENTENCE it carries, and the frontend renders an API message only for a
	// code it knows. Unregistered, each would render 409000 and the operator
	// would be told "Something went wrong" instead of what to do next.
	409001: {CodeTermsMissing}, // 404002 on a read — see Numeric.
	409002: {CodeTermsChanged},
	409003: {CodeTermsNotRecorded},
	409004: {CodePaymentAlreadyStarted},
	409005: {CodePaymentNotStarted},
	// A duplicate reference is a conflict, not a gateway fault: the gateway
	// answered correctly and the answer is final.
	409006: {CodePaymentSessionDuplicate},
	// 409007 is retired and must stay unclaimed.
	409008: {CodeSocialPlatformLinked},
	409009: {CodeSocialPlatformNameTaken},
	// The ticket is fine and the operator is fine; only this booth's allowance
	// for this ticket is spent, which is a conflict and nothing else.
	409010: {CodeAwardLimitReached},
	// Spec 027 FR-143 gives this refusal a MESSAGE the gate keeper has to read
	// ("already used, at <time>").
	409011: {CodeAlreadyUsed},
	// "this ticket has not been scanned at the entrance yet" — unregistered, the
	// cashier would be told "Something went wrong", which does not tell them to
	// send the visitor to the gate.
	409012: {CodeTicketNotAdmitted},
	// "already voided, its points were reversed then" — otherwise an admin is
	// left unsure whether the first void landed.
	409013: {CodeSaleAlreadyVoided},
	// "already removed, its points were deducted then" — otherwise an admin is
	// left unsure whether the first removal landed, and tempted to press again.
	409014: {CodeAwardAlreadyReversed},
	// Spec 028 FR-275: the frontend maps each to its own refusal on the scanner;
	// unregistered, a till outside the window would read as an unknown conflict.
	409015: {CodeLeaderboardNotOpen},
	409016: {CodeLeaderboardClosed},
	// Spec 029. Each refusal's sentence is what the visitor or the admin acts on.
	409017: {CodeUsernameTaken},
	409018: {CodeStorySubmissionsOff},
	409019: {CodeStoryDailyLimitReached},
	409020: {CodeStoryAlreadySubmitted},
	409021: {CodeSubmissionAlreadyReversed},
	// Spec 026 FR-019a: declared and never registered, so the refusal naming the
	// package that holds a ticket type rendered 409000.
	409022: {CodePackageCompositionLocked},
	// Spec 026 FR-019b. The leaderboard-account refusal borrowed
	// CodeSocialPlatformLinked, and the console maps that number to "already has
	// a link for that platform" — naming the wrong reason.
	409023: {CodeLeaderboardAccountTaken},

	// --- 410 / 429 / 5xx ---------------------------------------------------
	410001: {CodeOrderExpired},
	429001: {CodeRateLimited},
	500000: {CodeInternal},
	502001: {CodePaymentInitiationFailed},
	503001: {CodeAuthUnavailable},
	503002: {CodeVisitorSurfaceUnavailable},
	503003: {CodeObjectStoreUnavailable},
}

// numericByCode inverts numericGroups once, at package initialisation.
//
// The panic is deliberate and is the whole reason the registry is number-keyed.
// A code listed under two numbers is a contradiction with no correct answer, and
// a map build that quietly kept the last one would render refusals under a
// number the contract does not promise — invisibly, and only for that code.
// Failing to start is the legible outcome.
var numericByCode = func() map[string]int {
	out := make(map[string]int, 64)
	for number, codes := range numericGroups {
		for _, code := range codes {
			if existing, duplicate := out[code]; duplicate {
				panic(fmt.Sprintf(
					"apperr: code %q is registered under both %d and %d", code, existing, number))
			}
			out[code] = number
		}
	}
	return out
}()

// Numeric maps a (status, string code) pair onto the numeric registry the 008
// contract promises: HTTP status × 1000 + sub-code. Codes outside the registry
// fall back to status × 1000, which stays inside the scheme without inventing
// unregistered sub-codes.
func Numeric(status int, code string) int {
	// TERMS_MISSING is the ONE status-dependent code, by design: 404002 when
	// reading absent terms, 409001 (its registry entry) when a booking is
	// refused over them.
	if code == CodeTermsMissing && status == http.StatusNotFound {
		return 404002
	}
	if number, ok := numericByCode[code]; ok {
		return number
	}
	return status * 1000
}

// Error is a domain error carrying everything the HTTP layer needs to render a
// response without re-deriving it from the error text.
type Error struct {
	// HTTPStatus is the status the handler should emit.
	HTTPStatus int
	// Code is the stable, machine-readable identifier clients branch on. It is
	// mapped to the numeric envelope code via Numeric at render time.
	Code string
	// Message is the human-readable explanation shown to the caller.
	Message string
	// Data is optional client-facing detail carried in the envelope's data
	// field: a validation field map, or the current QR payload on
	// PAYMENT_ALREADY_STARTED. Nil for most errors.
	Data any
	// Err is the underlying cause, kept for logging and errors.Is/As. It is never
	// serialized — internal detail must not leak to clients.
	Err error
}

// Body is the exact JSON shape returned for any error response — the same
// {code, message, data} envelope successes use (clarification 2026-08-05).
type Body struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data"`
}

func (e *Error) Error() string {
	if e.Err != nil {
		return fmt.Sprintf("%s: %s: %v", e.Code, e.Message, e.Err)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

// Unwrap exposes the cause so errors.Is/errors.As traverse into it.
func (e *Error) Unwrap() error { return e.Err }

// Response renders the client-facing body, deliberately omitting the cause.
func (e *Error) Response() Body {
	return Body{Code: Numeric(e.HTTPStatus, e.Code), Message: e.Message, Data: e.Data}
}

// WithData returns a copy of the error carrying client-facing detail in the
// envelope's data field.
func (e *Error) WithData(data any) *Error {
	clone := *e
	clone.Data = data
	return &clone
}

// New builds an Error with no underlying cause.
func New(status int, code, message string) *Error {
	return &Error{HTTPStatus: status, Code: code, Message: message}
}

// Wrap builds an Error that keeps err as its cause.
func Wrap(err error, status int, code, message string) *Error {
	return &Error{HTTPStatus: status, Code: code, Message: message, Err: err}
}

func BadRequest(code, message string) *Error {
	return New(http.StatusBadRequest, code, message)
}

func Unauthorized(code, message string) *Error {
	return New(http.StatusUnauthorized, code, message)
}

func NotFound(code, message string) *Error {
	return New(http.StatusNotFound, code, message)
}

func Conflict(code, message string) *Error {
	return New(http.StatusConflict, code, message)
}

func Internal(code, message string) *Error {
	return New(http.StatusInternalServerError, code, message)
}

func BadGateway(code, message string) *Error {
	return New(http.StatusBadGateway, code, message)
}
