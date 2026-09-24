<!--
Sync Impact Report
Version change: 10.0.0 -> 11.0.0 (MAJOR - an admission is withdrawn. Technology Stack's
public-read prefix for brand assets, admitted by 6.11.0, is no longer permitted: a bucket
carrying that grant was compliant under 10.0.0 and is non-compliant under 11.0.0. Behaviour the
previous version permitted is now forbidden. The two principle changes that travel with it are
admissions and would be MINOR on their own; the withdrawal sets the level.)

Trigger: 2026-09-24, specification 032 (a private object store, every image read through a
signed link). The feature removes the bucket's anonymous grant, signs every browser read, and
reuses a brand link so a browser can cache the image. The spec records this amendment under
Governance Amendments, and its plan's Constitution Check passes only on condition that it lands
in the same change, the C1 and M5 clauses included.

Modified sections:
- Technology Stack Requirements, "Object storage, admitted narrowly" - brand assets stay the
  second admitted purpose; the public-read prefix is WITHDRAWN. No folder is public, the bucket
  grants no anonymous access of any kind, and every browser read of any object goes through a
  server-minted, time-limited signed link. Pinned content type and unguessable keys stay as
  MUSTs, and the text says neither is load-bearing for brand safety any more. Rationale: the
  6.11.0 report called "prefix-scoped, read-only, no-list" the whole of the safety argument, and
  a policy that opens one prefix is one mistaken edit from opening every payment proof. A bucket
  with no grant has no such argument to keep true.
- Principle VII, cacheable-surfaces bullet - the SIGNED BRAND-IMAGE LINK (`brand_links`) is
  admitted as a third further surface, placed after the session record. It is the second
  single-record surface, and the first whose entry stops being correct by time alone, when its
  signature expires, with no write to invalidate on; both facts are stated plainly. Bounded by
  MUSTs: keyed by object key; correctness is a read-time expiry check (served only with at least
  the minimum remaining life left, a stale entry replaced rather than served, the TTL evicting
  only); never invalidated, because keys are unique per upload; derived and flush-safe; fails
  open; killable; never used inside a transaction; evidence links excluded by name. It also
  states (analysis C1) that the value, `{url, expires_at}`, is shared-infrastructure data rather
  than a domain DTO, and that the DTO rule's purpose, keeping the storage schema out of the
  cache, still holds. Rationale: a signed link embeds the moment it was signed, so without reuse
  every page view downloads every image again and spec 031's long browser cache lifetime on
  brand objects stops working.
- Principle X, first bullet - the per-operation credential clause now separates two kinds
  (analysis M5). An upload credential is bound to one object key, one content type and one
  maximum size; a read credential to one object key, `GET` only, and a time limit. It then
  admits one exception to "per operation": a read credential for a BRAND object MAY be served
  to many viewers for up to its reuse window, never beyond 7 days. Evidence stays minted per
  operation.
  Rationale: content type and size bound what an upload may write, and a read has nothing to
  bound there, so read literally the old clause failed every existing proof link. A link reused
  across viewers is not per-operation, and the old clause admitted no exception.

Removed sections: none.

Checked and deliberately UNCHANGED, so the amendment is not read wider than it is:
- Evidence. Proof and story links are still signed per read, for the staff member who asked,
  and are never cached or reused (spec 028 FR-094).
- Upload credentials. The signed POST keeps its pinned key, content type and size range; the M5
  split names what it already did.
- Server-side reads. The ticket email, the e-ticket PDF and upload verification read with the
  application's own store credentials. Principle X governs the browser, not the API.
- The guest rule. A guest-facing page still MUST NOT fail without the store, and the purchase
  journey still MUST complete with it disabled.
- Principle VII's other surfaces. Single-record detail reads stay barred; which object is an
  event's current brand asset stays an uncached PostgreSQL read (spec 031 FR-003); every other
  surface is still invalidated on commit.
- QR images and `tickets.qr_code_url`, `events.banner_url` as a fallback, and "no CDN".

Governance propagation, per the Governance section's sync requirement:
- PRD.md - the object-storage scope paragraph drops "public-read prefix" and its four-MUST
  sentence. It states that no folder is public, that every image a browser shows is a signed
  link valid for 7 days and reused for 6, that uploaded banners reach the guest listing, detail
  page and venue card, and that files live under `tenant/`, `visitor/` and `event/`, each with
  one date folder.
- ARCHITECTURE.md - the `brand_links` cache surface; the one signing point,
  `objectstore.BrandLinks`, reached through `event.Service.BrandAssetURL`; the
  `BrandAssets.CurrentMany` port; the folder layout; the `cmd/objectmove` command.
- SCHEMA.md - comments only: the two comments describing the key layout move to the new folder
  layout. There is no migration, so no DDL changes, on the standing rule that SCHEMA.md moves
  with the migration that realises a change.
- Also amended in the same change, because each states the withdrawn rule as binding: spec 028
  FR-061, and spec 031 FR-001, FR-018 (withdrawn) and SC-007.

Cost recorded rather than elided. A brand link is a bearer credential for up to 7 days: whoever
copies one keeps the image for the rest of that week, and nothing the application does ends it
early. That is accepted only because brand images are public by intent, and it is why the
exception is fenced to brand objects by name. And the amendment is realised by an operator, not
by a merge: the code ships first and the grant is revoked afterwards (spec 032 FR-022, FR-024),
so each deployment stays non-compliant until its grant is revoked.

Two failure modes this amendment creates, named so they are not discovered:
1. A link read without the check. Principle VII now holds an entry whose correctness rests on a
   check every READER performs, not on a write every writer makes. A code path that reads the
   entry and skips the minimum-life check serves a link that can expire on an open page, and
   nothing structural stops it.
2. A link carried inside another cached payload. A signed link stored in a cached event list
   would expire on the list's schedule, out of reach of the read-time check. The closed-surface
   rule already forbids it, since only this surface is admitted to hold a link, and spec 032
   FR-015 says so directly.
-->

<!--
Sync Impact Report
Version change: 9.0.0 -> 10.0.0 (MAJOR - an existing NON-NEGOTIABLE principle's rule is
redefined in a backward-incompatible direction. Principle XIII's "a valid, unexpired,
correctly-signed token whose session was revoked MUST be refused" no longer holds without
qualification: one carrier may now be accepted on its signature alone, so a revoked staff
member keeps API access until it expires. Behaviour the previous version forbade outright is
now permitted. Same shape as 8.1.0 -> 9.0.0, versioned the same way.)

Trigger: 2026-09-18, specification 030's clarification session. The staff session model becomes
Better Auth's — a sliding session with two carriers — and the second carrier is a stateless JWT
for API consumers, accepted without a session read. Spec 030 records the amendment as BLOCKING:
no implementation of its FR-009a may merge until this landed.

Modified sections:
- Principle XIII, third bullet - "a token that names a session" becomes "a credential that NAMES
  a session", and the rule is stated for the session-resolved path, with every browser-facing
  credential explicitly of that kind.
- Principle XIII, NEW bullet - one stateless carrier admitted, fenced by seven MUSTs: never the
  browser's credential; minted only against a live session; never self-renewing; a short
  lifetime that MUST be deployment configuration and is the only bound; no wider authority than
  its session; the window documented where the setting lives; no denylist. It also records what
  is given up and the condition that voids the clause.
- Principle XIII, Rationale - "a token trusted on its signature" moves from the list of ways the
  guarantee is silently lost to a named, limited exception.

Removed sections: none.

Checked and deliberately UNCHANGED, so the amendment is not read wider than it is:
- The single-mechanism rule. Ending access is still deleting the session row; no denylist,
  epoch or version column is admitted to patch the new window.
- Fails CLOSED. A resolver error is still 401 or 503, never an allow.
- "Only the session's own existence and expiry may be cached." Roles, permissions and scope are
  still read fresh on every SESSION-RESOLVED request. A stateless token carries a snapshot of
  them, which is the exposure the fence bounds, not a licence to cache them elsewhere.
- Principle VII (cache), Principle IX (throttling), Principle X (frontend boundary) need no
  amendment. The console keeps the session-resolved cookie, so Principle X's credential rules
  are untouched.
- Principle XII (visitor identity) is untouched: it is not a session and gets no token.

Governance propagation, per the Governance section's sync requirement:
- PRD.md - §1.3's staff-session bullet rewritten for the sliding session and the two carriers,
  naming the revocation window.
- ARCHITECTURE.md - §3.8's admin flow rewritten: the sliding session, the cookie carrier, and
  the stateless JWT with its window.
- SCHEMA.md - deliberately NOT touched by this amendment, on the 6.10.0 precedent: an amendment
  defines no table, and the repository rule is that SCHEMA.md moves with the migration that
  realises a change. Spec 030's session columns land with that migration.

Cost recorded rather than elided. Until now one sentence answered "can a revoked staff member
still act?" — no, from the next request. It now has two answers depending on which carrier the
client holds, and the second is "yes, for up to the configured JWT lifetime". Anyone reasoning
about revocation must first ask which carrier is in play. That is a real loss of simplicity, and
it was accepted for a client that does not exist yet (the planned mobile app); the fence exists
so the loss stays where it was put.
-->

<!--
Sync Impact Report
Version change: 8.1.0 -> 9.0.0 (MAJOR - an existing NON-NEGOTIABLE principle's rule is
redefined in a backward-incompatible direction. Principle XI's "no ranking may be presented
that the ledger cannot reproduce" no longer holds: a ranking may now list a visitor who has no
ledger entry at all. Behaviour the previous version forbade outright is now required. This
project's own precedent — 6.13.0 -> 7.0.0 and 7.0.0 -> 8.0.0 — versions that shape as MAJOR.)

Trigger: 2026-09-17. A direction that a visitor the gate has admitted appear on the
leaderboard even on zero points (spec 029 FR-008, clarified 2026-09-17). Task T181 in
specs/029-visitor-leaderboard/tasks.md gates that work on this amendment.

Modified sections:
- Principle XI - "Rankings derive from the ledger" becomes "Rankings derive from PostgreSQL".
  A ranking's POINTS still derive from the ledger alone; its MEMBERSHIP derives from the ledger
  and the gate's admission record, with the moment of admission as the tie instant of a member
  who never scored and an undated admission ranking last. Two MUSTs travel with it: reading the
  admission record never writes a ledger entry or moves a balance, and the admission signal is
  optional to the domain that admits, so the subsystem stays severable.
- Principle VII - the ranking surface admitted by 6.9.0. "A ranking the ledger cannot
  reproduce" becomes "a ranking PostgreSQL cannot reproduce from the ledger and the admission
  record", and the incremental-update rule admits an admission adding a member at zero in
  place, under the same four constraints, with the rebuild and the reconciliation reading both
  records.
- Principle VI - the Redis scope paragraph's "Principle XI requires its ranking to derive from
  the ledger in PostgreSQL, and that is unchanged" restated to match. Redis is still never the
  source; only the PostgreSQL side widened.

Removed sections: none.

Adjacent and UNCHANGED, stated so the amendment is not read wider than it is: exactly four
sources move points; gate admission still MUST NOT write a ledger entry or change a balance; a
balance is still reconstructible from the ledger alone.

Cost recorded rather than elided. Until now "who is on the board, and in what order" could be
checked against one append-only table that only the points domain writes. It now rests on two,
and the second - `tickets` - belongs to the ticket domain, is mutable (its status moves), and
was never designed as a points record: `validated_at` is NULL for every admission before
migration 000051, so some members have no instant at all and their order is a rule (undated
last) rather than a fact. The points domain reads that table in SQL. ARCHITECTURE.md §3.2
forbids cross-domain JOINs only for writes, so the read is permitted, but it is exactly the
coupling through the database that Principle II's rationale warns about: a change to how the
ticket domain records admission now moves a leaderboard.

Two failure modes this amendment creates, named so they are not discovered:
1. A cached ranking missing an admission. A credit reaches the cache after its own commit; an
   admission reaches it only through a signal from another domain. A lost signal leaves the
   visitor off the cached board until its TTL or a reconciliation - the drift class Principle
   VII already accepts for credits, now with a second writer in a second domain.
2. A ranking computed from the ledger alone. Any reader, report or check that aggregates only
   `visitor_point_ledger` now produces a ranking that disagrees with the board, and "the ledger
   can reproduce it" is no longer a valid test of a ranking.

Companion updates in this change (AGENTS.md requires all three):
- PRD.md - the leaderboard carve-out's scope line, and the cache paragraph that placed "a
  ranking the ledger could not reproduce" out of scope.
- ARCHITECTURE.md - the `points` domain's ownership line: it derives rankings from its ledger
  and READS the gate's admission record, which it never writes.
- SCHEMA.md - comments only: the USED status seed and `tickets.validated_at` now also make a
  holder a leaderboard participant and date one on zero. No schema object changes.
-->

<!--
Sync Impact Report
Version change: 8.0.0 -> 8.1.0 (MINOR - materially expanded guidance inside an existing
principle. Nothing the previous version required is withdrawn; what is added is a rule about
WHO EXECUTES the gate, not about whether it applies.)

Trigger: 2026-09-08. A direction that an implementing agent run only the acceptance specs of
the feature it is working on, and that the full-suite run is the maintainer's own.

Modified sections:
- Principle VIII - a new "Who runs what" bullet, placed directly after "Green before merge"
  because it is the qualification that bullet now needs. An agent runs the specs covering the
  feature it changed and says which; the full suite, both cache modes and both throttling
  modes included, is run by the maintainer.
- Governance - the pre-merge paragraph names who is expected to have run the full suite, so
  "green before merge" cannot be read as satisfied by a scoped run.

Removed sections: none.

Cost recorded rather than elided. The full run stops happening automatically at the moment a
change is made, and the failure this suite exists to catch is precisely the cross-spec one:
a change to one feature breaking another feature's flow. That class now surfaces later and
further from its cause, and it surfaces to a person rather than to the agent holding the
context that would explain it. What is bought back is wall-clock — a full run is minutes per
iteration, most of it re-proving flows the change did not touch — and the gate itself is
unchanged, which is the only reason this is a MINOR and not a weakening.

Two failure modes this amendment creates, named so they are not discovered:
1. An agent reporting "acceptance suite passed" on the strength of one spec file. The bullet
   forbids it explicitly; a scoped pass is evidence about that feature and nothing else.
2. A scoped run that never exercises the cache-off and throttling-off modes, which are
   whole-suite properties. Principles VII and IX are verified by the maintainer's run now,
   and by nothing an agent does.

Companion updates in this change:
- AGENTS.md (repository root) - the acceptance-suite section, which instructed the opposite.
  An amendment contradicted by the file agents actually read is inert.
- ARCHITECTURE.md, PRD.md and SCHEMA.md are NOT updated: this amendment changes who runs a
  test suite and touches no architectural rule, product requirement or database object. The
  sync obligation is to keep those three consistent, and they already are.
-->

<!--
Sync Impact Report
Version change: 7.0.0 -> 8.0.0 (MAJOR - an existing NON-NEGOTIABLE principle's rule is
redefined in a backward-incompatible direction for the second time. Principle XI's "the
transaction amount ... MUST NOT be returned by any API, displayed on any surface" gains a
single named exception. Behaviour the previous version forbade outright is now permitted.)

Trigger: 2026-09-04. A direction that the tenant Overview list an event Admin opens should
show each sale's own amount beside the points it awarded, so an amount can be checked against
the receipt attached to it.

Modified sections:
- Principle XI - the transaction-amount bullet. Exactly ONE read path may now return and
  display the figure: an Admin's view of one tenant's own sales, one row per sale. Aggregates
  over amounts, other tenants' amounts, and non-Admin actors remain forbidden ON that surface
  as well as everywhere else. Copying to the ledger and writing to any log, metric or trace
  are restated as ABSOLUTE, and are now the only parts of the original rule never weakened.

Removed sections: none.

Cost recorded rather than elided, and it compounds. v7.0.0 moved "an organiser cannot see
merchant revenue" from a property of the schema (no column) to a property of the API surface
(no reader). v8.0.0 moves it again, to a property of one endpoint's shape: there IS a reader
now, and what stops revenue being visible is that this reader returns per-sale rows and never
a sum. Each step is defensible and each was asked for; the guarantee is three steps weaker
than it was and rests on more decisions each time. THIS IS THE SECOND WEAKENING OF THIS BULLET
IN THREE DAYS. A third proposal should be read as a pattern and answered on that basis, not
merely on its own merits.

Verification that must move with this amendment: the acceptance suite asserted no amount
escaped the tenant overview response by matching the WHOLE response against /amount|revenue|
spent/i, deliberately broad so a new field could not slip past a named-field check. That
assertion MUST be narrowed to the responses that still may not carry it, and MUST keep failing
for those.

Companion updates in this change (AGENTS.md requires all three):
- SCHEMA.md - the tenant_transactions amount comment and the file-header rule, which both say
  the figure is never returned.
- ARCHITECTURE.md - the note recording where the amount lives and what keeps it off the wire.
- PRD.md - the tenant point-capture scope note.

Version change: 6.13.0 -> 7.0.0 (MAJOR - an existing NON-NEGOTIABLE principle's rule is
redefined in a backward-incompatible direction. Principle XI's "the transaction amount MUST
NOT be persisted" is replaced by a narrower rule permitting storage on the originating row.
Behaviour that the previous version forbade outright is now required.)

Trigger: 2026-09-02. A direction to keep the transaction amount in the database while
continuing not to show it.

Modified sections:
- Principle XI - the transaction-amount bullet. Storage is now permitted on the row recording
  the interaction; copying to the ledger, returning from an API, displaying on a surface, and
  writing to any log, metric or trace all remain forbidden. The logging prohibition is
  unchanged and is stated as the half that was not weakened.

Removed sections: none.

Cost recorded rather than elided: "the organiser cannot see merchant revenue" was enforced by
the absence of a column and is now enforced by the absence of a reader. Any change widening a
transaction or ledger DTO must re-check it.

Companion updates in this change (AGENTS.md requires all three):
- SCHEMA.md - section 26 rewritten; tenant_transactions gains `amount NUMERIC(20,2) NOT NULL
  CHECK (amount >= 0)`; the file-header rule restated; section 27 says why the ledger still
  has none.
- ARCHITECTURE.md - the points subsystem note records where the amount lives and what now
  keeps it off the wire.
- PRD.md - the tenant point-capture scope note restated.

Version change: 6.12.0 -> 6.13.0 (MINOR - materially expanded guidance. One existing
principle gains a bullet that assigns tier ownership for a category of module that had none
stated. No principle is added, withdrawn or redefined.)

Trigger: 2026-09-01. A direction that server components should not carry unit tests, and the
measurement taken while carrying it out, which produced a governance rule worth more than the
exemption itself.

Modified sections:
- Principle VIII - a new bullet, **Server components belong to this tier; client components
  do not**. It states which side of the frontend boundary each testing tier owns, names the
  `"use client"` directive as the discriminator, and excludes route handlers explicitly. It
  is scoped to the ROUTE TREE (`app/`): a first draft of this bullet said "in the frontend"
  with no scope, which would have exempted shared server components under `components/` that
  the lint rule still requires tests for - a document contradicting the tool that enforces
  it. Scope corrected the same day, before anything relied on the wider reading.
- Principle VIII - the same bullet adds an **honesty requirement on coverage figures** when
  any test is withdrawn.

WHY THIS IS NOT THE "RELOCATING COVERAGE UP" THAT THE SAME PRINCIPLE ALREADY FORBIDS.
Principle VIII already says coverage belonging to a lower tier MUST NOT be moved into the
acceptance suite to avoid rewriting it. That clause is about work avoidance, and it still
binds. This bullet is a different claim: a unit test of a server component cannot express the
coverage in the first place. Such a component renders on the server, reads through the single
server-side module Principle X admits, and returns markup. A unit test of one either mocks
that data layer - and then asserts that the mock returns what the mock was told to return - or
renders a tree whose every interesting behaviour lives in the client components below it.
There is no coverage being relocated because there was none to relocate; the acceptance suite
is not a cheaper home for this work, it is the only tier where the work exists.

WHY THE COVERAGE-HONESTY CLAUSE IS HERE AND NOT LEFT TO TOOLING. Carrying out this exemption
deleted seven server-component page tests, 67 assertions. Measured LINE coverage went UP,
93.39% -> 94.21%, because a module with no test at all leaves the coverage report entirely
rather than counting as zero. Measured FUNCTION coverage went DOWN, 86.83% -> 84.85%, because
those tests reached past their own subjects into modules that remain in the report. The line
figure improving is an artefact that would, unchecked, let any future exemption present
deleted tests as progress and ratchet a floor upward on the strength of it. A rule that only
this document can impose is that the figures be reported both ways and the floor not be
raised on the back of a withdrawal.

Propagation:
- PRD.md - updated. Its testing paragraph described the frontend unit suite as "colocated
  beside the files it targets", which this amendment makes true of client components only.
- ARCHITECTURE.md - deliberately untouched, and this was checked rather than assumed: it
  states no testing tiers at all. The tiers live in PRD.md and in this document.
- SCHEMA.md - deliberately untouched. It is the database record and this amendment defines no
  table, per the standing rule that SCHEMA.md moves with the migration that realises one.

Follow-up TODOs: none.
-->

<!--
Sync Impact Report
Version change: 6.10.0 -> 6.11.0 (MINOR - a new principle is added, one domain is renamed, one
cacheable surface is added, and one Technology Stack prohibition is bounded rather than removed.
Nothing is withdrawn; nothing compliant under 6.10.0 becomes non-compliant. The public-read
relaxation is the largest single change and it arrives with four MUSTs constraining it, which is
the same shape as 6.8.0 and 6.9.0.)

Trigger: specification 027, 2026-08-31 session, immediately before implementation. Four
decisions were taken that the constitution as written forbade: sessions replacing the JWT epoch
scheme (with Redis caching them), event banner and logo moving into object storage, the `auth`
domain absorbing `identity`, and a public-read prefix for brand assets.

Modified sections:
- Principle I, domain list - `identity` is RENAMED to `auth`, and the entry records the decision
  that it stays ONE domain rather than splitting authentication out. The reason is mechanical:
  the per-request resolve query touches users, roles, permissions, assignments, sessions AND the
  operator organisations, so splitting any of them off would put a cross-domain read on the
  hottest path in the product, which Principle II forbids joining across. Two round trips per
  protected request was judged a worse price than a domain whose name is broader than it reads.
- Principle VI, Redis sentence - admits sessions as a Principle VII CACHE, never a store.
- Principle VII, forbidden-uses bullet - "sessions" leaves the flat prohibition and becomes
  "forbidden as a STORE, admitted only as a CACHE", with the two reasons stated inline: a
  session existing only in Redis is a datum this bullet forbids, and a flush that logged
  everyone out is a cost this bullet says a flush may not have.
- Principle VII, cacheable-surfaces bullet - the session record is added, and it is the FIRST
  single-record read this principle has ever admitted. That exception is stated plainly rather
  than smuggled in, since the same bullet bars single-record detail reads by name. Three MUSTs
  bound it: PostgreSQL authoritative, every revocation deleting the cached entry with the row,
  and nothing but existence and expiry cached - roles and permissions read fresh, every time.
- Technology Stack Requirements, object storage - widens from ONE purpose to TWO: evidence, and
  event brand assets. The brand-asset prefix is the only public-read content admitted, bounded
  by four MUSTs (read-only, prefix-scoped, LISTING DISABLED, unguessable keys, pinned content
  type). `events.banner_url` survives as a fallback rather than as the only path. The guest rule
  moves from "no guest-facing path may depend on it" to the precise version: a guest page MAY
  reference a brand asset but MUST NOT FAIL without it.

Added sections:
- Principle XIII, The Session Is the Authority (NON-NEGOTIABLE).

Removed sections: none.

THE LISTING RULE IS THE LOAD-BEARING ONE, and it is why the public-read grant is safe. A
public-read policy that is bucket-wide, or that grants list, would expose every payment proof in
the store. FR-086 restricts proofs to staff of the owning event; a listable bucket would make
that restriction decorative. Prefix-scoped, read-only, no-list is the whole of the safety
argument, and it is stated as four MUSTs rather than as guidance.

WHY PRINCIPLE XIII EXISTS. Putting sessions in PostgreSQL bought one thing: revocation taking
effect on the next request with no window. Each of XIII's rules is a way that could be quietly
lost - a cache outliving its row, a token trusted on its signature alone, a second revocation
mechanism one code path forgets, or an error handler that admits a request because the database
blinked. The principle also states that authorization fails CLOSED, precisely because Principle
VII's fail-OPEN rule sits a few paragraphs away and applies to the cache rather than to this. A
codebase holding two opposite defaults must say which is which where a reader will look.

Governance propagation: PRD.md and ARCHITECTURE.md both carry the domain vocabulary and move in
this change. SCHEMA.md is untouched: this amendment defines no table, and the repository rule is
that SCHEMA.md moves with the migration that realises one.
-->

<!--
Sync Impact Report
Version change: 6.9.0 -> 6.10.0 (MINOR - a new principle is added and two existing ones are
widened. Principle VI's carve-out grows, Principle XI's closed set goes from three sources to
four, and new Principle XII bounds what was admitted. Nothing is withdrawn and nothing compliant
under 6.9.0 becomes non-compliant: every rule that bound the staff-driven sources still binds
them unchanged. Same MINOR branch as 6.8.0, which likewise relaxed a scope list while adding a
principle to constrain exactly what it admitted.)

Trigger: a proposed visitor-facing leaderboard, 2026-08-31 session. Visitors sign in by email,
set a public display name, and earn points by uploading Instagram screenshots. Three rules
blocked it: Principle VI barred "a visitor-facing account of any kind", Principle XI fixed the
point sources at three, and Principle XI required every ledger entry to name the STAFF USER who
created it - which a visitor-initiated entry can never satisfy.

Modified sections:
- Principle VI - admits a visitor-facing surface (public ranking, visitor-set display name,
  self-service earning) as an ASSERTED IDENTITY, explicitly not as an account. The still-barred
  list keeps spendable/redeemable points and monetary value, and gains a new entry: a visitor
  identity trusted for anything beyond the points subsystem.
- Principle XI, source set - three becomes FOUR, the fourth being a visitor's own self-service
  submission. It is the only source a non-staff party can trigger, and Principle XII bounds it.
- Principle XI, attribution - was "every entry names the staff user who created it", which had no
  answer for a visitor-initiated entry. Now: every entry names its AUTHOR and none is
  unattributed; a self-service entry names the visitor identity and MUST be distinguishable by
  source. The new sentence "an entry that attributes a visitor's action to a member of staff is
  worse than none" exists because the obvious shortcut - reuse a system staff user - would have
  put a falsehood in the audit trail.
- Technology Stack Requirements, object storage - the admitted purpose widens from
  operator-uploaded evidence to evidence uploaded by an operator OR by a visitor under XII. The
  narrowness is otherwise unchanged: still one node, still server-minted single-object
  credentials, still no public bucket and no CDN.

Added sections:
- Principle XII, The Visitor Identity Is an Assertion, Not an Account (NON-NEGOTIABLE).

Removed sections: none.

WHY XII IS WRITTEN THE WAY IT IS. The visitor identity has no proof of possession: anyone who
knows an attendee's email can act as them. That was weighed and accepted for the friction it
removes, with two cheap remedies identified and declined (the ticket code as a shared secret, a
one-time code to the address). The principle therefore does three things a weaker version would
not. It FORBIDS calling this authentication, a login or an account anywhere in the codebase or
its documents - the same honesty Principle IX demands about throttles. It RECORDS the exposure
concretely (rename another visitor on the public board; exhaust their submission allowance) so
it is never rediscovered as a surprise. And it NAMES THE TRIGGER that voids it: points carry no
value today, and if a point ever acquires value this principle must be reopened before that
change ships. Waiving proof of possession does not waive credential hygiene - Principle X's
script-unreadable cookie, same-site policy and origin verification all still apply.

One consequence worth stating because it sits at the intersection of two decisions rather than
inside either: submissions are unverified AND the identity is weak, so the per-visitor submission
cap is the ONLY control on the fourth source. XII therefore requires it to be enforced on the
server, atomically, by the database. A cap that can be raced is not a cap.

Governance propagation: PRD.md owns product scope and moves in this change. ARCHITECTURE.md's
domain vocabulary is unchanged (the visitor surface lives in the already-admitted `points` and
`identity` domains). SCHEMA.md is untouched: this amendment defines no table, and the repository
rule is that SCHEMA.md moves with the migration that realises one.
-->

<!--
Sync Impact Report
Version change: 6.8.0 -> 6.9.0 (MINOR - one surface is added to Principle VII's enumerated
cacheable list and one update mechanism is admitted for it alone. Nothing is withdrawn,
nothing compliant under 6.8.0 becomes non-compliant, and the authority question is settled
the same way it was before: the ledger is the record. Same MINOR branch as the 6.6.0 ->
6.7.0 amendment that added `master_social_media` to the same enumeration.)

Trigger: specification 027, 2026-08-31 session, immediately after 6.8.0. That amendment
wrote "Sorted-set scoring, were it ever wanted as an accelerator, needs its own amendment."
This is that amendment, and it arrives one clarification later because the leaderboard's
read cost was described more precisely: per-email totals updated on every interaction.

Modified sections:
- Principle VII, cacheable-surfaces bullet - the per-email point totals of Principle XI and
  the ranking over them are added to the closed enumeration BY NAME. The rationale is
  recorded as DIFFERENT from every other entry, which is the point: the others are lists the
  database re-reads cheaply, while a ranking is an aggregate over an append-only ledger whose
  cost grows for the life of the event.
- Principle VII, NEW bullet "Incremental update is admitted for the point-total surface, and
  for no other" - placed before the invalidation bullet it qualifies. Four MUSTs bound it:
  the adjustment runs after commit and outside the transaction; every total stays rebuildable
  from the ledger on demand and at start; a reconciliation MUST exist that recomputes and
  reports drift; and where the two disagree the ledger wins.
- Principle VI - the "needs its own amendment" sentence is discharged. The accelerator is
  granted as a Principle VII cache, NOT as a second store, so Redis remains the one admitted
  use rather than becoming two.
- Principle XI, "Rankings derive from the ledger" - points at the new admission and states
  that it changes nothing about authority.
- Principle XI, NEW bullet "Awarding points MUST NOT depend on the cache" - a cache outage
  degrades the ranking read and nothing else; the three write paths still commit.

Added sections: none (two bullets added within existing principles).

Removed sections: none.

WHY THIS IS A CACHE AND NOT A SECOND SOURCE OF TRUTH, stated plainly because the
distinction is the whole amendment: a running counter updated in place LOOKS like storage,
and the failure mode of treating it as such - a flush that loses balances - is exactly what
Principle VII exists to prevent. The four constraints above are what keep it a cache. If a
future change makes a total unrebuildable, or removes the reconciliation, this admission is
void and the surface leaves the list.

Governance propagation: PRD.md carries the Redis scope sentence and moves in this change.
ARCHITECTURE.md and SCHEMA.md were checked and carry no affected text - the cache is not a
schema object and the domain vocabulary is unchanged since 6.8.0.
-->

<!--
Sync Impact Report
Version change: 6.7.0 -> 6.8.0 (MINOR - a new principle is added and existing principles
receive materially expanded guidance. Three entries leave Principle VI's out-of-scope list
and one Technology Stack prohibition is relaxed, but nothing compliant under 6.7.0 becomes
non-compliant and no principle is withdrawn or redefined. A relaxation that arrives with a
new principle constraining exactly what it admits is the MINOR branch of the versioning
policy, not the MAJOR one, which is reserved for abandoning a principle outright.)

Trigger: specification 027 (Event-Scoped RBAC, Tenant & Booth Point Capture), 2026-08-31
session. That specification could not be planned under 6.7.0: four separate rules forbade
it outright. Rather than granting four exemptions, this amendment admits the feature and
adds Principle XI to bind it more tightly than the blanket bans did.

Modified sections:
- Principle I, domain list - gains `identity` and `points`. The list stays CLOSED; the
  placement of the Tenant and Booth organisations is explicitly left to architecture, since
  Principle II governs the boundary whichever domain owns them.
- Principle VI - `loyalty points`, `leaderboards` and `multi-organizer` leave the
  out-of-scope list as a BOUNDED carve-out. What stays barred is now enumerated: spendable,
  redeemable, transferable or expiring points; monetary value attaching to a point; a
  visitor-facing account; and a second organiser tenancy. The Redis restriction is
  unchanged and explicitly does NOT stretch to the leaderboard, whose ranking Principle XI
  requires to derive from PostgreSQL.
- Principle X, browser boundary - admits ONE further destination for browser traffic: a
  direct object transfer under a server-minted, time-limited, single-purpose credential
  scoped to one key, type and size. The ticketing API's boundary is unchanged.
- Principle X, "Mutations are server actions" - states why the transfer is not a hole: the
  browser writes bytes to a location the server chose, changing no application state, and
  the row that gives them meaning is still written by a server action. An unreferenced
  object must be unreachable and swept.
- Technology Stack Requirements, Infrastructure - the object store joins the compose stack
  as a single node under the soft-dependency rule, with the honest difference recorded: it
  degrades a staff feature, not merely latency. No guest path may depend on it.
- Technology Stack Requirements, "No object storage" -> "Object storage, admitted
  narrowly". Everything the old bullet protected is restated and NOT relaxed: on-demand QR
  generation, empty `tickets.qr_code_url`, `events.banner_url` as a plain string with no
  upload endpoint.

Added sections:
- Principle XI, Points as an Append-Only Ledger (NON-NEGOTIABLE). The ledger is the record
  and a balance is its sum; entries are never edited; exactly three sources may move points;
  the purchase journey may move none; every entry names its author; rankings derive from the
  ledger; the transaction amount is never persisted anywhere; Principle IV's and VII's bans
  on network and cache calls inside a write transaction extend to it; and concurrency is
  enforced by the database rather than by application read-then-write.

Removed sections: none.

Checked and deliberately UNCHANGED:
- Principle VII (cache) needs no amendment. The leaderboard adds no cacheable surface and no
  second Redis use. The new `events` brand-colour column is a new WRITE PATH to a surface
  already on the enumerated list, so the existing invalidation duty already covers it.
- Principle VIII (acceptance coverage) needs no amendment: specification 027 accepts the
  obligation in full rather than seeking relief from it.
- Principle IX (throttling) needs no amendment: the new staff sign-in surfaces are ordinary
  throttled surfaces under the rules as written.

Governance propagation: PRD.md owns product scope and ARCHITECTURE.md owns architectural
rules; both carry the superseded prohibitions and move in this change. SCHEMA.md is
deliberately NOT touched here - this amendment defines no table, and the repository rule is
that SCHEMA.md changes in the same commit as the migration that realises them, which lands
with the implementation.
-->

<!--
Sync Impact Report
Version change: 6.6.0 -> 6.7.0 (MINOR - a named tool becomes a named ROLE. Nothing is
removed and nothing is reversed: the tier that was required is still required, the
colocation rule still binds, and no principle is withdrawn. This is the same MINOR branch
the 6.5.0 -> 6.6.0 report took for a comparable tightening.)

Trigger: specification 026 (Frontend Architecture Refactor), 2026-08-28 session. The
frontend's unit and component tier moved from Vitest to Bun's test runner
(frontend-architecture-refactor FR-063). This document named Vitest by product in two places
of BINDING text, so landing that change without this amendment would leave the Constitution
describing a suite that does not exist.

Modified sections:
- Principle VIII, "Not a substitute for the lower tiers" - the frontend tier is now
  identified by its ROLE rather than by the product implementing it.
- Technology Stack Requirements, Testing - the same change, and for the same reason.

TOOL-INDEPENDENT BY DESIGN, which is the point of the amendment rather than a side effect.
Substituting one product name for another would buy a single migration's accuracy and
re-arm the identical trap for the next one. Principle VIII was already made
PATH-independent in an earlier amendment so that relocating the acceptance suite would need
no amendment at all; this applies that lesson to the tool axis. A future change of runner
now requires no constitutional amendment, because the Constitution no longer has an opinion
about which runner it is - only that the tier exists, is colocated, and is not a substitute
for the others.

Governance propagation: PRD.md carried the same product name in its Testing line and moves
in this change. ARCHITECTURE.md and SCHEMA.md were checked and carry no such reference
(frontend-architecture-refactor FR-042b).
-->

<!--
Sync Impact Report
Version change: 6.5.0 -> 6.6.0 (MINOR - an existing requirement is TIGHTENED, not redefined
and not removed. A derived sold-count that was already required to be derived is now also
required to be attributed. Nothing compliant under 6.5.0's other rules becomes
non-compliant, and no principle is withdrawn — which is the MINOR branch of the versioning
policy, the same branch the 6.1.0 -> 6.2.0 report took for a comparable narrowing.)

Trigger: spec 025 (Sold Status Breakdown). A single "N sold" figure on the admin surfaces
was derived without any order-status filter, so it counted unpaid holds, expiries and
cancellations alongside settled sales. It only ever rose, and it told an operator money had
arrived when it had not.

Modified sections:
- Critical Data Flow Rules, the `ticket_types.quota` clause: a sold-count shown beside
  remaining quota MUST now be attributed by the status of the order each counted line
  belongs to, reported per status and never merged into a single figure.

RECORDED LATE, AND DELIBERATELY SO. The rule text above landed on `main` in commit 8aac975
with the version left at 6.2.0 and no report of its own. `ARCHITECTURE.md`, `PRD.md` and
`SCHEMA.md` were all updated in that same commit, so the Governance clause's propagation
requirement was met; only the version and this report were missing. They are added here,
during the rebase that brought the rule onto this branch, because an amendment no version
covers cannot be dated — a later contributor has no way to tell when the rule changed or
why. The rule itself is adopted exactly as spec 025 wrote it and is neither restated nor
reinterpreted by the specification that is recording it
(frontend-architecture-refactor FR-042a).
-->

<!--
Sync Impact Report
Version change: 6.4.0 -> 6.5.0 (MINOR - guidance narrowed at the maintainer's direction).
The Technology Stack's structural-enforcement clause no longer requires continuous
integration: this project does not use GitHub workflows, and the workflow file is deleted.
Recorded rather than quietly dropped, because the clause was right about the cost — a
commit hook is bypassable and absent for anyone who has not installed it, so the six
structural rules, the unit suite and the acceptance gate now rest on a mechanism a
contributor can skip. Accepted, not solved.
-->

<!--
Sync Impact Report
Version change: 6.2.0 -> 6.3.0 (MINOR - a new principle is added and existing guidance is
materially expanded. Deliberately NOT a MAJOR bump, and the reasoning is worth stating
because it is closer to the line than previous MINOR bumps have been.

The new Principle X binds the running system, and the frontend does not currently satisfy
it: the browser calls the API directly, the admin token lives in localStorage, and 14 of 21
route files are client components. That looks like "previously-correct behavior is now
wrong", which is the MAJOR criterion. It is not, and the distinction is the same one 3.2.0
drew when it added Principle VIII: MAJOR is reserved for a *reversal* - a rule this document
previously mandated being redefined in the opposite direction, as happened to the delivery
mandate at 2.0.0 and 3.0.0, and to fee presentation at 4.0.0. Nothing in 6.0.0 mandated the
current frontend arrangement. This document simply had nothing to say about where the
frontend fetches data or where it holds a credential, and silence is not a mandate. Adding
a principle over previously-unaddressed ground is the versioning policy's "new principle
added" case, which is MINOR.

Version change: 6.3.0 -> 6.4.0 (MINOR - materially expanded guidance within existing
principles. No principle is removed, renamed, or reversed.)

Trigger: frontend-architecture-refactor (Frontend Architecture Refactor), completing what 4.2.0 opened. 4.2.0 was
written before the refactor was implemented; three rules that only became visible during
implementation are recorded here, because each is a decision a later contributor would
otherwise re-make differently and reasonably.

Modified principles:
- IX. Frontend Rendering and Data Boundary - two bullets added, one expanded.
  4.2.0 said "exactly one server-side module may call the API" but never said who may call
  THAT module, which left the important question open: a single general-purpose "call the
  API" function satisfies the letter of that rule and re-creates in one place everything the
  principle distributes. The caller taxonomy now names all three permitted callers, makes
  route handlers read-only, and states that a read never travels through an action. The
  action bullet gains its re-validation and field-naming obligations, which were being
  treated as implementation detail and are not.

Modified sections:
  - Principle VIII - made path-independent. The suite is identified by its role rather than
    by `e2e/`, and its location moves to the Technology Stack bullet where paths belong. No
    rule is added, removed or weakened.
  - Technology Stack Requirements, Frontend bullet - expanded to carry the Principle X
    consequences that are stack rather than principle: the directory contract, the
    colocated-unit-test rule, the file-separation rule, and the commit-time gate with its
    corresponding CI enforcement. The existing no-store requirement for event and quota reads
    is RETAINED and restated as applying to the server-side fetch, since after spec 018 the
    browser is no longer the fetcher.
  - Technology Stack Requirements, Testing bullet - names the suite's location and records
    that it relocates to `frontend/__test__/` under spec 018.
  - Technology Stack Requirements, Frontend bullet - adds the standing rule for a future
    client state-management library. NOTE a premise correction: spec 018 originally recorded
    this as a Principle VI amendment. That was wrong. Principle VI's out-of-scope enumeration
    lists deployment and product-scope concerns and does not constrain frontend libraries at
    all; the binding enumeration is this bullet. The rule is therefore recorded here, and the
    correction is noted so the next reader does not go looking in the wrong place.
  - Governance - the pre-merge check no longer names the suite by path.

- Technology Stack Requirements > Frontend - records that React Hook Form owns form state
  and that a server action is called from its submit handler as a typed function. This is
  recorded specifically because the opposite was tried and reversed during frontend-architecture-refactor: a
  contributor reading the framework's own documentation would reasonably "correct" it back,
  and the reversal's reasoning would be lost.
- Technology Stack Requirements > Frontend structure - adds the server/client
  unreachability rule and the two-audience import rule, and states that where no available
  lint rule expresses a constraint one MUST be written rather than the constraint being
  downgraded to documentation. The client boundary is named as the case in point: it is a
  directive rather than a directory, so no path-based rule can express it, and the tempting
  approximation (a rule counting component declarations rather than exports) was measured
  at 84 false positives against roughly a dozen real ones.

Added sections: none.
Removed sections: none.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - ARCHITECTURE.md - UPDATED WITH THIS CHANGE: a Controls entry for throttling mirroring
    the cache's, and SS3.7's flat assertion that the ticket lookup "is rate limited per IP"
    corrected - it is now configurable and disableable, and the per-IP keying itself is
    only true once Principle IX's client-identity rule is satisfied.
  - PRD.md - UPDATED WITH THIS CHANGE: SS1.6 records that throttle state stays in process
    memory and does not extend Redis's admitted scope.
  - SCHEMA.md - no impact, verified rather than assumed: spec 018 adds no column, table,
    or migration. Throttle state is process memory and is never persisted, which is itself
    one of Principle IX's rules.

Templates requiring follow-up: none. The plan template's Constitution Check reads the
constitution at runtime and already carries the Principle VIII rows this exercises.

Follow-up TODOs:
  - Principle IX's client-identity rule is NOT satisfied by current code, and this is
    stated rather than glossed: no first-party file sets echo's IPExtractor, so RealIP()
    returns a caller-supplied X-Forwarded-For and five throttled surfaces are bypassable
    with one header. ARCHITECTURE.md and api/openapi.yml have both described that lookup
    limit as enforced. Spec 018 (FR-002a, FR-002b, SC-009) closes it, and its task T003
    requires the regression be seen failing first. Until that lands, the repository is
    knowingly non-compliant with one bullet of a NON-NEGOTIABLE principle - which is the
    correct place to record it, rather than softening the principle to fit the code.
- PRD.md - UPDATED WITH THIS AMENDMENT: SS1.2 Tech Stack Frontend and Testing bullets.
  - ARCHITECTURE.md - UPDATED WITH THIS AMENDMENT: the e2e section's rule statement is made
    path-independent to match Principle VIII. The frontend topology change (server-side data
    access, route handlers, the gatekeeper, the deployment inversion) is follow-up in the
    implementing change, because ARCHITECTURE.md documents the running system and the running
    system has not changed yet.
  - SCHEMA.md - no impact, and this was VERIFIED rather than assumed, as the 4.1.0 report
    required of itself: spec 018 adds no migration, column or table (zero matches for
    migration/column/CREATE TABLE/ALTER TABLE in its specification), and the most recent
    migration on disk, 000014, belongs to spec 015.

Templates requiring follow-up: `.specify/templates/plan-template.md` and
`.specify/templates/tasks-template.md` both name `e2e/` by path in their Principle VIII
gates. They are not updated here - this command's scope is the constitution itself - and
spec 018 task T021 already carries them.

Compliance status - stated plainly rather than left implicit: the frontend is NON-COMPLIANT
with Principle X as of this amendment. Spec 023 is its implementation vehicle, its plan and131-task breakdown exist, and the principle is binding on that work and on everything after
it. This mirrors 3.1.0, which amended the constitution to unblock spec 014 before that work
was built. No other subsystem is affected: the backend, the schema and the payment flow are
untouched.

Not a MAJOR bump. MAJOR is reserved for a reversal - a rule this document previously
mandated being redefined in the opposite direction, as at 2.0.0, 3.0.0 and 4.0.0. Nothing
here reverses 4.2.0. The form-state entry is the closest call, since frontend-architecture-refactor's original
rule 2 did name the framework's form-action hook - but that rule lived in a feature spec
and was reversed there before implementation; this document never mandated it, and silence
is not a mandate.

Follow-up TODOs: none.

Version change: 6.1.0 -> 6.2.0 (MINOR - materially expanded guidance within existing
principles. No principle is removed, renamed, or reversed.)

Version change: 6.0.0 -> 6.1.0 (MINOR - a new principle is added and existing guidance is
materially expanded. Deliberately NOT a MAJOR bump, and the reasoning is worth stating
because it is closer to the line than previous MINOR bumps have been.

The new Principle X binds the running system, and the frontend does not currently satisfy
it: the browser calls the API directly, the admin token lives in localStorage, and 14 of 21
route files are client components. That looks like "previously-correct behavior is now
wrong", which is the MAJOR criterion. It is not, and the distinction is the same one 3.2.0
drew when it added Principle VIII: MAJOR is reserved for a *reversal* - a rule this document
previously mandated being redefined in the opposite direction, as happened to the delivery
mandate at 2.0.0 and 3.0.0, and to fee presentation at 4.0.0. Nothing in 6.0.0 mandated the
current frontend arrangement. This document simply had nothing to say about where the
frontend fetches data or where it holds a credential, and silence is not a mandate. Adding
a principle over previously-unaddressed ground is the versioning policy's "new principle
added" case, which is MINOR.

-->

<!--
Sync Impact Report
Version change: 6.1.0 -> 6.2.0 (MINOR - a surface is ADDED to a closed enumeration. Nothing
compliant under 6.1.0 becomes non-compliant: every surface already cacheable stays cacheable on
identical terms, no principle is removed, and no existing requirement is withdrawn. This is the
same branch of the versioning policy the 6.0.0 -> 6.1.0 report took for the same kind of change.)

Trigger: spec 024 (Event Social Media Links). An event gains its own social presence, drawn from a
shared platform list that supplies each channel's name and icon. That list is read on every guest
page that renders a footer and, in spec 024, can change only when a migration changes it.
Principle VII's surface list is closed, so the accelerator could not be applied without this
amendment.

Modified sections:
  - Principle VII, cacheable-surfaces bullet - the social platform master list
    (`master_social_media`) added to the enumeration BY NAME, with its rationale stated as the SAME
    as the `genders` entry's rather than a broader one, so that admitting a second master list does
    not quietly become admitting the category. Three things are pinned deliberately.

    First, the ONE-PROJECTION rule. `genders` carries two projections because its two queries return
    different columns and neither is derivable from the other. The platform list has one query, so
    it gets one key. This is written into the principle because the `genders` precedent sitting
    directly above it is an active invitation to copy the two-key shape for symmetry, and a second
    key nothing distinguishes does not make anything more correct - it splits the hit rate and adds
    a second entry to evict.

    Second, the EXCLUSION of the per-event links. Spec 024 adds two tables and only one of them is
    admitted. The per-event social links are ordinary event-owned rows read on the single-record
    event detail path, which the following sentence already keeps outside the list. Recording the
    exclusion inside the principle is what stops a later reader from "completing" the feature by
    caching the other half of it - and it is load-bearing, because caching those rows would create
    an invalidation obligation that the current design does not have at all.

    Third, the BY-NAME limit is restated in the plural. The 6.1.0 text said "`genders` is admitted
    by name and does not admit master data as a category". With two master lists admitted, that
    sentence had to become "neither admits master data as a category", or the second entry would
    read as the beginning of a pattern. `fees` and `order_statuses` keep their recorded reasons for
    staying outside.

Added principles: none. Removed sections: none.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - ARCHITECTURE.md - UPDATED WITH THIS CHANGE: SS3.6a's cached-surface enumeration and its scope
    table gain the social platform master, and the section notes the two new event-owned tables.
  - PRD.md - UPDATED WITH THIS CHANGE: SS1.2's cache-scope line named the event, ticket_type, order
    and gender lists only, so leaving it would have contradicted the principle it cites.
  - SCHEMA.md - UPDATED WITH THIS CHANGE, and for a reason the 6.1.0 amendment did not have: spec
    023 added no table, but spec 024 adds two (`master_social_media`, `event_social_media`) in
    migration 000018. AGENTS.md requires SCHEMA.md to move in the same commit as the migration.

STATED PLAINLY, BECAUSE NOTHING ELSE WILL ENFORCE IT: this admission relies on the surface having
no application write path, which is what puts it under the service-start rule rather than the
commit rule. Spec 024 initially DEFERRED administrator CRUD for the platform list. The moment that
follow-up lands, the first constraint of the service-start rule activates and commit-triggered
invalidation becomes mandatory for this surface; the startup invalidation then becomes redundant
belt-and-braces rather than the mechanism. A CRUD screen shipped without it would leave every
reader serving a stale list until the next restart, bounded only by the TTL backstop.

DISCHARGED, 2026-08-26, WITHIN SPEC 024 ITSELF. The deferral was reversed and the platform master
gained administrator CRUD, so the obligation above is now live rather than pending: every committed
write to `master_social_media` invalidates the master scope, and the startup invalidation is
retained only as the backstop for a change arriving by deployment. No amendment is required for
that — the service-start rule already provides for exactly this transition, and this is the code
coming into compliance with a rule the principle already carries, not a change to the rule.

One further correction belongs here, because it concerns the GROUNDS of the admission rather than
its mechanics. The rationale above says the surface is "read on every guest page that renders a
footer". The first implementation did not do that: it resolved each link's platform name and icon
with a SQL join, leaving the cached list read only by the admin dropdown and by write validation —
an accelerator on a low-volume authenticated path, which is a materially weaker case than the one
reviewed. The guest read now resolves from the cached list in application code and the join is
gone, which makes the stated rationale true. Recorded rather than quietly fixed, because an
admission whose justification does not match the code is the failure mode a closed list exists to
prevent.

Templates requiring follow-up: none. The plan template's Constitution Check reads this file at
runtime.
-->

<!--
Sync Impact Report
Version change: 6.0.0 -> 6.1.0 (MINOR - a surface is ADDED to a closed list and an
existing rule gains a third case. Nothing compliant under 6.0.0 becomes non-compliant:
every surface already cacheable stays cacheable on identical terms, and commit-triggered
invalidation remains mandatory for every surface that has a write path. The change only
widens what is permitted, which is the MINOR branch of the versioning policy, not the
MAJOR one - no principle is removed and no existing requirement is withdrawn.)

Trigger: frontend-architecture-refactor (Master Data Read Cache). The gender master list is read on the public
options endpoint, on registration prerequisites, on registration validation and on
checkout - four request paths, none inside a transaction - and every one of them spends a
database connection to return two rows that only a migration can change. Principle VII's
surface list is closed, so the accelerator could not be applied without this amendment.

Modified sections:
  - Principle VII, cacheable-surfaces bullet - `genders` added to the enumeration, with
    its rationale stated as the INVERSE of the existing entries': the others are admitted
    for read volume, this one for near-immutability. Two things are pinned deliberately.
    First, both projections are named - active-only and all-known - and required to stay
    separately correct, because collapsing them would either refuse a retired gender that
    checkout must accept or offer one that a form must not; that distinction is load-
    bearing and easy to lose in an implementation. Second, the admission is BY NAME and
    explicitly does not admit master data as a category, with `fees` and `order_statuses`
    named as staying outside and the reason recorded for each - `fees` is read inside the
    order-writing transaction where the next rule forbids a cache call, `order_statuses`
    is never read as a list at all. Recording the exclusions inside the principle is what
    stops a later reader from "completing" the category in good faith.
  - Principle VII, invalidation bullet - retitled from "triggered by commit, not by time"
    to "triggered by an event, not by time". The commit rule itself is untouched.
  - Principle VII, NEW bullet on service start - the third case. A surface with no write
    path has no commit to trigger on, which left it with expiry as its only route to
    correctness, and the preceding bullet forbids exactly that. Service start is the
    triggering event, tied to the deployment that necessarily carries the migration. Four
    constraints keep this an addition rather than an escape hatch: invalidate on commit
    the moment a write path exists; TTL stays a backstop; the startup invalidation is
    scoped to its own surface and must not discard others; and it must never prevent
    startup, since fail-open already requires the API to start with the cache absent.

Added principles: none - the new bullet extends Principle VII rather than standing alone.

Removed sections: none.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - ARCHITECTURE.md - UPDATED WITH THIS CHANGE: SS3.6a's "closed set of nine list reads"
    now names the gender master list alongside the nine, its two projections are
    described, the "refresh-on-write, never expiry" line carries the service-start case,
    and the scope table gains a master-data row. The section is marked as describing an
    admitted-but-not-yet-implemented surface, because it is: this amendment permits spec
    023, it does not implement it, and a document claiming a counter that does not exist
    yet would be wrong in the other direction.
  - PRD.md - UPDATED WITH THIS CHANGE: SS1.2's one-line cache scope named the event,
    ticket_type and order lists only, so leaving it would have contradicted the principle
    it cites. It now names the gender master list and repeats the by-name-not-by-category
    limit, so the product-level summary cannot be read as admitting master data generally.
  - SCHEMA.md - no impact, verified rather than assumed: frontend-architecture-refactor adds no table, column,
    index or migration. It changes where the `genders` rows are READ FROM, never what they
    are or how they are stored, and the two projections it serves are the two queries that
    already exist. `genders` keeps every column and constraint migrations 0008 and 0013
    gave it.

Templates requiring follow-up: none. The plan template's Constitution Check reads this
file at runtime.

Follow-up TODOs:
  - The service-start rule is written against a `genders` table that has NO admin CRUD;
    migration 000013 records that absence explicitly. If master-list CRUD is ever built,
    the first bullet of the new rule activates and commit-triggered invalidation becomes
    mandatory for this surface - the startup invalidation then becomes redundant belt-and-
    braces rather than the mechanism. This is stated here so that whoever builds that CRUD
    finds the obligation rather than discovering the staleness.
-->

<!--
Sync Impact Report
Version change: 5.0.0 -> 6.0.0 (MAJOR - an existing rule is REDEFINED, and a mandatory
requirement is REMOVED. Principle IV required a registration-originated order to be
"marked at creation", making the marker part of the permission that admitted the second
origin of `PAID`. That requirement is withdrawn: the distinction is now derived from the
ticket type the order's line references. Removing a MUST from a NON-NEGOTIABLE principle
is backward-incompatible for any consumer that relied on it, which is a MAJOR bump by the
same reasoning the 3.4.0 -> 4.0.0 report recorded.)

Trigger: explicit direction, 2026-08-20, during spec 022 implementation. The stored
marker was questioned and the derivation chosen in its place.

Modified sections:
  - Principle IV (Transactional Integrity & Idempotency) - "MUST be marked at creation as
    registration-originated" is replaced by "the distinction is derived, not stored: an
    order is registration-originated exactly when it carries a line for a ticket type
    that is not guest-visible". The obligation on revenue surfaces is unchanged and
    restated: they MUST apply the derivation, and MUST NOT read the status as evidence
    money moved.

COST ACCEPTED, RECORDED HERE BECAUSE NOTHING ELSE CAN ENFORCE IT: a derived value is not
stable over time. An admin who makes an invitation ticket type purchasable again
retroactively reclassifies every historical order that used it, and a resend of an old
registration would then render a receipt for an order that never had a payment. A stored
marker could not do that. This was raised before the decision and chosen anyway; it is
documented rather than mitigated, because the schema has no way to prevent it.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - SCHEMA.md - UPDATED WITH THIS CHANGE: `orders.is_registration` is removed and the
    derivation documented in its place.
  - ARCHITECTURE.md, PRD.md - UPDATED WITH THIS CHANGE where they named the marker.

Added principles: none. Removed sections: none.

Templates requiring follow-up: none.

---

Version change: 4.2.0 -> 5.0.0 (MAJOR - two existing rules are REDEFINED, not merely
extended. Principle IV said "no path other than a gateway webhook may move an order to
`PAID`", an absolute that did not fail to contemplate free registration so much as
forbid it; that prohibition becomes a permission, scoped to orders without a payment
session. The Critical Data Flow Rules said delivery carries "exactly two document
attachments" with neither sendable without the other; that becomes two for a paid order
and exactly one for a registration. Turning a prohibition into a permission is a
backward-incompatible redefinition by the same reasoning the 3.4.0 -> 4.0.0 report
recorded for its reversal, and unlike the 3.2.0 and 3.3.0 MINOR bumps, which genuinely
governed cases the previous text had never addressed.)

Trigger: spec 022 (Free Ticket Registration). An organiser needs to issue complimentary
invitation tickets: a guest fills one form, accepts the event's Terms & Conditions, and
is emailed an e-ticket. No money is owed at any point, so there is no payment to confirm
and no receipt that could honestly be issued.

Modified sections:
  - Principle IV (Transactional Integrity & Idempotency) - the webhook-only route to
    `PAID` is narrowed to orders that HAVE a payment session, where it stays absolute. A
    registration-originated order is admitted: zero total, no payment session, no gateway
    call, no `payments` row, no `order_fees`, quota deducted through the same atomic
    row-locked UPDATE inside one transaction, and unreachable by any webhook or sweeper.
    It MUST be marked registration-originated at creation. Rationale extended to state
    what `PAID` now means across both origins - "this order is final and its tickets are
    issuable" - and to record the honest cost: `PAID` alone no longer implies money
    moved, which is why the marker is mandatory and why any revenue surface MUST read it.
  - Critical Data Flow Rules, ticket-generation bullet - the two-attachment rule is
    scoped to PAID-by-payment orders. A registration carries exactly ONE attachment, the
    E-Ticket alone, and its message states no monetary amount anywhere. The all-or-nothing
    render rule applies unchanged to the one document it does send.

Added principles: none. Removed sections: none.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - ARCHITECTURE.md - UPDATED WITH THIS CHANGE: SS3.4 gains the Free Registration write
    path and a note that the terms-agreement version token is `event_terms.updated_at`,
    never the row id.
  - PRD.md - UPDATED WITH THIS CHANGE: SS1.4 gains a Free Registration block and the
    one-attachment delivery case.
  - SCHEMA.md - the amendment ITSELF has no schema impact; spec 022's migration 000016
    (`ticket_types.is_visible`) updates SCHEMA.md in its own
    commit, as Governance and
    AGENTS.md both require.

Templates requiring follow-up: none. The plan template's Constitution Check reads this
file at runtime.

Follow-up TODOs:
  - The 4.2.0 report's Follow-up TODO about echo's IPExtractor is STALE and is retired
    here. Verified rather than assumed: backend/cmd/api/main.go:333-345 sets
    `echo.ExtractIPDirect()` by default and honours X-Forwarded-For only from
    TRUSTED_PROXY_CIDRS. Spec 018 closed it; the repository is compliant with Principle
    IX's client-identity rule.
  - Spec 022 uncovered a PRE-EXISTING defect, recorded here rather than left silent:
    `UpsertEventTerms` is `ON CONFLICT (event_id) DO UPDATE` on a UNIQUE `event_id`, so
    an admin edit preserves the row id. The booking flow's `TERMS_CHANGED` refusal
    compares ids and therefore cannot fire for the case its own doc comment describes.
    Spec 022 fixes it on both surfaces by comparing `updated_at`, with the regression seen
    failing first (tasks T053a-T053d).
-->

<!--
Sync Impact Report
Version change: 4.1.0 -> 4.2.0 (MINOR - a new principle is added. No existing principle
is removed or redefined, matching the 3.1.0 -> 3.2.0 precedent for adding a principle.
Note honestly that current code does NOT yet satisfy the new principle's client-identity
rule - see Follow-up TODOs. The amendment states the standard; spec 018 brings the code
to it.)

Trigger: spec 018 (Configurable Rate Limits). Six throttles were compiled into the API as
constants, so retuning any of them required a rebuild and a redeploy. A 9-agent review of
that spec also established that no governance document bound throttling at all: the spec
had claimed this project "already demands" of throttling what Principle VII demands of the
cache, and that claim was not granted by any binding text. This amendment makes it true
rather than deleting the claim.

Added principles:
  - IX. Request Throttling as Configurable, Killable Protection (NON-NEGOTIABLE) -
    deliberately mirrors Principle VII's shape, because a throttle and a cache are the
    same kind of thing constitutionally: an operator-controlled subsystem that must be
    removable without changing what the system computes. Eight MUST rules covering
    configurability, the two-granularity kill switch, substitution-not-skipping, the
    unforgeable-client-identity floor, startup validation, disposable per-instance state,
    never being authoritative for correctness, and documenting the blast radius.

Modified sections:
  - Principle VIII, acceptance-gate bullets - a "Both throttling modes" bullet added
    alongside "Both cache modes", naming E2E_RATE_LIMIT_ENABLED. It also carries an
    isolation requirement the cache bullet needs no analogue of: throttle state is keyed
    per client and process-local, so one scenario draining an allowance would otherwise
    refuse an unrelated one.
-->

<!--
Sync Impact Report
Version change: 4.0.0 -> 4.1.0 (MINOR - materially expanded guidance. No principle is
removed or redefined and nothing compliant under 4.0.0 becomes non-compliant: the email
is still exactly one, to exactly the same address, still carrying every ticket in the
order in a single PDF. What changes is that the receipt - which 4.0.0 already required
to travel "together with" that PDF - now also travels as its own detachable document.
A buyer who received a compliant email under 4.0.0 receives a superset under 4.1.0.)

Trigger: spec 016 (Receipt + E-Ticket Email Attachments). The itemized proof of payment
existed only as HTML inside the email body, so a buyer needing it for reimbursement or
an expense claim had nothing to file or forward on its own.

Modified sections:
  - Critical Data Flow Rules, ticket-generation bullet - delivery carries exactly TWO
    attachments: a Payment Receipt document and the single E-Ticket document holding
    every ticket. The receipt stays in the body as well. Two constraints are stated
    rather than left implicit: the E-Ticket document carries no monetary figure (which
    is also what dissolves the per-ticket-price problem for bundle-issued tickets), and
    neither document may be sent without the other - a render failure sends nothing, so
    email_sent stays FALSE and resend stays armed.

Added principles: none. Removed sections: none.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - PRD.md - UPDATED WITH THIS CHANGE: SS1.4's delivery bullet names two attachments.
  - ARCHITECTURE.md - UPDATED WITH THIS CHANGE: the post-payment sequence note names
    both documents.
  - SCHEMA.md - no impact, and this was verified rather than assumed: spec 016 adds no
    column, table, or migration. Every value the three surfaces render already had a
    column; the only newly READ ones (orders.updated_at, payments.payment_type,
    ticket_types.description, packages.description) were already stored and already
    selected or trivially selectable.

Templates requiring follow-up: none. The plan template's Constitution Check already
carries the Principle VIII row this change exercises.

Follow-up TODOs: none. Principle VIII is satisfied in the same change: the guest journey
spec now reads the delivered message off Mailpit and asserts the two-attachment outcome
and the per-ticket page count, which orders.email_sent alone could never observe.
-->

<!--
Sync Impact Report
Version change: 3.4.0 → 4.0.0 (MAJOR — the fee-presentation rule is redefined in the
opposite direction: behavior compliant under 3.4.0 — the form-filling step showing the
fee-inclusive grand total — is non-compliant under 4.0.0. Same reasoning the 2.0.0 and
3.0.0 bumps recorded: a reversal is a backward-incompatible redefinition, not expanded
guidance. 2.1.0 took MINOR for this same bullet precisely because it added guidance
without redefining an existing rule; that justification no longer applies.)

Trigger: clarification of 2026-08-12 (recorded in specs/011-order-buyer-info spec.md,
Clarifications): the order page's summary "includes the fee, it's supposed to be raw,
only on the checkout page the fee will be added on the total_amount". 2.1.0 suppressed
the itemized rows on the form-filling step but left the fee-inclusive figure standing,
so the guest committing to Continue to Payment was shown a total whose breakdown that
same rule had just removed. The figure now matches what the step can account for — the
ticket subtotal — and the grand total first appears on the awaiting-payment step, where
its breakdown appears with it.

Modified sections:
  - Critical Data Flow Rules, fee-presentation bullet — the form-filling step shows the
    pre-fee ticket subtotal, not the grand total, and no fee-inclusive figure appears
    before the awaiting-payment step. The "includes all taxes and fees" note is replaced
    by one stating that taxes and fees are added at the next step, because the old
    wording above a fee-free figure understates what the guest will be charged. The
    heading stays "Total Payment" on both steps; the note carries the distinction. The
    null-subtotal fallback (orders predating fees) is stated rather than left implicit.
    The display-only clause is strengthened, not weakened: the frozen `order_fees` math,
    the stored total, the amount charged, and the gateway's gross amount are all
    explicitly unchanged.

Added principles: none. Removed sections: none.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - No impact — verified rather than assumed: `grep -i fee` returns nothing in
    ARCHITECTURE.md or PRD.md, and SCHEMA.md describes only the `fees` / `order_fees`
    tables, which a display rule does not touch. This is the same finding the 2.1.0
    report recorded for this bullet.
  - spec 011 (specs/011-order-buyer-info) FR-016 plus new FR-016a/b/c, User Story 4, and
    SC-005 / SC-005a amended in the same change, as 2.1.0 did for this bullet.

Templates requiring follow-up: none.

Follow-up TODOs: none for governance. Principle VIII leaves the implementation change
owing an `e2e/` scenario asserting the form-step figure equals the subtotal while the
awaiting-payment figure equals subtotal + fees; the guest journey asserts no order-page
total today, so nothing there would currently catch a regression.
-->

<!--
Sync Impact Report
Version change: 3.3.0 → 3.4.0 (MINOR — materially expanded guidance. No principle is
removed or redefined: the admission-window outcomes govern a case the previous
enumeration simply did not contemplate, and every ticket that validated before this
amendment still validates the same way, because migration 0014 backfills each ticket
type's window from its parent event.)

Trigger: spec 015 (Per-Ticket Event Dates). `ticket_types` gains an `event_start` /
`event_end` pair — when a ticket ADMITS its holder, as distinct from the `sales_start` /
`sales_end` pair that says only when it can be bought. A three-day festival's Day 1 and
Day 2 passes previously both advertised, and both printed, the parent event's opening
date.

Modified sections:
  - Critical Data Flow Rules, admin ticket validation — the outcome set grows from
    three to five. `Not yet valid` and `Expired` join `Valid`, `Already Used` and
    `Invalid`, with an explicit precedence and an explicit statement that the window
    admits no tolerance. The irreversibility of `Used` is unchanged.
  - Critical Data Flow Rules — a new bullet on which date each surface names: a
    ticket's date comes from its ticket type, an event's from the event.

Templates requiring updates: none. The plan template's Constitution Check already
carries the Principle VIII row this change exercises.

Follow-up TODOs: none. `PRD.md` §1.4 and `SCHEMA.md` are updated in this same change,
as Governance requires.
-->

<!--
Sync Impact Report
Version change: 3.2.0 → 3.3.0 (MINOR — materially expanded guidance. No principle is
removed or redefined and nothing compliant under 3.2.0 becomes non-compliant: the new
paragraph governs a webhook outcome the previous text simply did not contemplate.)

Trigger: merge of feat/payment. That branch was cut from 3.0.0 and authored two
amendments of its own, numbered 3.0.1 (PATCH — Midtrans → Manjo in the Technology Stack
and Principle V) and 3.1.0 (MINOR — settle-on-expiry). Meanwhile main took 3.1.0 for the
Redis read cache and 3.2.0 for the e2e acceptance gate, so the branch's 3.1.0 collides
with a different amendment. This merge re-versions both branch amendments onto the head
of the 3.2.0 line as a single 3.3.0; their substance is unchanged and is restated below.
The superseded 3.0.1 and 3.1.0 branch reports are not retained separately — this entry
replaces them.

Modified sections:
  - Principle IV (Transactional Integrity & Idempotency) — added the settle-on-expiry
    case: a completed-payment webhook for a self-expired order settles it and
    re-deducts its quota in the same transaction, all-or-nothing across every ticket
    type held; a shortfall changes nothing and still answers 200; a gateway-rejected or
    gateway-cancelled order is never settled this way; and no non-webhook path may move
    an order to `PAID`. The existing enumeration of quota-*restoring* outcomes
    (`expire`, `cancel`, `deny`, `failure`) is unchanged. Rationale extended.
  - Principle V (Payment Gateway Abstraction) — the example provider is updated, and
    `VerifyWebhook`'s parameter is noted as the presented credential rather than a body
    signature. The method keeps its name and its role: authenticate an inbound
    notification and normalise it. The Manjo contract carries no signature at all — the
    gateway presents a bearer token — so the parameter reflects reality while the
    interface the principle mandates is unchanged. `FetchStatus` was never named by this
    principle and its removal is therefore not a deviation.
  - Technology Stack Requirements, Payment bullet — the concrete implementation is the
    Manjo gateway over plain HTTP REST, with wire shapes from the shared `cdtc` contract
    module. No vendor SDK is or was a dependency. The Infrastructure bullet keeps the
    PostgreSQL + Redis wording introduced at 3.1.0; the two amendments are orthogonal.

Added principles: none. Removed sections: none.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - ARCHITECTURE.md — follow-up in the implementation change: the order lifecycle gains
    an `EXPIRED → PAID` edge, the first transition out of a terminal state in this
    system.
  - PRD.md — UPDATED WITH THIS MERGE: §1.2 Tech Stack Payment names the Manjo gateway.
    The Redis Infrastructure and Cache bullets from 3.1.0 are retained.
  - SCHEMA.md — no impact. No schema change and no product-surface change: the recovery
    is a business process run outside the app, and this system gains only two read-only
    admin views.
  - README.md is not named by the Governance clause but described the withdrawn
    Admin → Reconciliation screen and the old `MIDTRANS_BASE_URL` override; both are
    swept in this merge.

Deferred items: none.

Previous report (3.1.0 → 3.2.0) follows.

Version change: 3.1.0 → 3.2.0 (MINOR — a new principle is added; no existing principle
is removed, weakened, or redefined. Nothing compliant under 3.1.0 becomes non-compliant
in behavior: Principle VIII binds the delivery process, not the running system. It does
make an existing informal practice mandatory, which is exactly the "materially expanded
guidance added" case the versioning policy assigns to MINOR.)

Trigger: user direction of 2026-08-11. The `e2e/` Playwright UAT suite exists and covers
the full purchase journey, the admin console, and cache coherence, but no governance
document mentioned it. An agent or contributor reading this constitution, PRD.md,
ARCHITECTURE.md, or the root README would finish a feature or a bugfix without ever
learning the suite was there — and a suite nobody is told to run is a suite that rots
into a permanent red. This amendment makes awareness structural rather than incidental.

Added principles:
  - VIII. End-to-End Acceptance Coverage (NON-NEGOTIABLE) — `e2e/` is the acceptance
    gate for every change touching a covered flow. The suite MUST be green before merge;
    a change altering observable behavior MUST update it in the same change; a bugfix in
    a covered flow MUST add a scenario that fails before the fix and passes after; the
    payment provider is the only substitution permitted, and tests MUST NOT write order
    state directly; the suite MUST pass with the Principle VII cache both on and off.

Modified sections:
  - Technology Stack Requirements — added a Testing bullet naming the three tiers (Go
    unit + database-backed, frontend Vitest, `e2e/` Playwright) and pointing at
    Principle VIII for when each is mandatory. No existing bullet changed.
  - Governance — the pre-merge check now explicitly names the e2e suite alongside the
    spec/plan/PR review that was already required.

Removed sections: none.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - ARCHITECTURE.md — UPDATED WITH THIS AMENDMENT: new §3.9 "End-to-End Acceptance Suite
    (UAT)" documenting the test topology (real browser → real Next.js → real Go API →
    real PostgreSQL and Redis, with the gateway replaced at the network boundary), the
    port offsets, and the rule that settlement arrives as a signed webhook rather than a
    direct database write.
  - PRD.md — UPDATED WITH THIS AMENDMENT: §1.2 Tech Stack gains a Testing bullet. No
    functional requirement or scope boundary changes; the suite verifies §1.4, it does
    not extend it.
  - SCHEMA.md — no impact. The suite adds no column, table, or constraint. It TRUNCATEs
    the application tables of a disposable local database and deliberately preserves the
    migration-seeded master data (`genders`, `order_statuses`).

Non-governance documents updated in the same change, because they are where an agent
actually looks first:
  - AGENTS.md (new, repository root) + CLAUDE.md pointer — mirrors the existing
    frontend/AGENTS.md + frontend/CLAUDE.md convention, so the e2e obligation loads into
    every agent's context automatically instead of depending on someone reading this file.
  - README.md — the Tests section now lists all three tiers instead of two.
  - .specify/templates/plan-template.md — Constitution Check gains an explicit e2e gate.
  - .specify/templates/tasks-template.md — the Polish phase now requires an e2e task for
    any user-visible flow, so generated task lists carry the obligation forward.

Deferred items: none. No placeholder tokens remain in this document.

Templates requiring follow-up: none — both affected templates are updated in this change.

Previous report (3.0.0 → 3.1.0) follows.

Version change: 3.0.0 → 3.1.0 (MINOR — a new principle is added and Principle VI's
prohibition list is narrowed. This is deliberately NOT a MAJOR bump: nothing that was
compliant under 3.0.0 becomes non-compliant under 3.1.0. Removing an item from a
prohibition list only widens what is permitted; the 2.0.0 and 3.0.0 bumps were MAJOR
because they reversed a mandate and made previously-correct behavior wrong, which is not
the case here. The new Principle VII adds binding constraints, but only on a capability
that did not previously exist in the system.)

Trigger: user direction of 2026-08-10 — event lists, ticket_type lists, and order lists
are the most frequently read data in the product and should be served from a Redis cache
kept correct by refresh-on-write. Constitution 3.0.0 named Redis in Principle VI's
out-of-scope list and restricted infrastructure to PostgreSQL only, which blocked
specs/014-redis-list-cache at the specification stage. This amendment unblocks it under
narrow, enumerated conditions rather than by lifting the restriction wholesale.

Added principles:
  - VII. Cache as a Disposable Read Accelerator (NON-NEGOTIABLE) — Redis is admitted as
    a read cache only. PostgreSQL remains the sole source of truth; no data may exist
    only in Redis; the enumerated cacheable surfaces are closed; invalidation is
    commit-triggered, not TTL-driven; the cache is never authoritative for quota; cache
    calls are forbidden inside order-writing transactions (same row-lock reasoning as
    Principle IV); the system fails open when Redis is down.

Modified sections:
  - Principle VI (Guest-First MVP Scope Discipline) — "Redis" removed from the
    out-of-scope enumeration and replaced with a pointer to Principle VII, which
    re-prohibits every Redis use other than the read cache. Redis Cluster, Redis as a
    primary/only store, and Redis-backed queues, sessions, locks, and pub/sub remain out
    of scope. Every other item in the list is unchanged.
  - Technology Stack Requirements, Infrastructure bullet — Docker Compose now provisions
    PostgreSQL and Redis; Redis is declared a soft dependency that the API MUST start
    without.

Removed sections: none.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - PRD.md — UPDATED WITH THIS AMENDMENT: §1.2 Tech Stack Infrastructure is now
    "Docker, Docker Compose (PostgreSQL, Redis)" with a new Cache bullet naming the three
    cached list families; §1.6 Out of Scope drops the bare "Redis" entry and gains the
    same carve-out paragraph used in Principle VI. §1.1's "Redis Cluster" reference is
    left as written — multi-node topology remains out of scope and the sentence is still
    accurate.
  - ARCHITECTURE.md — MUST be updated in the implementing change: Redis added as a
    component alongside PostgreSQL, the refresh-on-write invalidation flow documented
    (which write paths invalidate which cached surfaces, and that invalidation runs after
    commit and outside the transaction), and the fail-open read path described. The three
    existing sequence diagrams (~lines 140, 200, 296) are unaffected — none of them
    depicts a list read.
  - SCHEMA.md — no impact. This amendment adds no column, table, or constraint, and the
    cache stores DTO-shaped list responses, not rows.

Deferred items: none. No placeholder tokens remain in this document.

Templates requiring follow-up: none.

Downstream: specs/014-redis-list-cache is unblocked and may proceed to /speckit-plan. Its
FR-001..FR-003 (cacheable surfaces), FR-006..FR-011 (commit-triggered invalidation),
FR-012..FR-013 (never authoritative for quota; fail open), and FR-021 (kill switch) were
checked line-by-line against Principle VII and are consistent with it. Its Status line
still reads "BLOCKED on constitution amendment" and its Dependencies section still calls
the amendment blocking; both are stale as of this amendment and should be cleared when
that spec is next touched.

Previous report (2.1.0 → 3.0.0) follows.

Version change: 2.1.0 → 3.0.0 (MAJOR — the delivery mandate is redefined a second
time, in the opposite direction: behavior compliant under 2.x — one email per
distinct holder address — is non-compliant under 3.0.0. Same reasoning as the
2.0.0 bump: a reversal is a backward-incompatible redefinition, not expanded
guidance.)

Trigger: clarification of 2026-08-06 (recorded in specs/011-order-buyer-info
spec.md, Clarifications): the buyer is ticket holder 1, i.e. the first holder
form IS the buyer information, and "Buyer is the only one that gets invoice and
tickets, not the others". Delivery therefore returns to exactly one email — the
rule 1.1.1 held — while everything else spec 011 introduced (holder forms with no
separate buyer form, primary contact derived from the first canonical slot,
gender_id FK, the three-column buyer snapshot) stands unchanged.

Note for future readers: 2.0.0 moved this rule to per-holder fan-out and 3.0.0
moves it back. The intermediate state was implemented and then reverted inside a
single working session; the holder email addresses are still collected and stored
as holder identity, so widening delivery again later is a delivery-layer change
only, not a data-capture one.

Modified sections:
  - Critical Data Flow Rules, ticket-generation bullet — delivery is one email to
    the order's buyer (the primary-contact snapshot `orders.buyer_email`, i.e. the
    first holder form's address) carrying every ticket in the order as a PDF plus
    the receipt. No email is sent to the other holders' addresses.
    `orders.email_sent` is set after that one email is delivered.

Added principles: none. Removed sections: none.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - PRD.md — follow-up in the implementation change: §1.4 "Payment & Delivery"
    returns to one email to the buyer (it was rewritten for per-holder delivery
    under 2.0.0).
  - ARCHITECTURE.md — follow-up in the implementation change: the delivery
    sequence diagram returns from per-holder fan-out to a single send.
  - SCHEMA.md — no impact; no column changes.

Templates requiring follow-up: none.

Previous report (2.0.0 → 2.1.0) follows.

Version change: 2.0.0 → 2.1.0 (MINOR — new guidance added to Critical Data Flow
Rules; no existing rule removed or redefined)

Trigger: user direction during the spec 011 design iteration (2026-08-06): the
Order Summary panel on the order page's form-filling (registration) step shows
only the grand Total Payment — the itemized fee breakdown does not belong on
that step. The awaiting-payment step's summary and the receipt email keep the
full itemization; the frozen per-order fee math (order_fees) is untouched.

Modified sections:
  - Critical Data Flow Rules — added the fee-presentation bullet (form-step
    summary shows the grand total only, labeled as including taxes and fees;
    itemized Ticket Total / per-fee rows remain on the awaiting-payment summary
    and in the receipt email).

Added principles: none. Removed sections: none.

Governance-document sync (ARCHITECTURE.md, PRD.md, SCHEMA.md):
  - No impact — none of the three documents describes the summary panel's fee
    rows; this is a display rule with no flow, product-scope, or schema change.
  - spec 011 (specs/011-order-buyer-info) FR-016/US4 amended in the same change.

Templates requiring follow-up: none.

Previous report (1.1.1 → 2.0.0) follows.

Version change: 1.1.1 → 2.0.0 (MAJOR — backward-incompatible redefinition of a
binding rule: the Critical Data Flow Rules delivery mandate is reversed, so
behavior compliant under 1.1.1 — one email to the buyer with all tickets — is
non-compliant under 2.0.0. No Core Principle is removed, but the versioning
policy's MAJOR criterion, backward-incompatible redefinition, is the honest fit;
MINOR's "materially expanded guidance added" does not describe a reversal.)

Trigger: spec 011 (specs/011-order-buyer-info) removes the separate buyer contact
form from the order page: identity is collected as one holder form per standalone
ticket / per bundle unit, the topmost form's holder is the order's primary contact,
and post-payment delivery becomes per-holder (spec FR-012). The Critical Data Flow
Rules bullet mandating "exactly one email is sent to the buyer containing all
tickets as a PDF" directly conflicted with that and is redefined. The
one-Ticket-per-Attendee half of the bullet is unchanged, as is Principle IV's
non-blocking dispatch and email_sent-after-delivery rule (delivery now means every
recipient email, not one).

Modified sections:
  - Critical Data Flow Rules, ticket-generation bullet — delivery is now one email
    per distinct holder email address (tickets grouped by attendees.email so a
    bundle unit's identical rows collapse into one message), each carrying that
    holder's tickets as a PDF plus the receipt; orders.email_sent is set only
    after every recipient email is delivered. orders.buyer_* columns remain as
    the denormalized primary-contact snapshot (the topmost form's holder).

Added principles: none. Removed sections: none.

Governance-document sync (Governance clause: ARCHITECTURE.md, PRD.md, SCHEMA.md
MUST be kept in sync with any amendment):
  - PRD.md — UPDATED WITH THIS AMENDMENT: §1.4 "Checkout & Order" (buyer info
    entry → per-holder forms, topmost form = primary contact) and "Payment &
    Delivery" (1 Email to Buyer → one email per distinct holder address with
    that holder's PDF + receipt).
  - ARCHITECTURE.md — follow-up in the implementation change (documents the
    running system): BOTH sequence diagrams, not just delivery — the
    booking/checkout diagram (~line 166 "Fill buyer + visitor forms" and ~line
    169 "TX-D — save buyer + attendee details" → holder forms only, TX-D saves
    attendee details + primary-contact snapshot) AND the delivery diagram
    (~lines 189-237: single email → per-holder fan-out, email_sent after all
    recipients).
  - SCHEMA.md — follow-up in the implementation change: buyer-column comments
    (~lines 103, 111, 114) re-documented as "primary contact — snapshot of the
    topmost holder form (spec 011)"; buyer_dob/buyer_gender and the attendees
    gender storage change ship with spec 011's migration and must be reflected
    in the same change.

Templates requiring follow-up: none.

Previous report (1.1.0 → 1.1.1) follows.

Version change: 1.1.0 → 1.1.1 (PATCH — wording only, no semantic change)

Trigger: spec 008 (e2e purchase flow) split the single-call checkout into the two-phase
guest flow and renamed the guest endpoints (research R10, clarification 2026-08-05).
Principle IV named `POST /api/v1/checkout` literally; that path no longer exists. The
transactional rule itself transfers unchanged: the order-creating transaction is now
`POST /ticket/book` (TX-B: order + order_items + attendee slots + quota deduction), and
the gateway call sits behind `POST /ticket/checkout/:order_id`, still outside any
row-locking transaction.

Modified sections:
  - Principle IV — replaced the literal `POST /api/v1/checkout` reference with the
    booking/checkout endpoints; no rule added, removed, or weakened.

Templates requiring follow-up: none.

Previous report (1.0.0 → 1.1.0) follows.

Version change: 1.0.0 → 1.1.0 (MINOR — materially expanded guidance, no principle removed
or redefined; all 1.0.0 rules remain in force unchanged)

Trigger: a cross-artifact review of specs/001-003 against PRD.md, ARCHITECTURE.md, and
SCHEMA.md found five critical defects. Three of them traced back to ambiguities this
document left open rather than to spec-authoring mistakes, so they are closed here to
prevent recurrence.

Modified sections:
  - Principle IV (Transactional Integrity & Idempotency) — added the prohibition on
    external network calls inside the checkout transaction; added `failure` to the
    enumerated webhook statuses that restore quota.
  - Principle VI (Guest-First MVP Scope Discipline) — clarified that "associated Order"
    means referenced by `order_items` OR `attendees` (both are ON DELETE RESTRICT).
  - Technology Stack Requirements — recorded that no object storage exists in this MVP
    and QR images are therefore generated on demand.
  - Critical Data Flow Rules — added the quota-is-remaining rule.

Added principles: none. Removed sections: none.

Deferred items resolved: RATIFICATION_DATE set to 2026-07-31, the date this constitution
was first adopted. Correct it if the project's actual adoption predates that.

Templates requiring follow-up: none. specs/001-003 were already updated to match every
rule below before this amendment was written.
-->

# Event Ticketing MVP Constitution

## Core Principles

### I. Modular Monolith (NON-NEGOTIABLE)
The backend MUST be structured as a domain-driven Modular Monolith, not a layer-first
(MVC) monolith. Business logic MUST live under `internal/<domain>/` with domains limited
to: `admin`, `event`, `order`, `payment`, `ticket`, `notification`, `auth`, `points`.
Shared, non-domain utilities (DB connection, config, logger) belong in `pkg/`. SQL schema
sources live in `migrations/` and are the basis for `sqlc` generation.
`auth` owns authentication, sessions, users, roles, permissions and role assignments —
renamed from `identity` by amendment 6.11.0, which also settled that it stays ONE domain
rather than splitting authentication from identity: the per-request resolve query touches
every one of those tables, and splitting them would put a cross-domain read on the hottest
path in the product, which the bullet above forbids joining across. `points`
owns visitor balances, the append-only ledger of Principle XI, and any ranking derived from
it. The list remains CLOSED: these two are added by amendment, as any further domain must
be. Where the Tenant and Booth organisations live is deliberately NOT settled here — it is
an architectural placement question, and Principle II already governs the boundary
whichever domain owns them.
Rationale: The MVP intentionally avoids microservices, but the codebase must remain
cleanly decomposable into services later without a rewrite.

### II. Domain Isolation
Domains MUST NOT import another domain's repository, and MUST NOT execute SQL JOINs
across tables owned by different domains for write/update operations. Cross-domain
reads needed by a domain's business logic (e.g., `order` checking `event` quota) MUST
go through a Go interface injected into the consuming domain's service (e.g.,
`EventProvider.CheckAndDeductQuota`), never a direct repository import.
Rationale: Preserves domain boundaries so each domain can be extracted into an
independent service later; prevents hidden coupling through the database.

### III. DTO Isolation
`sqlc`-generated database structs MUST NOT be returned in HTTP responses. Every domain
MUST define its own `dto.go` describing the exact JSON shape returned to clients.
Rationale: Decouples the wire contract from the storage schema so either can evolve
independently.

### IV. Transactional Integrity & Idempotency
Booking (`POST /api/v1/ticket/book`) MUST wrap creation of `orders`, `order_items`,
`attendees`, and the atomic deduction of `ticket_types` quota in a single SQL
transaction (`BEGIN ... COMMIT`), passed explicitly or via context as `pgx.Tx`.
No order-writing transaction — booking's, or checkout's
(`POST /api/v1/ticket/checkout/:order_id`) form-saving one — may contain any external
network call: notably the payment gateway's `CreateTransaction`, which MUST be invoked
only after the transaction has committed, with its result persisted by a subsequent
short transaction and a failed call compensated without losing the guest's hold or
saved forms.
Payment webhook handlers MUST be idempotent: if an order's status is already `PAID`,
the handler MUST return `200 OK` immediately without reprocessing. Webhooks receiving
`expire`, `cancel`, `deny`, or `failure` MUST atomically update order status to
`EXPIRED`/`CANCELLED` and restore the deducted quota in `ticket_types`. Post-payment
work (PDF generation, QR generation, SMTP dispatch) MUST run in a non-blocking
goroutine so the webhook responds `200 OK` instantly; `email_sent` MUST be set only
after successful delivery.
A webhook reporting a completed payment for an order the system itself expired MUST
settle that order, and settling MUST **re-deduct** its quota in the same transaction as
the status change — the one webhook outcome that takes quota rather than restoring it.
The re-deduction is all-or-nothing across every ticket type the order holds: if any is
short, nothing moves, the order's status is unchanged, no tickets are issued, and the
handler still answers `200 OK` (a body may carry the refusal; the status code may not,
because a retry would fail identically). An order the *gateway* rejected or cancelled
MUST NOT be settled this way — only the system's own expiry verdict is reversible.
No order that has a payment session MAY reach `PAID` by any path other than a gateway
webhook. That rule is absolute and unchanged: wherever money is owed, exactly one
authority — the gateway's notification — decides that it arrived.
`PAID` additionally carries orders that were never payable. A **free registration**
(spec 022) writes a zero-total order directly at `PAID`, never opening a payment session,
never calling the gateway, and never writing a `payments` row. The two origins of `PAID`
MUST remain distinguishable, and that distinction is **derived, not stored**: an order is
registration-originated exactly when it carries a line for a ticket type that is not
guest-visible. Containment guarantees such a type can never be bought or bundled, so one
such line can only have come from the registration path. Every surface that reports
revenue MUST apply that derivation; the status alone MUST NOT be read as evidence money
moved. Such an order MUST carry a
total of zero and no `order_fees`; MUST deduct quota through the same atomic, row-locked
`UPDATE` this principle already mandates, inside one transaction with its `orders`,
`order_items` and `attendees` rows; and MUST obey the no-network-call and no-cache-call
rules above without exception. A registration-originated order MUST NOT be reachable by
any webhook, MUST NOT be swept by the expiry sweeper, and MUST NOT restore quota.
Rationale: Prevents overselling, double-processing of payments, and slow/blocked
webhook responses that payment providers may retry or flag as failing. The
no-network-call rule exists because the quota-deducting `UPDATE` holds a row lock
until commit: a gateway round-trip inside that transaction would serialize every
concurrent buyer of the same ticket type behind it, collapsing checkout throughput to
roughly one order per gateway round-trip.
The settle-on-expiry rule exists because a lost notification is not hypothetical: a
gateway's automatic retry budget is finite, so an outage that outlasts it strands a
guest who genuinely paid. The recovery is to ask the gateway to redeliver, which means
the *notification* path — not a second, staff-only path — has to be able to finish the
job. Requiring that recovery run through the same webhook code every ordinary purchase
exercises is the whole point: a rescue path used once a month is a path nobody knows is
broken. Making it all-or-nothing keeps the no-overselling guarantee intact when the
seats have since been resold, and confining every *payable* order to the webhook route
keeps exactly one source of payment truth.
The registration carve-out is granted because the invariant it appears to break is not
the one that was ever load-bearing. What `PAID` had to guarantee was: *no order is
treated as settled unless the gateway said so*. A free registration is never settled,
because nothing was ever owed — there is no payment to confirm, no gateway that could
confirm it, and no second source of truth to disagree with. What `PAID` actually means
across both origins is narrower and now stated plainly: **this order is final and its
tickets are issuable.** The alternative — a separate terminal status — was rejected
deliberately: issuance, ticket lookup, e-ticket rendering, resend, admin listing and
validation are all keyed on `PAID`, so a second issued-state would fan out into every one
of those read paths and leave a permanent trap for the next path that forgets it. The
honest cost is recorded rather than hidden: `PAID` alone no longer implies money moved,
which is precisely why the registration marker is mandatory rather than advisory. Any
surface reporting revenue MUST read that marker, not the status.

### V. Payment Gateway Abstraction
The `internal/payment` domain MUST expose a `Gateway` interface
(`CreateTransaction`, `VerifyWebhook`) so gateways can be swapped without modifying the
`order` domain. `VerifyWebhook` takes the credential the caller presented — a bearer
token, a signature, or whatever the provider's contract specifies — and its job is
unchanged either way: authenticate an inbound notification and normalise it onto a
provider-neutral shape.
Rationale: Keeps payment-provider-specific logic isolated and replaceable, consistent
with Domain Isolation (Principle II). This has been exercised: the initial Midtrans
adapter was replaced wholesale by the Manjo one (spec 012) with no change to the
`order` domain beyond removing a DTO field the new contract has no use for.

### VI. Guest-First MVP Scope Discipline
Ticket purchase MUST work end-to-end for unauthenticated guest users (browse → dynamic
attendee entry → checkout → pay → receive QR/PDF ticket by email) without requiring
account creation. Deletion of an `Event` or `Ticket Type` that has at least one
associated `Order` MUST be rejected with `400 Bad Request`; "associated" means
referenced by an `order_items` row OR an `attendees` row, since SCHEMA.md declares
`ON DELETE RESTRICT` on both foreign keys and guarding only one of them surfaces a raw
constraint violation instead of the required `400`. Features explicitly out of
scope for this MVP (microservices deployment, Kafka/RabbitMQ, Kubernetes, CQRS,
Event Sourcing, refunds, coupons, promotions, waiting rooms, queue systems, seat
selection, multi-currency, multi-language) MUST NOT be implemented unless this
constitution is amended.
`loyalty points`, `leaderboards` and `multi-organizer` were on that list and are removed
from it by amendment 6.8.0, admitted as a bounded carve-out and not as an open door. What
is admitted: visitor point balances, an operator population scoped per event, and a ranking
over those balances — all governed by Principle XI, which binds them more tightly than this
list ever did.
Amendment 6.10.0 additionally admits a **visitor-facing surface**: a public ranking, a
visitor-set display name, and a visitor's own self-service point earning. It is admitted as
an ASSERTED IDENTITY and explicitly NOT as an account — see Principle XII, which defines
what that identity may and may not do, and records the authentication weakness the product
accepted deliberately rather than pretending it away.
What is NOT admitted, and still requires a further amendment: points that can be spent,
redeemed, transferred or expired; any monetary or monetary-equivalent value attaching to a
point; a visitor identity that is trusted for anything beyond the points subsystem; and a
second organiser TENANCY — "multi-organizer" here means many operator populations inside one
deployment, never many isolated customers sharing one.
The guest-first rule above is unaffected and is load-bearing in the carve-out's design:
Principle XI forbids the purchase journey from moving points at all, so nothing a buyer
does can be made to depend on this subsystem.
Redis is admitted for exactly one purpose — the read cache defined in Principle VII —
and every other Redis use (primary or sole store, job queue, session store, distributed
lock, pub/sub, Redis Cluster or any multi-node topology) remains out of scope under this
principle, with one addition: amendment 6.11.0 admits **sessions as a Principle VII cache**,
never as a store — PostgreSQL still owns every session, and a Redis flush signs nobody out.
The leaderboard admitted above does NOT relax this: Principle XI requires its
ranking to derive from PostgreSQL — its points from the ledger and, since v9.0.0, its
membership from the ledger and the gate's admission record — and never from Redis. Amendment 6.9.0
grants the accelerator that 6.8.0 said would need its own amendment — per-email point totals
held in Redis and updated as interactions commit — and grants it as a Principle VII CACHE,
not as a second store. It is therefore still the one admitted Redis use, not a second one:
the totals are derived, rebuildable, and disposable, and a flush costs only latency. A total
that existed only in Redis, or that the ledger could not reproduce, remains forbidden.
Rationale: The MVP's goal is validation within a 5-day delivery window; scope creep
into enterprise/scale concerns directly threatens that timeline. The cache carve-out is
granted because it is additive and removable — it changes no schema, no wire contract,
and no business rule, and deleting it returns the system to its pre-cache behavior — so
it does not carry the timeline risk the rest of this list does.

### VII. Cache as a Disposable Read Accelerator (NON-NEGOTIABLE)
Redis MAY be used as a read cache in front of the product's highest-volume list reads,
subject to all of the following rules. Every rule is a MUST.

* **PostgreSQL remains the single source of truth.** No datum may exist only in Redis.
  Flushing Redis entirely MUST leave the system fully correct and MUST cost nothing but
  latency on the next read. Redis MUST NOT be used for writes, write-behind, deferred
  persistence, locks, queues, or pub/sub. **Sessions remain forbidden as a STORE and are
  admitted only as a CACHE by amendment 6.11.0**, under the surface rule below: a session may
  be cached, but one that exists only in Redis would be a datum this bullet forbids, and a
  flush that logged everyone out would be a cost this bullet says a flush may not have.
* **The cacheable surfaces are closed and enumerated.** Only *list* reads over these
  entity families may be cached, in both their public and their admin projections, and
  including filtered variants: `events`, `ticket_types`, ticket packages, `orders`,
  `attendees`, the `genders` master list, and the social platform master list
  (`master_social_media`). The guest-facing published event list and
  per-event `ticket_types` and package lists are the primary targets — they carry by far
  the highest read volume — and the admin lists are admitted because they are the same
  rows invalidated by the same writes, so excluding them would add an exception without
  removing any risk. `genders` is admitted on the opposite rationale: it is read on every
  holder-form and registration path and changes only when a migration changes it, making
  it the surface whose cached copy is least likely to be wrong. Both of its projections
  are covered — the active-only list a form offers, and the all-known list checkout
  resolves a retired value through — and they MUST remain separately correct, because
  collapsing them would either refuse a retired gender that checkout must accept or offer
  one that a form must not. The social platform master list is admitted on the SAME
  rationale as `genders` and not on a broader one: it is read on every guest page that
  renders a footer, and — while spec 024 admits no application write path for it — it can
  change only when a migration changes it. Unlike `genders` it has exactly ONE projection,
  because it is served by one query; a second projection MUST NOT be invented for symmetry
  with `genders`, since a key nothing distinguishes is a key that only splits the hit rate.
  The per-event social links are NOT admitted and are not master data: they are ordinary
  event-owned rows read on the single-record event detail path, which the sentence below
  keeps outside this list. Both master lists are admitted **by name and neither admits
  master data as a category**: `fees` and `order_statuses` stay outside this list — the
  first because it is read inside the order-writing transaction, where the rule below
  forbids a cache call outright, and the second because it is never read as a list at all.
  Nothing else
  may be cached: not single-record detail reads, not ticket lookup by `ticket_code`, not
  payment or checkout status, not the QRIS image. Adding a surface to this list requires
  amending this constitution.
  A SECOND further surface is admitted by amendment 6.11.0: the **session record** of
  Principle XIII. It is the first **single-record** read this principle has ever admitted, and
  that exception is stated plainly rather than smuggled in — the sentence above bars
  single-record detail reads, and this is one. It is admitted because a session is read on
  every protected staff request, is a single indexed row, and is never authored anywhere but
  PostgreSQL. Three constraints bound it and all are MUSTs: PostgreSQL remains authoritative,
  so a miss falls through and succeeds and a flush signs nobody out; **every revocation deletes
  the cached entry in the same operation as the row**, because a cached session outliving its
  row would reopen precisely the zero-window revocation guarantee Principle XIII exists to
  give; and the cache is never consulted for authorization data beyond the session's own
  existence and expiry — roles and permissions are read fresh, every time, forever.
  A THIRD further surface is admitted by amendment 11.0.0: the **signed brand-image link**
  (`brand_links`), the reusable read credential for one brand asset that Principle X admits.
  It is single-record, the second after the session record, and it is keyed by the **object
  key**, never by event. It is also the first surface whose entry stops being correct by TIME
  alone — its signature expires whatever PostgreSQL does, with no write for the invalidation
  rule below to trigger on — and that is stated plainly rather than smuggled in. Its
  constraints are all MUSTs. **Correctness is a read-time expiry check**: an entry is served
  only while its link has at least the minimum remaining life left, checked on every read, and
  an entry below that is treated as absent and replaced, never served; the entry's TTL only
  evicts entries nobody reads again and MUST NOT be what keeps a served link valid. It is
  **never invalidated**, because object keys are unique per upload: a replaced asset is a new
  key with a new entry on its next read, and which object is an event's current asset stays an
  uncached PostgreSQL read. It is **derived and flush-safe** — any entry can be signed again
  from its key, and a flush costs one fresh signature and one re-download per viewer; it
  **fails open**, a cache error meaning a fresh signature and a read that succeeds; it is
  **killable** with the rest of the cache, losing reuse and nothing else; and it is **never
  read or written inside a transaction** of any kind. **Evidence links — payment proofs and
  story screenshots — are excluded by name**: they are signed per read for the one staff
  member who asked, and MUST NOT be cached or reused. Its value, `{url, expires_at}`, is
  **shared-infrastructure data, not a domain DTO**: the object store's shared package writes
  it and no domain is involved, so the DTO rule below does not describe it. That rule's
  purpose — keeping `sqlc` structs, and with them the storage schema, out of the cache —
  still holds, because nothing of the schema is in it.
  ONE further surface is admitted by amendment 6.9.0: the **per-email point totals of
  Principle XI, and the ranking read over them**. It is admitted on a rationale unlike any
  above and the difference is the point — every other entry is a list the database can
  re-read cheaply, whereas a ranking is an aggregate over an append-only ledger that only
  grows, so the cost of recomputing it rises for the life of the event while the answer
  changes on every scan. It is admitted subject to the incremental-update rule below and to
  Principle XI, which keeps the ledger authoritative. What is NOT admitted: a total that
  exists only here, or a ranking PostgreSQL cannot reproduce from the ledger and the gate's
  admission record *(v9.0.0; it read "the ledger" alone until then)*.
* **Incremental update is admitted for the point-total surface, and for no other.** Every
  other cached surface is DISCARDED and refilled on the write that changes it. The point
  totals admitted above MAY instead be adjusted in place as each interaction commits, because
  discarding a total whose only recovery is a full ledger aggregate turns every write into the
  expensive read it was meant to avoid. A gate admission MAY likewise add its visitor to the
  ranking in place, at zero, under the same constraints *(v9.0.0)*. Four constraints make this
  an addition to the invalidation rule rather than an escape from it, and all four are MUSTs.
  The adjustment happens AFTER the write commits and outside its transaction, per Principle XI.
  Every total MUST remain rebuildable from the ledger alone, and the ranking's membership from
  the ledger and the admission record, on demand and at service start. A lost adjustment is a
  foreseeable drift rather than an impossibility, so the system MUST provide a reconciliation
  that recomputes from those records and reports what differed — an incremental counter with
  no way to check it is a number nobody can defend. And where the two disagree, PostgreSQL is
  right and the cached value is replaced, never the reverse.
* **Invalidation is triggered by an event, not by time.** Every committed write that
  changes cached data MUST invalidate the affected entries so the next read returns
  post-write content; a transaction that rolls back MUST NOT invalidate. This covers
  every write path, including admin CRUD, booking, checkout, payment webhooks
  (`settlement`/`capture`, `expire`, `cancel`, `deny`, `failure`), and any expiry sweep.
  A TTL MAY exist only as a backstop bounding the damage of a missed invalidation; TTL
  expiry MUST NOT be the mechanism by which the system becomes correct.
* **Service start is the triggering event for a surface with no write path.** A cached
  surface whose data cannot be written by the application at all — reachable only by
  migration, as `genders` is today — has no commit to trigger on, and would otherwise be
  left with expiry as its only means of ever becoming correct, which the rule above
  forbids. For that case, and only that case, the surface MUST be invalidated when the
  service starts, tying its freshness to the deployment that necessarily carries the
  migration. Four constraints make this an addition to the commit rule rather than an
  escape from it: the surface MUST be invalidated on commit as normal the moment any
  write path exists; a TTL remains a backstop and still MUST NOT be the mechanism of
  correctness; the startup invalidation MUST be scoped to the surface it concerns and
  MUST NOT discard others, which are expensive to rebuild and already correct by their
  own write-triggered invalidation; and a startup invalidation that cannot run because
  the store is unreachable MUST NOT prevent the service from starting — the fail-open
  rule below requires the API to start with the cache absent, and in that window the TTL
  backstop is what bounds the staleness.
* **The cache is never authoritative for inventory.** Quota and availability decisions
  MUST continue to be made by the atomic, row-locked `UPDATE` inside the booking
  transaction (Principle IV). A cached availability figure is a display value only; it
  MUST NOT gate, authorize, or short-circuit a sale.
* **No cache call inside an order-writing transaction.** Redis commands MUST NOT be
  issued between `BEGIN` and `COMMIT` of booking's or checkout's transaction. Rationale:
  identical to Principle IV's ban on gateway calls — the quota-deducting `UPDATE` holds a
  row lock until commit, so a Redis round-trip inside it would serialize every concurrent
  buyer of the same ticket type behind network latency. Invalidation runs after the
  commit returns.
* **Fail open.** Redis being unreachable MUST degrade performance only. Reads MUST fall
  back to PostgreSQL and succeed; writes MUST commit; no endpoint may return an error
  because of Redis. `/healthz` MUST report degraded — not failing — when Redis is down
  and PostgreSQL is up. The API MUST start and serve with Redis absent.
* **Swappable behind an interface, consistent with Principles II, III, and V.** Domain
  services MUST reach the cache through an injected interface (shared infrastructure
  under `pkg/`), never by importing a Redis client directly, so the store can be replaced
  or removed. Cached values MUST be the domain's own DTOs — `sqlc`-generated structs MUST
  NOT be serialized into the cache, since that would smuggle the storage schema into a
  second contract.
* **Killable by configuration.** A single configuration switch MUST disable caching and
  return the system to direct database reads with no other behavioral difference. The
  test suite MUST pass with caching both on and off.

Rationale: Event, ticket-type, and order lists are read far more often than they change
and dominate database load, so caching them is the highest-value performance change
available. The constraints above exist so this remains a removable accelerator rather
than a second system of record — the failure mode that would make the modular monolith
harder, not easier, to decompose later.

### VIII. End-to-End Acceptance Coverage (NON-NEGOTIABLE)
This project has exactly one **acceptance suite**: the Playwright suite that drives a real
browser against the real Next.js app, the real Go API, and real PostgreSQL and Redis. The
payment provider is the only substitution permitted, and it is replaced at the network
boundary so the API still speaks the gateway protocol and settlement still arrives as a
correctly signed webhook. Its location is recorded in Technology Stack Requirements, not
here: this principle binds what the suite is and what it demands, and moving a directory
must never read as weakening a gate. Every rule below is a MUST.

* **Green before merge.** No change merges with the suite failing. "Unrelated failure"
  is not an exemption — it is either a real regression or a broken test, and both are
  fixed before the merge, not after.
* **Who runs what.** An implementing agent runs ONLY the specs covering the feature it is
  working on — the file or files whose flows its change touched. The FULL suite, including
  the both-cache-modes and both-throttling-modes runs below, is executed by the MAINTAINER.
  This is a rule about who pulls the trigger and never about whether the gate applies: "green
  before merge" still means the WHOLE suite green. An agent MUST name the specs it ran, and
  MUST NOT report the acceptance gate as passed on the strength of a scoped run — a scoped
  pass is evidence about that feature and nothing else.

  The cost is stated rather than elided, because it is real: the failure this suite exists to
  catch is disproportionately the CROSS-SPEC one, where a change to one feature breaks
  another's flow. Nothing an agent runs will see that any more. It surfaces later, further
  from its cause, and to a person rather than to the agent still holding the context that
  would explain it. What is bought back is wall-clock — minutes per iteration, most of it
  re-proving flows the change did not touch.
* **Behavior change means suite change, in the same commit.** Any change to a covered
  flow that alters what a user can see or do MUST update the affected specs in that same
  change. Covered flows are: the guest purchase journey end to end (browse → select →
  terms → book → holder forms → QRIS → settlement → confirmation → issued tickets, plus
  ticket lookup, hold expiry, and webhook signature rejection and replay), the admin
  console (auth, order list, ticket validation including the irreversible `USED`
  transition, and the delete guard), and cache coherence per Principle VII. A change that
  leaves the suite green only because the suite never looked has not been verified.
* **A bugfix in a covered flow MUST add a scenario that fails before the fix.** Confirm
  it fails against the unfixed code. A regression test that was never seen red proves
  nothing about the bug it claims to pin.
* **A new user-visible flow MUST arrive with coverage.** Adding a surface outside the
  covered list without extending the suite requires the same explicit justification the
  Governance section demands of any other deviation.
* **No shortcuts through the back door.** Specs MUST NOT write order status, issue
  tickets, or mutate payment state directly in the database, and MUST NOT reach past the
  UI for anything the UI can do. Arrangement goes through the real API — those writes are
  also what invalidate the cache, so arranging through them keeps the setup honest. This
  permits the suite's own process to call the API directly, and any rule elsewhere in this
  document restricting who may call the API is a rule about the *browser*, never about the
  suite's arrangement path.
* **The suite stays separable from what it tests.** Wherever it lives, its dependencies,
  its type-checking and its artefacts MUST NOT enter the application's production build or
  deployed image, and the application's own test runner MUST NOT collect its specs. A gate
  that ships inside the thing it is gating is a gate that changes what it measures.
* **Both cache modes.** The suite MUST pass with the Principle VII cache enabled and
  disabled (`E2E_CACHE_ENABLED`), which is how that principle's kill-switch requirement
  is actually verified rather than merely asserted.
* **Both throttling modes.** The suite MUST pass with Principle IX's request throttling
  enabled and disabled (`E2E_RATE_LIMIT_ENABLED`), for the same reason. Scenarios whose
  entire subject is a throttle refusal are expected to skip themselves in the disabled
  run; every other scenario MUST run in both. Because throttle state is per-client and
  process-local, the suite MUST also isolate throttle scenarios so that draining one
  scenario's allowance cannot refuse an unrelated one.
* **Server components belong to this tier; client components do not.** In the frontend's
  **route tree** (`app/`), a **server component MUST NOT carry a unit test**, and a **client
  component MUST**. Outside the route tree the ordinary rule applies unchanged: a shared
  component is a unit whatever it renders on, and the tier split here is about PAGES —
  assembled from data, reached by a URL, and meaningless without both. The
  discriminator is the `"use client"` directive that Principle X's boundary already turns
  on — never a filename pattern. Not because a filename list is wrong today (measured
  2026-09-01: no `page.tsx` in the tree is a client component, so a glob would behave
  identically), but because the directive stays correct on the day one becomes a client
  component, and covers a server component colocated under the route tree under any other
  name.
  **Route handlers are not components and are excluded from this exemption: they keep their
  unit tests.** They are the application's own HTTP surface, holding query parsing, paging
  limits and session refusal — branching this suite walks only along its happy paths.
  This is NOT the relocation the bullet below forbids. That bullet is about avoiding work;
  this is about work that does not exist at the lower tier. A unit test of a server component
  either mocks the data layer, and then asserts that the mock returns what the mock was told
  to return, or renders a tree whose every interesting behaviour lives in the client
  components beneath it. There is no coverage to relocate.
  **Withdrawing tests MUST be reported honestly.** A module with no test leaves a coverage
  report entirely rather than counting as zero, so deleting tests can RAISE a reported
  percentage. Any change that withdraws tests under this bullet MUST record the measured
  before-and-after for every metric the gate tracks, and MUST NOT raise a coverage floor on
  the strength of a figure that moved because modules left the denominator.
* **Not a substitute for the lower tiers.** Go unit and database-backed tests and the
  frontend unit and component suite remain required where they already apply; this suite proves the
  assembled system, not each part. Correspondingly, a defect reachable only through the
  assembled system MUST be pinned here, not approximated in a unit test. The converse binds
  equally: coverage that belongs to a lower tier MUST NOT be relocated up into this one to
  avoid rewriting it.

Rationale: every earlier principle in this document constrains a boundary — domain,
DTO, transaction, gateway, cache. None of them observes the system as a buyer does, and
the failures that reach users are overwhelmingly integration failures between correct
parts. This suite is the only artifact that watches money move through the whole chain,
so its authority has to be structural: a test suite that is optional in practice
degrades to red and then to deleted, and the day it does, nothing is checking the
purchase flow at all.

### IX. Request Throttling as Configurable, Killable Protection (NON-NEGOTIABLE)
Every request throttle the API enforces — request-rate limiters, per-key cooldowns, and
concurrency caps alike — is subject to all of the following. Every rule is a MUST.

* **Thresholds are deployment configuration, never a build artifact.** No throttle
  threshold may exist only as a compiled-in constant. Every threshold MUST be settable
  from the deployment's environment, and every setting MUST default to the value the
  system shipped with, so a deployment that configures nothing behaves exactly as it did
  before the setting existed. Configuration is read at startup; changing it requires a
  restart, never a rebuild.
* **Killable by configuration, at two granularities.** A single master switch MUST
  disable all throttling. Each throttled surface MUST additionally carry its own switch,
  so one can be relieved without stripping the rest. The precedence between them MUST be
  defined in exactly one place: master off disables everything regardless of a surface's
  own switch; master on defers to it; unset means enabled.
* **Disabled means substituted, not skipped.** A disabled throttle MUST be replaced by a
  pass-through that allocates no throttle state — the same discharge Principle VII
  requires of the cache, where `CACHE_ENABLED=false` substitutes `cache.NoOp{}`. Routing
  MUST be otherwise unchanged: an unmatched path MUST answer identically in both modes.
* **A per-client throttle MUST key on an identity the client cannot forge.** The client
  address MUST be derived from the connection by default. A caller-supplied forwarding
  header MAY be honoured only from proxy addresses named in configuration. A throttle
  keyed on a value any caller can set is not a throttle, and MUST NOT be described as one
  in any specification, contract, or architecture document.
* **Invalid configuration refuses startup.** A malformed, negative, or lockout-producing
  value MUST be rejected at startup, naming the offending setting, alongside every other
  configuration problem in one pass rather than one per restart. A rejection MUST name
  the value that would make the configuration valid where one exists, so an operator is
  told what to set rather than only that they are wrong.
* **Throttle state is disposable and per-instance.** It MUST live in process memory,
  MUST NOT be persisted, and MUST NOT be moved to a shared store — PRD.md §1.6 keeps
  Redis to the Principle VII read cache alone. Each instance limiting independently is
  the accepted trade-off, and a restart discarding every allowance is correct behaviour,
  not a defect.
* **Never authoritative for correctness.** A throttle decides only whether a request is
  *admitted*. It MUST NOT gate, authorize, or short-circuit a sale, and MUST NOT be
  relied on as the enforcement of any inventory, payment, or authorization rule —
  Principle IV owns those. Disabling every throttle MUST leave the system correct, and
  cost nothing but exposure to load.
* **The blast radius of disabling MUST be documented where the switch is.** Several
  throttled surfaces are unauthenticated and expensive: booking holds quota, checkout
  opens a paid gateway session, the guest resend sends real mail, and the live-status cap
  is the only bound on held-open connections and their periodic database reads. The
  configuration documentation MUST state what each switch leaves exposed.

Rationale: throttles are the only protection standing in front of unauthenticated
surfaces that cost money, quota, and mail, and they are the protection most likely to be
wrong in production — too tight refuses real buyers during exactly the launch spike the
product exists for, too loose invites abuse. A threshold that can only be changed by
rebuilding is a threshold nobody will change in time. The constraints above exist so that
tuning is fast and safe, so that "off" is a real state rather than a claim, and so that a
limit which cannot actually be enforced is never documented as though it can.

### X. Frontend Rendering and Data Boundary (NON-NEGOTIABLE)
Principles I–III draw boundaries inside the backend. This one draws the equivalent
boundary in the frontend: what runs on the server, what runs in the browser, and what may
cross between them. Every rule below is a MUST.

* **The browser does not address the ticketing API.** Every read and every write is issued
  by the application server. The API's address and any credential MUST NOT be embedded in
  the JavaScript delivered to the browser, and exactly one server-side module may call the
  API. Browser-initiated fetching remains permitted, but only against this application's
  own endpoints. This is a rule about the *browser*, not about the acceptance suite, whose
  direct API arrangement Principle VIII requires.
  ONE further destination is admitted, added by amendment 6.8.0 and bounded to it: the
  browser MAY transfer a file directly to and from the object store admitted in Technology
  Stack Requirements, using a credential the application server mints per operation. That
  credential MUST be time-limited, single-purpose, and constrained to one object key, and its
  other bounds depend on which of two kinds it is *(v11.0.0; until then one clause bound both
  kinds, and read literally no read credential could satisfy it)*: an **upload** credential
  MUST also be constrained to one content type and one maximum size, and a **read** credential
  MUST also be constrained to `GET` alone. The application server MUST NOT hand the browser a
  standing credential, a bucket-wide one, or the store's own keys.
  The one exception to "per operation" is admitted by amendment 11.0.0, for brand objects
  alone: a read credential for a **brand asset** MAY be served to many viewers for up to its
  reuse window, and its lifetime MUST NOT exceed 7 days. It is reused only through Principle
  VII's signed brand-image link surface, and the content it opens is public by intent; a
  browser caches by address, so only a reused link lets it cache the image at all. An
  **evidence** read credential — a payment proof or a story screenshot — MUST still be minted
  per operation, for the one staff member who asked, and MUST NOT be reused. This admits a byte
  transfer, never an API: the object store MUST NOT be reachable from the browser for
  anything but the specific object that credential names, and the ticketing API's address
  and credentials remain unembeddable in delivered JavaScript exactly as above. Rationale:
  the alternative is relaying a multi-megabyte upload through the API process, which buys
  no boundary — the same bytes from the same browser reach the same store — and costs the
  API's memory and connection budget at exactly the moment operators are busiest.
* **The application server MUST identify the visitor to the API.** Once it is the only
  caller, every visitor otherwise arrives at the API from a single address, and per-address
  protections stop distinguishing anyone. The originating address MUST be forwarded, and
  the API MUST accept that assertion only from the application server. Rationale: without
  the first half, a guest is refused checkout because *other* guests are mid-payment;
  without the second half, the same change that makes the limits necessary makes them
  trivially evadable.
* **Mutations are server actions.** Every create, update and delete travels as a declared,
  server-executed action that validates its input against a shared schema and returns
  field-level errors. No other write path may exist. The direct object transfer admitted
  above is the single exception, and it is narrower than it looks: the browser writes
  BYTES to a location the server chose, under a credential the server minted, and that
  write changes no application state. The record that gives those bytes meaning — the row
  referencing them — is still created by a server action, and until it exists the object
  MUST be unreachable from every application surface and MUST be swept. An object nothing
  references is not a mutation that escaped review; it is litter.
* **Every action authorizes itself.** An action is a reachable endpoint; being rendered
  onto an authenticated page authorizes nothing. Render-time gating is not a security
  boundary.
* **The session is held where page script cannot read it, and the trade is completed.**
  The admin credential MUST live in a cookie unreadable by scripts, never in browser
  storage. That change removes a script-reading exposure and creates a request-forgery one,
  so it MUST arrive with its counterpart: a same-site policy that withholds the credential
  from cross-site writes, and origin verification on every write. Adopting the first half
  alone is prohibited, because it presents as a security improvement while being a lateral
  move at best.
* **Route protection is decided before rendering.** No markup, data, or code belonging to a
  protected route may be transmitted to an unauthenticated requester. The request-time
  gatekeeper owns *authentication* redirects only; redirects that depend on domain data
  belong with the code that already holds that data. The gatekeeper MUST NOT evaluate a
  session for public routes at all — the guest journey is guest-first by Principle VI, and
  the correct cost of checking a credential it does not have is zero.
* **Route entry points are server-rendered**, with a streamed shell or loading boundary
  rather than a client-side spinner. A prerendered shell MUST NOT contain live inventory,
  price, order status or ticket state — Principle VII forbids a cached availability figure
  from gating a sale, and a reusable shell holding one is exactly that.
* **Server-side failures MUST be observable.** Once calls move off the browser they fail
  where nobody is watching, so the server MUST emit structured records carrying the route,
  the outcome and correlation identifiers matching those the API already emits. Those
  records MUST NOT carry personal data — no buyer or holder names, addresses, phone
  numbers, payment credentials or session tokens.

Rationale: every earlier principle constrains a boundary the *backend* owns. The frontend
had none, and what grew in that vacuum was not the result of a decision anyone made: data
fetched from the least trusted place available, a credential parked where any script could
read it, and an access check performed after the protected page had already been
delivered. None of it violated this document, because this document had nothing to say.
The rules above are deliberately paired with their consequences — forwarding the address
with narrowing who may assert it, the cookie with the forgery defence — because each half
alone is worse than doing nothing: it produces the appearance of a boundary without the
boundary.

### XI. Points as an Append-Only Ledger (NON-NEGOTIABLE)
Principle VI admits visitor points, an event-scoped operator population, and a ranking over
them. This principle is the price of that admission and binds everything the carve-out
covers. Every rule below is a MUST.

* **PostgreSQL is the source of truth, and the ledger is the record.** Every change to a
  visitor's balance MUST be an append-only ledger entry. A balance MUST always equal the sum
  of that visitor's entries for that event and MUST be reconstructible from them alone. A
  stored balance is a derived convenience, never a second authority: if it ever disagrees
  with the ledger, the ledger is right.
* **Entries are never updated and never deleted.** A correction MUST be a new, compensating
  entry. No administrative action, migration, or cleanup may edit history in place.
* **Exactly four things may move points**, and the set is closed: a tenant sale, a booth
  award, an admin adjustment, and a visitor's own self-service submission. Adding a fifth
  requires amending this principle. The fourth was added by amendment 6.10.0 and is the only
  one a non-staff party can trigger; Principle XII bounds it.
* **The purchase journey MUST NOT move points.** No booking, free registration, payment
  settlement, hold expiry, cancellation, or gate admission may write a ledger entry or change
  a balance. Rationale: this is what keeps Principle VI's guest-first guarantee intact and
  keeps a loyalty write out of the quota-deducting transaction Principle IV protects. It also
  means the subsystem can be removed entirely without touching a single line of the flow that
  takes money.
* **Every entry names its author, and no entry is unattributed.** For the three staff-driven
  sources that is the staff user who created it. For a visitor's self-service submission there
  is no staff user, and inventing one would be a lie in the audit trail: such an entry MUST
  instead name the visitor identity that produced it, and MUST be distinguishable from a
  staff-created entry by its source alone. An entry that cannot be attributed to *someone* is
  not an audit trail; an entry that attributes a visitor's action to a member of staff is
  worse than none.
* **Rankings derive from PostgreSQL: points from the ledger, membership from the ledger and
  the gate** *(redefined v9.0.0)*. A ranking's POINTS MUST derive from the ledger alone. Its
  MEMBERSHIP MUST derive from exactly two records: the ledger, and the gate's admission record.
  A visitor whose email holds a ticket the gate has admitted at that event is a member on zero
  points, with or without a single entry. Among equal totals, a member who has never scored
  reached theirs at the moment of admission, and one whose admission has no recorded moment
  ranks after every one that has. No second store may hold an authoritative ranking, and no
  ranking may be presented that those two records cannot reproduce.

  Two further rules bind this, and both are MUSTs. **Reading the admission record MUST NOT
  write a ledger entry or move a balance**: being ON a ranking is not being credited, and the
  purchase-journey bullet above is unchanged. **Whatever tells a ranking about an admission
  MUST be optional to the domain that admits**: absent, admission behaves exactly as it did
  before this subsystem existed, which is what keeps the subsystem severable.

  A cache in front of a ranking read is governed by Principle VII and its enumerated-surface
  rule, which admits exactly one as of amendment 6.9.0: the per-email totals and the ranking
  over them, held as a derived, rebuildable copy. That admission changes nothing in this
  principle — the ledger remains the record of points, the admission record the record of who
  was admitted, the cached ranking a convenience, and where they disagree PostgreSQL is right.
* **Awarding points MUST NOT depend on the cache.** A tenant sale, a booth award and an admin
  adjustment MUST all commit and appear in the ledger while the cache is unreachable. Only the
  ranking read may degrade, per Principle VII's fail-open rule.
* **The transaction amount MUST NOT leave the transaction that produced it, except through
  one named reader.** Where points are computed from a monetary figure, that figure MAY be
  stored on the row recording the interaction.

  **Two prohibitions are ABSOLUTE and admit no exception.** The figure MUST NOT be copied onto
  a ledger entry, which is a points record. And it MUST NOT be written to a structured log, a
  metric, or a trace. These are the only parts of this bullet never weakened, and the reason
  is asymmetry of control: a database column is access-controlled, auditable and deletable,
  while a log line is copied to wherever logs ship and readable by anyone with a dashboard.

  **Exactly ONE read path MAY return and display it** *(added v8.0.0)*: an event Admin's view
  of a single tenant's own sales, listing one row per sale and showing that sale's own amount.
  It exists so an amount can be checked against the receipt attached to it. A second reader
  requires amending this principle.

  Forbidden on that surface as firmly as on every other: any AGGREGATE over amounts — a
  revenue figure, a total, a sum, an average, a per-tenant or per-period roll-up; an amount
  belonging to a tenant other than the one being viewed; and an amount returned to any actor
  who is not an Admin of that event. The permitted thing is a row's own figure, nothing
  computed across rows.

  *The cost of this bullet's two weakenings, stated because it compounds.* Until v7.0.0 the
  rule was "MUST NOT be persisted", which made "an organiser cannot see merchant revenue" a
  property of the SCHEMA: there was no column, so no query could select one and no future
  screen could surface it by accident. v7.0.0 made it a property of the API SURFACE, held by
  the absence of any reader. v8.0.0 makes it a property of ONE ENDPOINT'S SHAPE: a reader now
  exists, and what still keeps revenue invisible is only that it returns per-sale rows and
  never a sum. Each step was asked for and each is defensible; the guarantee is nonetheless
  weaker at every step and rests on more decisions. It MUST be re-verified whenever a
  transaction or ledger DTO grows a field, and whenever that endpoint's shape changes.
* **The rules that protect the order-writing transaction protect this one.** No external
  network call and no cache call may sit between `BEGIN` and `COMMIT` of a points-writing
  transaction, for the reason Principles IV and VII already give: a lock held across a network
  round trip serializes every concurrent writer behind it.
* **Concurrency is the subsystem's correctness problem, not its performance problem.**
  Concurrent credits to one visitor MUST all land, and a configured award limit MUST NOT be
  exceeded by concurrent attempts. Both MUST be enforced by the database, never by a
  read-then-write in application code.

Rationale: a points balance is the one number in this system that users will argue about and
that staff can change at will. Every rule above exists so that the answer to "how did this
number get here?" is always a complete, ordered, attributed list — and so that the subsystem
stays severable: delete the two domains and the tables, and the ticketing product this
constitution was written for is exactly what it was before.

### XII. The Visitor Identity Is an Assertion, Not an Account (NON-NEGOTIABLE)
Principle VI admits a visitor-facing surface. This principle bounds it, and states the weakness
the product accepted rather than leaving it to be discovered. Every rule below is a MUST.

* **It is an assertion and MUST be described as one.** A visitor identifies themselves by
  supplying an email address that already holds a ticket on the event. There is no password, no
  emailed code, and no proof of possession of any kind. **Anyone who knows an attendee's address
  can act as that attendee.** No specification, contract, architecture document or code comment
  may call this authentication, a login, or an account — Principle IX already forbids describing
  a protection the system cannot enforce, and the same honesty applies here.
* **The accepted exposure, recorded so it is never rediscovered as a surprise.** A person acting
  as another visitor can rename them on the public ranking, and can exhaust their submission
  allowance so the real holder can no longer earn. They cannot take points, spend points, reach
  any staff surface, or affect an order. This was weighed and accepted on 2026-08-31 for the
  friction it removes; two cheap remedies were identified and declined — the ticket code as a
  shared secret, and a one-time code to the address. It is revisited when this principle is next
  touched, not silently carried forward.
* **What bounds the damage is Principle VI, and it MUST stay true.** Points carry no monetary or
  redeemable value, so the worst outcome is a distorted ranking and an annoyed visitor. **If a
  point ever acquires value, this principle is void and MUST be reopened before that change
  ships.** That is the trigger; nobody should have to infer it.
* **Waiving proof of possession does not waive credential hygiene.** The visitor identifier MUST
  still be held in a cookie page script cannot read, MUST still carry a same-site policy, and
  every visitor write MUST still verify its origin — Principle X's storage and forgery rules
  apply unchanged. What is waived is the *strength* of the assertion, never the handling of it.
  Principle X's "every action authorizes itself" also holds without amendment: the visitor action
  does check the identity it was given; that identity is simply weak.
* **The identity is confined to the points subsystem.** It MUST NOT grant access to any staff
  surface, any order, any ticket beyond confirming the email holds one, or any other visitor's
  data. It MUST NOT be accepted as identity by any other feature, now or later.
* **The submission allowance is the only control on the self-service source, so it MUST be real.**
  A self-service submission is not verified — the product decided uploads are accepted on trust —
  which means the per-visitor cap is the sole thing bounding that source. It MUST be enforced on
  the server and atomically, by the database, never by a read-then-write and never by the client.
  A cap that can be raced is not a cap.
* **The surface is throttled like any other unauthenticated surface**, per Principle IX, with its
  own switch and its own env-settable thresholds.
* **An admin adjustment is the remedy.** Because submissions are unverified and the identity is
  weak, abuse is corrected after the fact rather than prevented: Principle XI's adjustment source
  MUST remain able to reverse any visitor-earned points, and the ledger MUST make the original
  entry and its correction both visible.

Rationale: the temptation here was to write "visitor authentication" and move on, which would have
put a word in this document that the system does not implement — the precise failure Principle IX
was written to prevent for throttles. The identity is weak on purpose, the reasons are recorded,
the blast radius is bounded by the fact that points are worth nothing outside the game, and the
condition that would make it unacceptable is named. A future reader does not have to reconstruct
any of that from the code.

### XIII. The Session Is the Authority (NON-NEGOTIABLE)
Principle VII admits a session cache. This principle says what a session IS, so that the cache
can never become the thing it caches. Every rule below is a MUST.

* **PostgreSQL owns every session.** A session may be cached for speed, but none may exist only
  in the cache: a miss falls through to PostgreSQL and succeeds, and flushing the cache signs
  **nobody** out. It costs latency, never access.
* **Revocation deletes the row and the cached entry in one operation.** This is the rule the
  rest of the principle exists to protect. A cached session outliving its row would reopen the
  zero-window revocation guarantee — the request would be served by a copy of something that no
  longer exists — and that is the single failure mode this design must not have.
* **A credential that NAMES a session grants nothing on its own.** Where a credential carries
  or resolves to a session identifier, the session MUST be live for the request to proceed. Its
  own expiry is a **ceiling on its usefulness, never a grant of access**: a valid, unexpired,
  correctly-presented credential whose session was revoked MUST be refused. Two expiries exist
  and only one decides. **Every browser-facing credential is of this kind**, without exception.
* **One stateless carrier is admitted, and it is fenced** (amendment 10.0.0, spec 030). An API
  consumer — a mobile app, a machine client — MAY present a signed token accepted on its
  signature and expiry ALONE, with no session read. It is the single exception to the rule
  above, and every clause here is a MUST:
  * **It is never the browser's credential.** The console and every staff workspace keep the
    session-resolved carrier, so a revocation still reaches a screen on the next request. A
    deployment MUST NOT serve the console from the stateless path.
  * **It is minted only against a LIVE session**, re-resolved at the moment of issue. A token
    cannot be obtained after the session it names has ended.
  * **It MUST NOT renew itself.** Presenting one buys no second one: a new token requires the
    live session again. Otherwise a copied token rolls its own window forward for ever, which
    is the zero-window guarantee lost silently instead of deliberately.
  * **Its lifetime is the ONLY bound on the exposure, so it MUST be short and MUST be
    deployment configuration** — settable from the environment, read at startup, never a
    compiled-in constant. Shortening it is the only lever an operator has.
  * **It carries no authority its session does not have** at the moment of issue, and no wider
    scope than the session-resolved path would grant.
  * **The window MUST be documented where the setting lives**, in the deployment's own
    configuration documentation, stating plainly that a revoked, deactivated or signed-out
    staff member keeps API access for up to that long.
  * **No denylist.** The single-mechanism rule below is unchanged: time is the bound, and a
    second revocation mechanism MUST NOT be introduced to patch this one.

  **What this gives up, stated so nobody has to reconstruct it.** For this carrier alone,
  revocation no longer takes effect on the next request. A staff member deactivated at the door
  keeps API access until their token expires. That was weighed on 2026-09-18 against the
  alternative — a session read on every machine request — and the exposure was accepted because
  it is bounded by a short, operator-controlled lifetime and confined to clients that are not
  the console. **If that lifetime is ever raised beyond minutes, or the stateless path is ever
  pointed at a browser, this clause is void and MUST be reopened before that change ships.**
* **Ending a credential is one mechanism, not several.** A password change, an administrative
  reset, a role revocation, a deactivation — each ends access by deleting sessions. No second
  mechanism (an epoch counter, a denylist, a version column) may be introduced to do the same
  job, because two mechanisms for one guarantee is how the guarantee gets half-implemented.
* **Only the session's own existence and expiry may be cached.** Roles, permissions and scope
  MUST be read fresh on every protected request. Caching them is forbidden twice over: it
  reopens revocation, and Principle VII's enumerated surfaces do not include them.
* **Authorization fails CLOSED.** A resolver error is a refusal — 401 or 503 — never an allow.
  This is stated because Principle VII's fail-OPEN rule sits a few paragraphs away and applies
  to the cache, not to this: a codebase holding two opposite defaults must say which is which
  where a reader will look.

Rationale: the whole point of putting sessions in PostgreSQL was that revocation takes effect on
the next request with no window. Every rule above is a way that guarantee could be quietly lost —
by a cache that outlives its row, by a second revocation mechanism that one code path forgets, or
by an error handler that lets a request through because the database was briefly unreachable.
Naming them is cheaper than rediscovering them.

"A token trusted on its signature" used to be on that list without qualification, and as of
10.0.0 it is admitted once, for machine clients, under the fence above. The difference between
an exception and an erosion is that an exception names its limit, its cost and the condition
that voids it. This one does: minutes, never the browser, never self-renewing, and reopened the
moment either of the first two stops being true.

## Technology Stack Requirements

* **Frontend**: Next.js (App Router), TypeScript, TailwindCSS, TanStack Query, React
  Hook Form, Zod, and **shadcn/ui** over Base UI. Fetches for Event Lists and Quotas MUST disable aggressive caching
  (e.g., `cache: 'no-store'`) since quota data is live inventory. The server-side cache
  admitted by Principle VII does NOT relax this, and Principle X does not either: after
  the data boundary moves, the *application server* must still ask the API every time, and
  the API answers from a cache that the last committed write already refreshed. What
  changes is who asks, never whether.
  This bullet is the binding enumeration of the frontend's runtime dependencies. A client
  state-management library is NOT currently among them and MUST NOT be added until state
  exists that genuinely requires one: state shared across components with no common parent,
  or required to outlive a navigation, and not derivable from the URL or from
  server-rendered props. When such state appears, a library MAY be adopted under that test
  without a further amendment; it MUST NOT hold the session credential, and it MUST NOT be
  used to keep a route entry point from being server-rendered. Development-only tooling —
  formatters, commit hooks, test runners — is not constrained by this bullet, since it
  reaches no user.
  **A shadcn component MUST be added with the generator, never by hand:**

  ```
  cd frontend && bunx --bun shadcn@latest add <component>
  ```

  Three rules follow, and all are MUSTs. **The generator is the only way in.** It emits more
  than the component named — `add sidebar` also writes `hooks/use-mobile.ts` and pulls in
  `sheet`, `separator`, `skeleton`, `tooltip` and `button` — so a hand-copied file silently
  omits what the component needs and fails at runtime rather than at build time.
  **Its overwrite prompt MUST be answered deliberately, and `--overwrite` MUST NOT be passed
  blanket.** The generator rewrites files it did not create: it has twice deleted
  `nativeButton={props.nativeButton ?? !props.render}` from `components/ui/button.tsx`, which
  the admin event list's "Manage" link depends on to render an anchor rather than a `<button>`
  wrapping one. Type-checking does not catch it. After any `add`, the files reported as
  *updated* MUST be reviewed, not only those created.
  **What the generator installs is still subject to this bullet.** `add` quietly adds runtime
  packages — `input-otp`, `sonner` and `next-themes` arrived this way — so the enumeration
  above can grow without anyone deciding to grow it. Those packages are dependencies like any
  other and MUST meet the same test; the generator's convenience is not an exemption from it.
  The generator itself is development tooling and is not.
  `components/ui/` holds generated components and nothing else. A project component with logic
  of its own lives elsewhere, where the frontend structure contract's rules apply to it in
  full — being generated is what earns the exemptions, so borrowing them is not available to
  code this project authors.
* **Frontend structure**: the layout is a published contract, not a convention. Route
  groups separate the admin and public surfaces; components, helpers, types, schemas and
  server actions are grouped by domain, using the same domain vocabulary Principle I fixes
  for the backend, so one set of names describes both halves of the system. Unit tests sit
  beside the file they target. A file declares at most one exported component and MUST NOT
  exceed 500 lines, with exemptions declared in configuration rather than left to
  judgement.

  Server-only code MUST be unreachable from any component that runs in the browser, and the
  two audiences' component trees MUST NOT import from one another; anything genuinely
  shared belongs to neither audience and is filed accordingly.

  These rules MUST be enforced mechanically — by the linter and by a commit-time
  gate. Continuous integration re-running the same checks is NO LONGER REQUIRED
  (amended 2026-08-18): this project does not use GitHub workflows. The trade-off the
  earlier wording named still holds and is accepted rather than solved — a commit hook is
  bypassable and absent for anyone who has not installed it, so these rules now rest on a
  mechanism a contributor can skip. A structural rule that depends
  on a reviewer noticing is a rule that decays. Where no available rule expresses a
  constraint, one MUST be written rather than the constraint being downgraded to
  documentation. The client boundary is the case in point: it is a **directive, not a
  directory** — the marker that makes a file run in the browser may appear anywhere in the
  tree — so no path-based rule can express it, and an approximate rule is worse than none,
  because it reports violations nobody committed while missing the ones they did.
* **Backend**: Golang 1.24+, Echo v4, PostgreSQL, `sqlc` for type-safe SQL queries.
* **Infrastructure**: Docker and Docker Compose (PostgreSQL, Redis, and the object store
  admitted below) only — no orchestration platforms per Principle VI. Redis is a single node
  used solely as the Principle VII read cache, and is a soft dependency: `docker compose up`
  and the API's startup MUST both succeed when it is unavailable. The object store is a
  single node under the same soft-dependency rule, with one difference stated plainly: an
  operator flow that exists to capture evidence cannot complete without it, so unlike Redis
  it degrades a staff feature rather than only latency. No guest-facing path may depend on
  it.
* **Payment**: Payment Gateway Abstraction per Principle V; the concrete
  implementation is the Manjo gateway, spoken over plain HTTP REST with the wire
  shapes taken from the shared `cdtc` contract module. No vendor SDK is a
  dependency. (Midtrans SNAP Sandbox was the initial implementation and was
  replaced by spec 012.)
* **Email & PDF**: SMTP via `go-mail/mail` or `net/smtp`; PDF via `maroto` or
  `gofpdf`; QR codes via `go-qrcode`.
* **Object storage, admitted narrowly**: amendment 6.8.0 replaces this MVP's blanket "no
  object storage" rule with a bounded one. An S3-compatible object store MAY be run as a
  single node beside PostgreSQL and Redis, for TWO purposes and no others. **First**, holding
  evidence that the database deliberately does not hold — uploaded by an operator, or by a
  visitor under Principle XII; this is written by and readable only through server-minted,
  time-limited, single-purpose credentials per Principle X, on a private prefix, never a
  standing browser credential. **Second**, added by amendment 6.11.0, holding an event's
  **brand assets** — its banner and its logo.
  **No folder is public** *(amendment 11.0.0, withdrawing the public-read brand-asset prefix
  that 6.11.0 admitted)*. The bucket MUST grant no anonymous access of any kind — no read, no
  list, no write — to any object in any folder, and every browser read of any object MUST go
  through a server-minted, time-limited signed link per Principle X: a brand link MAY be
  reused under Principle VII, and an evidence link MUST NOT. A policy that opens one prefix is
  one mistaken edit from opening every payment proof; a bucket that opens nothing has nothing
  to misconfigure. Two rules from 6.11.0 stay, both MUSTs: keys MUST be unguessable, and the
  content type MUST be pinned at upload, so no folder can ever serve markup or script from the
  product's own origin. Neither is load-bearing for brand safety any more, because nothing is
  readable without a signature; each is defence in depth, and neither may be relaxed on the
  strength of this paragraph. Uploads stay server-mediated — nothing is publicly writable —
  and no CDN is admitted.
  What the old rule protected and this does NOT relax: QR images MUST still be generated on
  demand from `ticket_code` at render time, and `tickets.qr_code_url` MUST still be left empty.
  `events.banner_url` is retained as a fallback for events whose banner is still a plain URL,
  so nothing needs re-uploading, but it is no longer the only way a banner may arrive.
  The store remains a soft dependency, with the guest rule now stated precisely rather than
  absolutely: a guest-facing page MAY reference a brand asset, but MUST NOT **fail** when the
  store is unavailable — it degrades to the placeholder it already renders when no banner is
  authored, and the purchase journey MUST still complete end to end.
* **Schema**: `SCHEMA.md` is the absolute source of truth for the PostgreSQL schema
  and MUST match what `sqlc` generates from `migrations/`. Any schema change MUST
  update `SCHEMA.md` in the same change.
* **Testing**: three tiers, none of which replaces another. Go unit and database-backed
  tests (`backend/scripts/test.sh`) cover domain logic and SQL; the frontend unit and
  component suite covers component and client logic, colocated beside the files it targets; the Playwright
  acceptance suite is the whole-system gate governed by Principle VIII. That suite owns its
  own dependency manifest and runs the API from source via `go run`, so it always tests the
  working tree rather than a built artifact. Its ports are offset from the dev ones so a
  run never collides with a stack already open.
  Its location is `frontend/__test__/`, relocated from the repository root by frontend-architecture-refactor;
  Principle VIII is written to be indifferent to location, so that move updated this bullet
  and nothing else. Its **configuration** lives one level up, at the frontend root: a tool's
  configuration belongs where the tool is invoked from, and the suite is invoked from
  `frontend/` (frontend-architecture-refactor FR-028g). Both Playwright configs, `tsconfig.e2e.json` and the
  `.env.e2e*` files sit there; `__test__/` holds specs, support modules, the UAT profile and
  generated output — including the suite's own production build, in `__test__/.next-e2e/`.
  A configuration file appearing under `__test__/` is a contract
  violation, not a preference. The suite drives a **production build of the frontend, which
  it makes on every run** (frontend-architecture-refactor FR-005k, FR-038g): it served a development server
  only while the API address was compiled into the bundle, and a gate that exercises a
  development server is not exercising what ships. A development-server run stays available
  as a named opt-in for iteration; it is never a default and never evidence for the gate. Where the two suites share a directory they MUST have
  distinctly named invocations — an ambiguous `test` script that silently runs only the
  unit tier leaves the acceptance gate looking co-located and never invoked.
  A change that moves a subject MUST move or replace its tests. Deleting a test because the
  code it covered became a server component is how coverage disappears while every suite
  stays green, and Principle VIII's "not a substitute for the lower tiers" clause forbids
  answering that by migrating the assertion upward into the acceptance suite.

## Critical Data Flow Rules

* Ticket generation: on `PAID`, exactly one `Ticket` (unique `ticket_code` + QR) is
  generated per `Attendee`. Delivery is to the buyer alone: **exactly one email**,
  addressed to the order's primary-contact snapshot `orders.buyer_email` — the
  first holder form's address, that form being both ticket holder 1 and the buyer
  — carrying, **for a paid order**, **exactly two document attachments**: a Payment
  Receipt document, and a single
  E-Ticket document holding **every** ticket in the order, one page per ticket.
  The receipt also remains itemized in the email body; the attachment exists so a
  buyer can file or forward the proof of payment without the email around it. The
  E-Ticket document carries no monetary figure — money is the receipt's job, and a
  ticket issued from a bundle has no per-ticket price that could honestly be
  printed. Neither document may be sent without the other: if either fails to
  render, no email goes out at all. Images the body references inline (the brand
  mark, the location pin) are message parts, not documents, and are excluded from
  that count — a buyer's attachment list still shows exactly two files.
  A **registration-originated** order (Principle IV) carries **exactly one document
  attachment**: the E-Ticket document alone. It has no receipt, in the body or as an
  attachment, and its message MUST state no monetary amount anywhere — a receipt for a
  zero-amount registration would be a proof of payment for a payment that never
  happened, which is worse than sending none. The all-or-nothing render rule applies
  unchanged to the one document it does send: a failed render sends nothing, leaves
  `email_sent` FALSE, and keeps resend armed. Everything else about delivery is
  identical across both origins — one email, to `orders.buyer_email` alone, the
  E-Ticket still carrying no monetary figure.
  The other holders' `attendees.email` values are holder identity, not
  delivery addresses, and MUST NOT be mailed. `email_sent` MUST be set only after
  that email has been delivered; a failure leaves it FALSE so resend stays armed.
  Resend (guest and admin) targets the same single address.
* Admin ticket validation: lookup by manual `Ticket Code` (primary) or camera QR scan
  (secondary) MUST resolve to one of `Valid`, `Already Used`, `Invalid`, `Not yet valid`,
  or `Expired`; marking a ticket `Used` MUST be irreversible through the validation flow.
  The last two are the admission-window outcomes (spec 015): a ticket admits only between
  its ticket type's `event_start` and `event_end`, both endpoints inclusive, with **no
  grace period on either side** — which makes `event_start` the moment admission opens
  rather than showtime, and the admin authoring surface MUST say so. Precedence is
  `Invalid` (unknown or revoked), then `Already Used`, then the window, then `Valid`: a
  ticket that was already admitted reports that even when it is also out of window.
  An out-of-window outcome MUST name the window the ticket does apply to, MUST NOT offer
  the used transition, and the mark-used endpoint MUST refuse it independently of the UI
  — hiding a button is not enforcement. `Invalid` MUST continue to disclose nothing about
  an unknown code, the window included.
* Ticket dates vs event dates: a surface naming the date of a **ticket** MUST name that
  ticket type's admission window — the order summary's per-line date and range, the
  issued PDF, and the ticket email. A surface naming the date of the **event** — the
  event list, the event detail header, the countdown — MUST continue to name the event's
  own `start_date`/`end_date`. A ticket type's window MUST fall inside its parent event's
  dates, enforced on the ticket-type write only: enforcing it on the event write as well
  deadlocks a reschedule, since neither the event nor its ticket types could move first.
  An event edit that strands a window MUST warn rather than refuse, and MUST NOT cascade
  onto any ticket type's stored window.
* Quota (`ticket_types.quota`) MUST never go negative; enforce via the `CHECK (quota
  >= 0)` constraint and atomic deduction inside the checkout transaction (Principle
  IV) — application code MUST NOT rely on optimistic checks alone.
* Fee presentation: on the order page's form-filling (registration) step, the Order
  Summary panel MUST show the pre-fee ticket subtotal and MUST NOT surface fees in any
  form — neither itemized rows nor a fee-inclusive figure. The panel keeps the heading
  "Total Payment", and the note beneath it MUST state that taxes and fees are added at
  the next step; it MUST NOT claim the figure already includes them, since above a
  fee-free number that wording understates what the guest is about to be charged. The
  grand total, and the itemized breakdown that justifies it (ticket total, each frozen
  per-order fee, grand total), MUST appear together on the awaiting-payment step's
  summary and are mandatory in the receipt email — the grand total MUST NOT appear
  before that step, unaccompanied by the breakdown. An order carrying no subtotal of its
  own (one predating fees) MUST fall back to its stored total, which for such orders
  already excludes fees. This is a display rule only: the frozen `order_fees` math, the
  stored total, the amount charged, and the gateway's gross amount are all unchanged.
* Cache coherence: every flow above that writes to `events`, `ticket_types`, packages,
  `orders`, `order_items`, or `attendees` — including quota deduction at booking and
  quota restoration on `expire`/`cancel`/`deny`/`failure` — MUST invalidate the cached
  lists holding that data, after its transaction commits and outside it, per Principle
  VII. Invalidation MUST be scoped to the affected event or order where scoping is
  possible, and MUST cover every filtered variant that could contain a changed record
  where it is not. A webhook MUST still return `200 OK` immediately: invalidation belongs
  with the non-blocking post-payment work, never ahead of the response.
* Quota semantics: `ticket_types.quota` is the **remaining** quota — the live counter
  that checkout decrements and that cancel/expire/deny/failure restore. It is NOT the
  original allocation, and SCHEMA.md defines no `quota_total` column. Any admin-facing
  surface exposing this field MUST label it as remaining (never "Total"), and any
  sold-count shown alongside it MUST be derived from `order_items`, never stored, and
  MUST be attributed by the status of the order each counted line belongs to — reported
  per status, never merged into a single figure. An unattributed
  `SUM(order_items.quantity)` is NOT a sold count: it counts unpaid holds and released
  orders alike, so it only ever rises and overstates what actually settled. Rationale:
  treating this column as a static total lets an admin edit reset it above the true
  remainder, silently creating tickets that were never allocated; and a merged
  sold-count tells an operator money arrived when it did not.

## Governance

This constitution supersedes `ARCHITECTURE.md`, `PRD.md`, and `SCHEMA.md` in case of
conflict on process/governance matters, but those three documents remain the
authoritative source for the specific architectural rules, product requirements, and
database schema this constitution summarizes and enforces — they MUST be kept in sync
with any amendment here.

Amendments require: (1) a documented rationale, (2) a version bump per the policy
below, (3) updating this file's Sync Impact Report. All specs, plans, and PRs MUST be
checked against this constitution before merge; any deviation MUST be explicitly
justified in the PR/spec or rejected.

That pre-merge check includes Principle VIII: the acceptance suite MUST be green, and a
change that altered a covered flow MUST show the spec updates that prove it. A PR touching
a covered flow with no acceptance-suite diff and no justification is incomplete, whatever
its unit tests say.

"Green" here means the FULL suite, run by the maintainer — see Principle VIII's "Who runs
what". An implementing agent's feature-scoped run does not satisfy this paragraph and MUST
NOT be presented as though it did. The obligation to update the specs in the same change is
unaffected by who runs them.

Versioning policy (semantic versioning for governance):
- MAJOR: Backward-incompatible principle removal or redefinition (e.g., abandoning
  Modular Monolith or Domain Isolation).
- MINOR: New principle or materially expanded guidance added.
- PATCH: Wording clarifications and non-semantic fixes.

**Version**: 11.0.0 | **Ratified**: 2026-07-31 | **Last Amended**: 2026-09-24
