# `store/` — shared client state

**This directory is empty, and that is the finding rather than an omission.**

It exists to answer a question a contributor will eventually ask — *where does shared
client state go?* — before they answer it themselves by putting the state somewhere worse.
A rule needs somewhere to point; it does not need a payload.

No state-management library is installed. Adding one to hold nothing would put a
dependency in every visitor's bundle and spend a Constitution amendment against a need
that has not appeared (frontend-architecture-refactor FR-032).

## The admission test

State belongs here only if it is **genuinely shared**:

- read or written by components that do **not** share a parent, **or**
- required to survive a navigation,

**and** it is not derivable from the URL or from server-rendered props. A second copy of
something the URL or the server already knows can disagree with the first, and then two
parts of one screen tell the guest different things.

Two exclusions are absolute:

- **State local to one component stays in that component.** One or two prop hops is not a
  reason to reach for a store.
- **The admin session credential never goes here.** It lives in an HttpOnly cookie that
  page script cannot read (FR-006, FR-032b). Putting a copy in the store would hand it
  back to the scripts the cookie exists to keep it from.

## What was tested against it

Recorded so the decision is not re-litigated from scratch, and so the next person can see
what was examined rather than only what was concluded (FR-032c):

| Candidate | Verdict |
|---|---|
| Booking stage | Derived from the URL. Its own notes record the hardcoded version as the bug it exists to prevent — a store copy would be a regression, not a refactor. |
| Order step routing | Derived from the server's order status and payment state. A copy creates a second opinion about whether an order is paid. |
| Admin list filters | Belong in URL search parameters, which is also what lets those pages be server components (FR-032d). |
| Dialog and editor state | Local to a single parent. |
| Admin session | A cookie, and excluded outright. |
| Guest ticket selection | The only arguable one. It spans two prop hops inside one route and is **designed** to die on navigation — its identifiers reference live inventory, so outliving the page would be a defect. |

Nothing survived.

## If something does survive it later

Put it here, and a library MAY then be adopted under the conditions the Constitution
records (FR-042). Until then, this directory holds nothing but this file.
