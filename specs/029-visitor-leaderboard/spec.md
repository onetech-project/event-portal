# Feature Specification: Visitor Leaderboard, Story Mission & Default-Name Prefix

**Feature Branch**: `feat/leaderboard`

**Created**: 2026-08-31 — **Revised**: 2026-09-15

**Status**: Draft — revised against the 2026-09-15 product requirements; clarified 2026-09-15, ready to plan

**Input**: The "Leaderboard point system" requirement and user stories (US-01..US-04 plus the Check
Your Rank, personalised standing and Instagram Story mission requirements), Figma designs for the
onboarding, the public board, visitor identification, the recognised view, the username editor, the
story mission and Story Management, and this instruction from the user: *"the prefix change should
affect the old and new tickets (currently only new tickets), but the prefix change should only
change the default prefix, not the one that the user has changed."*

> **Numbering.** Spec 028's text calls itself "spec 027" and calls this feature "spec 028"; both
> predate a renumbering. Directory numbers are authoritative: **spec 028** is
> `specs/028-event-rbac-visitor-points`, and this is **spec 029**.

---

## Clarifications

### Session 2026-08-31

- **Q: Should the visitor surface fold into spec 028?**
  → **A: No — a separate spec depending on it.** The visitor is a new actor with a new identity
  surface, a new point source and a public route.

- **Q: How is an Instagram submission verified before points are granted?**
  → **A: It isn't.** A visitor submits and the points are granted. Staff remove abusive submissions
  after the fact (FR-050, FR-068, A-04).

- **Q: What guards visitor identification?**
  → **A: Nothing, deliberately.** An email that holds a ticket is enough; there is no password and no
  proof of possession. Constitution **Principle XII** records the exposure, the two remedies
  declined, and the trigger that voids the acceptance. *(Reaffirmed 2026-09-15: there is no real
  prize — see FR-019.)*

- **Q: What does the public board show for a visitor who has not chosen a name?**
  → ~~`{prefix} - {random number}`~~ *Superseded 2026-09-15 by FR-031 and FR-037.* A visitor's real
  name is still **never** shown publicly (FR-033).

### Session 2026-09-15

- Q: Which event should the bare `/leaderboard` page show, given that the platform can host several
  events and every other guest page is scoped to one event? → A: **Every event gets
  `/events/{slug}/leaderboard`.** ~~`/leaderboard` forwards to the event running today, or to the
  events list when none or several are running.~~ *The forwarding half was withdrawn 2026-09-16: the
  bare address is not a route at all (FR-001).*
- Q: Does the top of the leaderboard actually win something of real value, given that the subtitle
  reads "Earn the most points to win the grand prize!"? → A: **No real prize. The subtitle is flavour
  copy; points stay valueless and email-only identification stands as Principle XII accepted it**
  (FR-019, A-01, A-02).
- Q: What should a visitor's default name look like: numbered in order per event (`JAVER-001`) as
  the requirement shows, or today's prefix plus 8 random digits? → A: **Keep today's
  `{prefix}_{8 random digits}` (e.g. `JAVER_04817263`). No conversion of existing names; two visitors
  may rarely share a default name; only the prefix follows a change** (FR-031, FR-037).
- Q: Must a username a visitor chooses be unique within the event, ignoring case? → A: **Yes. A taken
  name is refused with "This username is already taken."** (FR-036, SC-011).
- Q: Before a visitor can claim the Instagram Story mission, must the claim fall within the event's
  leaderboard window, and must at least one of their tickets have been scanned in at the gate? →
  A: **Both, as for every other earning source (spec 028 FR-170, FR-275)** (FR-047, FR-055).
- Q: For every upload from the browser to the object store, what does "70% compression" mean: re-save
  the image at 70% quality, or shrink its file size by 70%? → A: **Re-save at 70% image quality; the
  resulting size varies with the picture** (FR-076).
- Q: A 70% quality setting only works on JPEG-style images, so what should happen to PNG uploads,
  especially event logos with transparent backgrounds? → A: **Proofs, story screenshots and banners are
  converted to JPEG at 70% quality; event logos keep their original format and are uploaded without
  quality loss, so transparency survives** (FR-076, FR-077).
- Q: What should a visitor see after a successful story submission? → A: **The same success dialog
  the tenant and game-master workspaces show — no controls, closes by itself after 3 seconds — then
  back to the event's leaderboard** (FR-048).
- Q: Should the 5 MB upload limit apply to the file as picked, or to the file after compression? →
  A: **As picked — today's rule stays: a file over 5 MB is refused when chosen. Compression runs only
  in the transfer to the object store, and makes an accepted file smaller** (FR-076).

---

### Session 2026-09-16

- Q: Which screens should switch to the Outfit typeface — just the visitor leaderboard surfaces, or
  the staff leaderboard too? → A: **The visitor leaderboard only.** Everything under
  `/events/{slug}/leaderboard` wears Outfit; the admin and super-admin boards keep the staff
  console's Inter, because a single console screen in another typeface reads as a mistake (FR-078).
  The "Welcome to Millions Vault" title keeps its own display face, Overlock, as the design draws it.

- Q: The bare `/leaderboard` page forwards to whichever event is running. Is it worth keeping? →
  A: **No — remove it.** There is no bare address: a leaderboard is always reached at
  `/events/{slug}/leaderboard`, and `/leaderboard` is simply not a route, so it answers 404 like any
  other unknown address (FR-001). `GET /events/running`, which existed only to power the forwarder,
  goes with it — an endpoint with no caller still has to be maintained and covered.
- Q: A visitor holds a ticket the gate has not scanned yet. Are they recognised on the board, and does
  a visitor who has scored nothing see a position? → A: **Recognised — an issued, un-withdrawn ticket
  is enough, scanned or not; a visitor with no points sees their handle, "YOUR TOTAL POINTS 0", the
  countdown and the mission banner, and NO rank number.** ~~Only the gap "{X} more points to reach
  Top 20!"~~ *The second half was superseded 2026-09-17: an ADMITTED visitor on 0 points is on the
  board and has a place (FR-008), and one not on a board with room left races for first instead
  (FR-026, FR-027).* (FR-016)
- Q: May an email be entered before the event's leaderboard window has opened? → A: **Yes, from the
  moment the event is published. The window governs when points can be EARNED, not who the board
  recognises** (FR-016).
- Q: Should the leaderboard duration be constrained to the event's own dates, and where is that
  enforced? → A: **Both ends, in both places.** The Set Event Time calendars disable every day outside
  the event, and the End calendar also disables days before the chosen start; the API refuses a bound
  that falls outside the event's dates. Day-granular, so the rule and the control agree exactly
  (FR-079).
- Q: What happens when an organiser later moves the event so a saved duration no longer fits? →
  A: **Nothing happens to the duration.** It is left alone and keeps counting exactly what it counted
  — containment is a WRITE-TIME rule on the duration endpoint, so the next save of the DURATION is
  what has to fit. Moving an event is never blocked by a setting on another screen, and no points
  change hands behind anyone's back (FR-079).
- Q: The mission design draws a grey hint under each proof label, and its two frames disagree about
  which Instagram account each one names. What should those hints say? → A: **Derive the hint from the
  label's own account** — "Screenshot showing you have followed Instagram @jive.expo." under proof 1
  and "@manjoindonesia" under proof 2, with the design's venue sentence under proof 3. The frames
  contradict each other (548-1793 pairs @jive.expo with @jive_live, 551-2139 with @manjo), and a hint
  naming the wrong account sends a visitor to follow somebody else (FR-043).
- Q: Where should the mission's "Proof of Following @…" handle come from, now that it is hard-coded? →
  A: **From `event_social_media`, not from a new column on `events`.** That table already holds one row
  per platform per event; it gains a nullable `username` and a `leaderboard` flag, and the
  database enforces that **at most one row per event** may carry the flag. The account the visitor is
  asked to follow is therefore chosen from the accounts the event already lists (FR-080).
- Q: What should the mission show when an event has no account marked for the leaderboard? →
  A: **Three proofs, minus the handle.** The label degrades to "1. Proof of Following our Instagram"
  and the hint loses its @; nothing else changes. The count of proofs is the product — FR-043, FR-044
  and FR-046 all count three, and so do the allowance and the API's refusal — so an unfilled field
  costs a sentence, never a requirement (FR-080).
- Q: Must the story link be an Instagram Story address? → A: **No — only a valid link.** The scheme,
  the host and the `/stories/` prefix are no longer checked: a visitor pastes what their phone's
  share sheet gives them, nothing is verified from the link (FR-050), and a claim turned away for the
  SHAPE of an address is a claim turned away for nothing. What remains is `http`/`https` and a host,
  and the duplicate rule is untouched (FR-045).
- Q: Which columns should Story Management keep, and how are the proofs opened? → A: **Exactly the
  five node 1244-5376 draws** — Username, Email, Proofs, Link Story, Points — with the delete action
  frozen against the horizontal scroll. The submission's TIME goes (the list is newest-first, so the
  column restated its own ordering) and so does the visitor's real NAME (the handle identifies them);
  search still matches all three. The three proofs collapse to **one** control opening a **carousel**
  — the till's own viewer, extracted to `components/shared/proof-dialog.tsx` and now shared (FR-066).
- Q: Should the board offer a way out, and may it be called "log out"? → A: **Yes, as an icon beside
  the chip — and no, not in those words.** Pressing it forgets the visitor THIS DEVICE has been
  showing, behind a confirmation. The icon is the one every staff surface uses; the strings are not,
  because Principle XII and FR-019 forbid calling this identity a login, a session or an account in
  any UI string — there is no session to end, only a cookie to delete. **Every** way out in the
  product now asks first, staff included (FR-081).
- Q: What should move when the board changes, and how generic should the proof roles be? →
  A: **Rows TRAVEL; the podium stays still; the proof roles lose their brand names.** The list uses a
  FLIP hook — measured before the update, translated back, eased to its new place — so a row moves and
  the rows around it shift, and a row leaving for the podium is held on screen long enough to fade out
  and go. The same hook animates the STAFF table, so an overtake looks the same on the console as on
  the venue screen. The podium is deliberately still except when a name CHANGES, which scales and
  glows once. And `follow_jive`/`follow_manjo` become `follow_event`/`follow_platform` on the wire and
  in the seeded upload types — the ids do not move (FR-028, FR-080).
- Q: Can the "Need 160 more points to claim 1st place!" wording follow the design instead? →
  A: **Yes — count PARTICIPANTS, live.** Ranks 2–20 now read "Need {rank − 1} more participants to
  claim 1st place!", node 1680-9964's own sentence, and FR-025's earlier resolution in favour of
  points is withdrawn. It derives from the LIVE rank, so being overtaken changes it within 5 seconds
  and without a reload. The Top-20 sentence still counts points: a visitor below twenty has no rank
  to count from (FR-025, FR-026).
- Q: Should the story link's check be its own function? → A: **No — one link check for the whole
  codebase.** The same rule (HTTP or HTTPS with a host) was written twice in the browser and three
  times in the API. It is now `isLink`/`linkHost` in `frontend/lib/url.ts` and `weblink.Parse`/`Host`
  in `backend/pkg/weblink`, with each caller keeping its own refusal WORDING — an admin's form, a
  visitor's field and a boot log need different sentences, but not different rules. The scheme
  allow-list is the half that must never drift: `javascript:` and `file:` parse as URLs (FR-045).

### Session 2026-09-17

- Q: A visitor admitted at the gate is now on the board even on 0 points. When several of them are
  all on 0 points, in what order do they appear? → A: **Earliest admitted first.** Admission is how a
  zero-point visitor "got there", so FR-009's rule extends to it: ordered by the moment the gate
  admitted them, earliest first, and an admission with no recorded moment (one predating spec 027's
  `validated_at`) after every dated one (FR-008, FR-009).
- Q: Does an admission put a visitor on the board whenever it happens, or only inside the leaderboard
  window? → A: **Whenever it happens.** The window decides which POINTS count, never who is on the
  board — the rule recognition already follows (FR-016). An admission before the window opens puts
  the visitor on the board at 0, and so does one after it closes (FR-008).
- Q: Do the staff leaderboards list admitted visitors on 0 points too, or only the public board? →
  A: **Both.** There is one ranking, and the venue screen and the console MUST agree about who is on
  it; a zero-point visitor staff cannot see is also one they cannot find to credit. The staff table
  grows by every admitted attendee, and its search and pager cover them (FR-008, spec 028 FR-171).
  **The public board stays the Top 20** and nothing more: once twenty are on it, the next admitted
  visitor ranks 21st and is not shown there, nor in anything the public page receives (FR-004,
  FR-007).
- Q: A recognised visitor who is not on the board yet reads "1 more point to reach Top 20!" while
  everybody on it reads a count of people. Should they read the count too? → A: **Yes, while the
  board has room.** On a board holding fewer than 20, joining it is not the race — first place is — so
  they read "Need {N} more participants to claim 1st place!" with N the number of people on the board,
  all of whom are ahead of them. On an empty board there is nobody to count, and they read "Need 1
  more point to claim 1st place!". On a FULL board the Top-20 sentence stands: counting the people
  ahead there would disclose a rank below twenty (FR-026, FR-027).
- Q: Can the first-place sentence follow the design? → A: **Yes — node 1524-30067's own words**:
  "🏆 You're in 1st place! Keep it up!" replaces "🏆 You're #1! Keep earning points to defend your
  position!" (FR-024).

### Session 2026-09-21

- Q: The standing counts PARTICIPANTS to first place. Design node 933-3173 draws the points gap in the
  same pill — which wins? → A: **Points, and the participant count is withdrawn.** Node 933-3173 is
  node 1680-9964's pill drawn with a points figure: "Need 9,360 Points more to claim 1st Place!".
  Ranks 2–20, and a visitor not on a board with room left, now read "Need {X} points more to claim
  1st place!" with X the distance to first. 2026-09-16 resolved this the other way on node
  1680-9964's authority; that reading is withdrawn, because a number the visitor can close by earning
  is a goal and a number of people they can only outrank is a scoreboard. The count is gone from the
  page rather than merely unused — `deriveStanding` no longer computes it (FR-025, FR-027).
  - **What moves live changes with it.** The gap is still derived from every frame, but being
    overtaken no longer changes the sentence: neither the visitor's total nor the leader's moved. The
    leader pulling away is what moves it now, and the chip still moves on the overtake.
- Q: Should the Top-20 sentence keep its own shape? → A: **No — one shape, two endings.** It reads
  "Need {X} points more to reach Top 20!", differing from the first-place sentence only in its last
  three words, as the design draws the pill. It read "{X} more points to reach Top 20!" until now
  (FR-026).
- Q: The design writes "Points" and "Place" capitalised. Does the copy follow? → A: **No — sentence
  case.** FR-024's "🏆 You're in 1st place! Keep it up!" is already the design's title case
  downcased, and two neighbouring sentences in different cases read as a mistake. The deviation table
  records it.
- Q: A recognised visitor reloads the board and is shown "How to Earn Points" again before they can
  see their own points. Should they be? → A: **No — the intro hands straight to the board.** The
  onboarding teaches how points are earned, and a device that already has a visitor has met it
  already: at the gate, on every reload, between every mission. The intro still plays — it is the
  event's branding, not an instruction — and nothing has to be pressed to reach the standing. The
  decision is made from the server's read of `/me`, so no onboarding is painted and then withdrawn
  (FR-003).

## ⚠️ Dependencies and governance

**Spec 028 has landed** — 881 of 884 tasks checked; the three open ones are manual headed checks
whose automated halves pass. This feature builds on its ledger, balances, ranking, live feed, point
settings, prefix editor and upload mechanism, and adds the **fourth point source** that Principle XI
already admits.

**Constitution v8.1.0 admits the visitor surface** (Principles VI, XI, XII). Principle XII remains
binding in a way worth restating: this identity MUST NOT be described as authentication, a login,
sign-in or an account, anywhere — including UI strings and code comments.

**This feature reverses one decision spec 028 recorded.** Spec 028 FR-169 ends "Changing [the prefix]
MUST NOT rename handles already stamped", and its clarification "Can a prefix change affect previous
lists? → NO" is pinned by a backend test. FR-037 here replaces both: a prefix change re-issues every
**default** name at the event, and leaves every **chosen** name alone. Spec 028's text, that test and
the prefix editor's on-screen warning change with this feature (D-02).

**Also taken over from spec 028:** the Story Management sidebar slot it left unrendered (FR-218), the
"Story" activity label it forbade until the source existed (FR-221), the enforcement of the Daily
Upload Limit it configures but does not enforce (FR-216), and the public shape of the live feed it
deferred (FR-178).

---

## Where the designs and the written requirements disagree

The written requirements are dated later than the designs and are explicit, so they win.

| Topic | Design | This spec |
|-------|--------|-----------|
| Rank of a visitor outside the Top 20 | Node `1493-53` header draws "Rank 100" | Never shown, anywhere (FR-026) |
| Progress copy | Node `933-3173`: "Need 9,360 Points more to claim 1st Place!" | **Followed** since 2026-09-21, in sentence case for consistency with FR-024: "Need {X} points more to claim 1st place!", and "Need {X} points more to reach Top 20!" below a full board. Node `1680-9964`'s participant count was followed from 2026-09-16 and is withdrawn (FR-025–FR-027) |
| First-place copy | "🏆 You're in 1st place! Keep it up!" (node `1524-30067`) | **Followed** since 2026-09-17 (FR-024) |
| Default name shape | Requirement: `JAVER-001`; older designs: "Jivester - 5659" | Today's `{prefix}_{8 random digits}`, e.g. `JAVER_04817263` — clarified 2026-09-15 (FR-031) |
| Entry-point label | "COME JOIN US!" | Kept. The requirement calls this entry point "Check Your Rank" (FR-014) |
| Story link | Not marked Required; submit is available without it (node `551-2139`) | Optional, validated if given (FR-045) |
| Account helper text | "@jive_live", "@manjo" | The requirement's accounts: @jive.expo and @manjoindonesia (FR-043) |
| Proofs shown to staff | Node `1244-5376` shows only @JIVE and @MANJO | All three proofs are viewable (FR-065) |
| Username change | Requirement says "not in this ticket" | In scope — the user's brief includes it (US5) |

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Anyone watches the Top 20 (Priority: P1)

Someone opens the leaderboard — on a screen at the venue or on their own phone. A short "Welcome to
Millions Vault" intro fades into a "How to Earn Points" explainer, and from there they reach the
board: a podium for the top three and a list down to twentieth, which moves as points are earned.

**Why this priority**: It is what makes points visible and competitive, and it is the surface every
other story attaches to. It needs no identity and no new point source.

**Independent Test**: With 25 participants holding different totals, open the leaderboard with no
identity held; confirm the intro, the onboarding, a podium of three, a list from 4 to 20, no
participant below 20, and no email address or real name anywhere. Credit points to #5 so they pass
#4 and confirm the swap appears within 5 seconds without reloading.

**Acceptance Scenarios**:

1. **Given** a viewer on a device with **no recognised visitor**, **When** they open the leaderboard,
   **Then** "Welcome to Millions Vault" appears first and fades into "How to Earn Points" with its
   three ways to earn and a "View the Leaderboard" action. **Given** a device that **does** have a
   recognised visitor, the intro hands over to the board instead and "How to Earn Points" is never
   shown *(amended 2026-09-21 with FR-003; this read "any viewer" until then)*.
2. **Given** the onboarding, **When** the viewer chooses "View the Leaderboard", **Then** the board
   shows ranks 1–3 on a podium and ranks 4–20 as a list, each with username and total points.
3. **Given** more than 20 participants, **When** the board renders, **Then** exactly 20 appear and no
   data for anyone ranked 21 or below reaches the page.
4. **Given** two participants on 15,000 points, **When** the board renders, **Then** the one who
   reached 15,000 first ranks higher.
5. **Given** an open board, **When** a participant gains enough points to pass another, **Then** both
   positions update within 5 seconds, with no reload and no admin action.
6. **Given** the board, **When** it renders, **Then** no email address, real name, ticket code or
   point-history detail appears on it or in what the page receives.
7. **Given** an event with no qualifying points and nobody admitted yet, **When** the board is opened,
   **Then** an explicit empty state is shown; **Given** only two participants, **Then** the third podium place is an empty
   placeholder.

---

### User Story 2 - A ticket holder checks where they stand (Priority: P1)

A visitor chooses "COME JOIN US!", enters the email their e-ticket was issued to, and the board
becomes theirs. It shows their total points, how far they are from first place or from the Top 20,
a "YOU" marker on their row when they are in the Top 20, and a countdown to the end of the event.

**Why this priority**: Without it there is no "your points". Every visitor-only story — the mission
and the username — depends on the visitor being recognised.

**Independent Test**: Seed three ticket holders ranked #1, #8 and #127. Identify as each in turn and
confirm the three different standing messages, "YOU" on #1 and #8 only, and that #127 sees no rank
number anywhere. Try an email with no ticket and confirm the refusal copy and that the dialog stays
open.

**Acceptance Scenarios**:

1. **Given** an unrecognised viewer, **When** they choose "COME JOIN US!", **Then** the
   "Welcome to the JIVE Challenge!" dialog opens with an email field, Continue and Cancel.
2. **Given** the dialog with an empty field, **Then** Continue is unavailable; **When** only
   whitespace is submitted, **Then** "Email address is required" is shown.
3. **Given** an email holding a ticket at the event, **When** Continue is chosen, **Then** the dialog
   closes and the recognised view appears.
4. **Given** an email holding no ticket at the event, **When** Continue is chosen, **Then** "Email
   address not registered. Please contact the organizing committee if you're already registered." is
   shown, the dialog stays open, and another address can be tried.
5. **Given** the dialog, **When** Cancel is chosen, **Then** it closes, nothing is sent, and the board
   is unchanged.
6. **Given** a recognised visitor at #1, **Then** they see their total and "🏆 You're in 1st place!
   Keep it up!", "YOU" on their podium place, and "Rank 1" in their header chip.
7. **Given** a recognised visitor at #8 on 300 with #1 on 1,000, **Then** they see "Need 700 points
   more to claim 1st place!", "YOU" on their row, and "Rank 8". **When** somebody overtakes them,
   **Then** within 5 seconds and with no reload the chip reads "Rank 9" and the sentence is unchanged
   — neither total moved. **When** the leader earns 300 more, **Then** within 5 seconds and with no
   reload it reads "Need 1,000 points more to claim 1st place!".
8. **Given** a recognised visitor at #127 on 15,250 with #20 on 18,500, **Then** they see their total
   and "Need 3,250 points more to reach Top 20!", and their rank number appears nowhere — not in the
   chip, the standing card, the list, or anything the page receives.
9. **Given** a recognised visitor at #21, **When** they gain enough points to enter the Top 20,
   **Then** within 5 seconds their rank appears, "YOU" appears on their row, and the copy changes to
   the "claim 1st place" form. The reverse happens when they are pushed out.
10. **Given** a recognised visitor who returns later on the same device, **Then** they are still
    recognised without entering the address again, and the intro hands straight to their standing —
    "How to Earn Points" is not shown and nothing has to be pressed (FR-003).
11. **Given** a ticket holder whose ticket has not been scanned at the gate, and three participants on
    the board, **When** they enter that address, **Then** they are recognised: their handle, "YOUR
    TOTAL POINTS 0", the countdown and the mission banner appear, the standing reads "Need 300 points
    more to claim 1st place!" against a leader on 300, and no rank number and no "YOU" appear
    anywhere. This holds before the leaderboard window opens as well as during it.
12. **Given** a ticket holder the gate has admitted who has earned nothing, and three participants
    with points, **When** they enter that address, **Then** they are on the board at 0 as #4 — "YOU"
    on their row, "Rank 4" in the chip, "Need 300 points more to claim 1st place!" — and **When**
    a second holder is admitted later, **Then** within 5 seconds that holder appears as #5, below them
    (FR-008, FR-009, FR-011).

---

### User Story 3 - A visitor claims the Instagram Story mission (Priority: P1)

A recognised visitor opens the mission from the banner and attaches three screenshots: following
@jive.expo, following @manjoindonesia, and their story. They add the story link, submit, and are
credited the event's configured points on the spot — up to the daily limit.

**Why this priority**: It is the only way a visitor can change their own standing, and it is the new
point source this feature exists to add.

**Independent Test**: With Points per Upload at 100 and a Daily Upload Limit of 5, submit six
complete missions in one day. Confirm five credit 100 points each and appear on the board, the sixth
is refused with the limit copy, and every credit is attributed to the visitor rather than to staff.
Then reuse a story link and confirm the duplicate refusal.

**Acceptance Scenarios**:

1. **Given** a recognised visitor, **When** they choose the mission banner, **Then** "Claim Mission
   Instagram Story" opens with Objective 01 (two follow proofs) and Objective 02 (story proof and
   story link).
2. **Given** the mission page, **When** fewer than three proofs are attached, **Then** "SUBMIT YOUR
   DATA" is unavailable, and each empty proof shows "[ PENDING ]".
3. **Given** an attached image, **Then** its proof shows "[ UPLOADED ]" with the file name.
4. **Given** a file that is not JPG, JPEG or PNG, or is over 5 MB, **When** it is chosen, **Then** it
   is rejected with the reason and nothing is submitted.
5. **Given** text that is not a link, **When** the visitor submits, **Then** "Please enter a valid
   link." is shown and nothing is credited.
5a. **Given** three proofs and NO story link *(2026-09-22)*, **Then** "SUBMIT YOUR DATA" is
   unavailable; a link box typed in and then emptied reads "Please enter your story link."; and a
   claim reaching the API without one is refused with that sentence, crediting nothing.
6. **Given** three proofs and a valid link, **When** the visitor submits within their
   daily limit, **Then** the configured award is credited and a success dialog reading "Mission
   Completed!" and "+{award} Points" opens with no controls. After 3 seconds it closes by itself and
   the visitor is back on the event's leaderboard with their new total.
7. **Given** a visitor who has made 5 submissions today against a limit of 5, **When** they submit
   again, **Then** "Daily submission limit reached. You can submit again tomorrow." is shown, no
   points move, and nothing is recorded.
8. **Given** a story link already used on any submission at this event, **When** it is submitted
   again, **Then** "This Instagram Story has already been submitted." is shown and nothing is
   credited.
9. **Given** two submissions sent at the same moment against one remaining allowance, **Then** exactly
   one is credited.
10. **Given** any credited submission, **Then** its ledger entry names the visitor as its author, its
    source distinguishes it from a staff entry, and Visitor History labels it "Story".
11. **Given** the object store is unavailable, **When** the visitor tries to submit, **Then** they are
    told to try again later, nothing is credited, and the board keeps working.
12. **Given** a recognised visitor none of whose tickets has been scanned in at the gate, **When** they
    open the mission, **Then** it shows "This mission opens once your ticket has been scanned at the
    entrance." and submission is unavailable; a submission forced through is refused and credits
    nothing.
13. **Given** the event's leaderboard window has closed, **Then** the banner is hidden, the mission
    page shows "The challenge has ended. Submissions are closed.", and a submission is refused.

---

### User Story 4 - Staff review and remove story submissions (Priority: P2)

An event Admin opens Story Management, searches the visitor submissions, looks at the proofs, and
deletes a bogus one. The points it earned are deducted, and the record of both the credit and the
deduction remains. A Super Admin can do the same for any event.

**Why this priority**: Submissions are granted on trust, so this is the only remedy for abuse — but
points are already earned and visible without it.

**Independent Test**: Credit two submissions, open Story Management as the event's Admin, delete one,
and confirm the visitor's total drops by exactly that award. Confirm Visitor History shows both the
credit and its reversal, the board updates within 5 seconds, and a Tenant is refused the page.

**Acceptance Scenarios**:

1. **Given** an Admin, **When** they open `/admin/story-management`, **Then** they see "Visitor
   Submissions" for their own event: the visitor's name, username, email, story link with a copy
   action, a view action for each of the three proofs, points earned, time submitted, and a delete
   action.
2. **Given** a Super Admin, **When** they open `/super-admin/story-management`, **Then** they see
   submissions across events and can narrow to one event.
3. **Given** the list, **When** staff search, **Then** it narrows by username, email or name, and
   pages consistently.
4. **Given** a submission, **When** delete is chosen, **Then** "Delete Point? This will deduct
   {points} points from {username} total score and cannot be undone." asks for confirmation.
5. **Given** the confirmation, **When** Delete is chosen, **Then** a compensating entry deducts exactly
   the award, the submission leaves the list, the board reflects it within 5 seconds, and the original
   credit and its reversal both remain visible in Visitor History.
6. **Given** the confirmation, **When** Cancel is chosen, **Then** nothing changes.
7. **Given** two staff deleting the same submission at the same moment, **Then** exactly one
   deduction happens.
8. **Given** a Tenant, Game Master or Gate Keeper, **When** they request either page or its data,
   **Then** they are refused.

---

### User Story 5 - A visitor chooses their username (Priority: P2)

A recognised visitor taps the pencil beside their name and picks a username. It replaces their
default name on the board and everywhere staff see it.

**Why this priority**: The default name already protects privacy and the board works without this,
but visitors want to be recognisable to their friends.

**Independent Test**: Identify as a visitor showing a default name, change it to "Arjuna", and confirm
the board shows "Arjuna" within 5 seconds. Then try an empty name and a name already taken.

**Acceptance Scenarios**:

1. **Given** a recognised visitor, **When** they choose the edit control, **Then** "Change Username"
   opens with a field, Save and Cancel; Save is unavailable while the field is empty.
2. **Given** a blank submission, **Then** "Username must not be empty" is shown.
3. **Given** a valid, available name, **When** Save is chosen, **Then** it replaces the default name
   on the board, the header chip, and staff lists within 5 seconds.
4. **Given** a name another visitor at the event already uses, **When** Save is chosen, **Then** it is
   refused with "This username is already taken."
5. **Given** Cancel, **Then** the dialog closes and the name is unchanged.

---

### User Story 6 - An organiser changes the default-name prefix (Priority: P2)

The event's Admin changes the prefix from `JAVER` to `JIVER`. Every visitor still on a default name —
whether their ticket was issued before or after the change — now appears as `JIVER_…` with the same
8 digits. Visitors who chose their own name keep it.

**Why this priority**: The board works on whatever prefix is set, but an organiser correcting a
prefix mid-event expects the whole board to follow, not only visitors who book afterwards.

**Independent Test**: With three default-named visitors (two issued before the change, one after) and
one visitor who chose "Arjuna", change the prefix. Confirm all three default names carry the new
prefix with their 8 digits unchanged, "Arjuna" is untouched, ranks and totals are unchanged, and the
board shows it within 5 seconds.

**Acceptance Scenarios**:

1. **Given** default names issued under `JAVER` (e.g. `JAVER_04817263`), **When** the prefix becomes
   `JIVER`, **Then** every one of them keeps its 8 digits under the new prefix (`JIVER_04817263`).
2. **Given** a visitor who chose their own name, **When** the prefix changes, **Then** their name is
   unchanged.
3. **Given** a ticket issued after the change, **Then** its default name uses the new prefix.
4. **Given** the prefix editor, **When** the Admin is about to save, **Then** it states that existing
   default names will change and chosen names will not.
5. **Given** a prefix change, **Then** no point total, rank or tie-break order changes.
6. **Given** a Super Admin, **Then** they can change the prefix of any event with the same effect.

---

### User Story 7 - Staff reset an offensive username (Priority: P3)

A visitor, or someone using their email, sets an offensive name that is now on the venue screen. An
Admin resets it to a default name.

**Why this priority**: Identification is unguarded (Principle XII), so anyone can set any name for any
attendee. The remedy has to exist, but it is rarely needed. **There is no design for it**; where it
sits is a planning decision.

**Independent Test**: Set a chosen name, reset it as the event's Admin, and confirm the visitor shows
a default name under the current prefix within 5 seconds.

**Acceptance Scenarios**:

1. **Given** a visitor with a chosen name, **When** an Admin resets it, **Then** it becomes a default
   name under the event's current prefix and follows future prefix changes again.

---

### Edge Cases

- **Tied with #1 but ranked second by the tie-break.** The gap to first is zero, but the visitor is
  not first. The copy names 1 point, not 0 (FR-027).
- **Fewer than 20 participants, and the recognised visitor is not on the board.** They have not been
  admitted, so they have no place; the race is for first rather than for the Top 20, and the copy
  names the points to first place (FR-027). **With nobody on the board**, there is no total to measure
  against, and the floor makes it 1 point.
- **Hundreds admitted, nobody scored yet.** Twenty zero-point participants fill the board in the order
  they were admitted; everyone admitted later sees "Need 1 point more to reach Top 20!" and no rank
  (FR-009, FR-026, FR-027).
- **A ticket withdrawn after admission.** The holder leaves the board unless points already credited
  to the email keep them on it (FR-008).
- **A visitor who ranks exactly #20 then #21 within one refresh.** The chip, "YOU" and copy follow the
  latest state; no intermediate rank is shown for a position outside the Top 20.
- **An email holding tickets at several events.** The identity, the username, the balance and the
  daily allowance are all per event.
- **Two events running at once, or none.** Nothing has to choose between them: a leaderboard is only
  ever addressed as `/events/{slug}/leaderboard`, so each event's own link keeps working and there is
  no bare address to disambiguate (FR-001).
- **A poster's QR code scanned the day after the event ends.** It names the event, so it opens that
  event's board — which shows the final standings. An ended event's board stays at its own address.
- **Someone enters another attendee's email.** They are recognised as that attendee. This is the
  accepted exposure of Principle XII: they can rename that attendee and use up their daily allowance,
  but cannot take points, reach a staff surface or affect an order.
- **The daily allowance boundary.** A submission at 23:59:59 Asia/Jakarta counts against that day; one
  at 00:00:00 counts against the next. The server's UTC clock is never the boundary.
- **Deleting a submission after the visitor's points were spent down by other reversals.** The full
  award is still reversed, even if the total goes below zero — as a sale void already can.
- **A deleted submission's story link.** It stays used; resubmitting the same link is refused (FR-062).
- **A deleted submission and the allowance.** Deletion does not give the submission back (FR-060).
- **A prefix change while a visitor is renaming themselves.** The chosen name wins for that visitor;
  no visitor ends up with a half-applied name.
- **A chosen name that looks like a default name** (e.g. `JAVER_00000042`). It is refused, because
  the next prefix change would otherwise leave it looking like a default name that did not follow
  (FR-036).
- **Two visitors choosing the same name at the same moment**, e.g. "Dotmod" vs "DOTMOD". Exactly one
  keeps it; the other is told it is taken (FR-036).
- **Two visitors with the same default name.** Eight random digits can repeat; such a collision is
  tolerated rather than refusing a booking. Both appear under the same name, and "YOU" still marks only
  the recognised visitor's own entry, because it follows the identity rather than the name (FR-012).
- **A PNG screenshot with transparent areas chosen as a proof.** It is converted to JPEG (FR-076), so
  the transparent areas become a solid fill. Proofs are screenshots and photos, so nothing is lost;
  only logos need transparency, and they are exempt (FR-077).
- **A 6 MB phone photo.** Refused when chosen, before any compression — the 5 MB limit applies to the
  file as picked (FR-076).
- **A phone photo taken sideways.** Re-encoding drops the photo's embedded metadata, including the
  orientation flag, so the step MUST keep the picture the same way up (FR-076).
- **The visitor closes the tab while the success dialog is showing.** The credit already committed
  before the dialog opened; the next visit shows it.
- **An image attached but never submitted.** It is unreachable from every surface and swept; no
  points are credited.
- **The cache flushed or down.** The board returns the same ranking, only slower; submissions still
  credit.
- **The Daily Upload Limit set to 0.** Submissions are switched off: the banner is hidden and a
  direct attempt is refused.
- **The leaderboard window ended.** The countdown shows the ended state, the mission banner is hidden,
  and submissions are refused (FR-047, FR-055). The board stays readable with its final standings.
- **A ticket holder who has not arrived yet.** They can be recognised, see their standing and change
  their username. The mission tells them it opens once their ticket is scanned in (FR-055).
- **A submission started just before the window closes and sent just after.** The moment of
  submission decides it, so it is refused; the attached images are unclaimed and swept.
- **A ticket holder whose ticket has no email.** They cannot be identified, and they keep the default
  name issued with their ticket.

---

## Requirements *(mandatory)*

### A. The public leaderboard page

- **FR-001**: Each published event's leaderboard MUST be reachable at `/events/{slug}/leaderboard`
  without identifying oneself; an unpublished event's MUST NOT be. There is no bare `/leaderboard`
  address: it MUST NOT be a route, and MUST answer as any unknown address does *(clarified
  2026-09-16; it forwarded to the event running today until then, and `GET /events/running` existed
  only to answer that)*.
- **FR-002**: Opening the leaderboard afresh MUST first show a "Welcome to Millions Vault" intro.
  Where the device has no recognised visitor, the intro MUST fade into a "How to Earn Points"
  onboarding; where it has one, FR-003 governs and the onboarding MUST NOT be shown *(amended
  2026-09-21 with FR-003; until then this required the onboarding of every viewer)*. The onboarding
  lists three ways to earn — "Treat Yourself" (merchandise bought by showing the QR ticket), "Do it
  for the Story" (sharing the experience on social media) and "Game On" (game booths, QR ticket
  scanned) — and offers a "View the Leaderboard" action that shows the board.
- **FR-003**: The intro MUST hand over within 3 seconds. Where the device asks for reduced motion, the
  fade MUST be replaced by an immediate change. Returning to the board from the mission page MUST NOT
  replay the intro.
  - *(Changed 2026-09-21)* Where the device **already has a recognised visitor**, the intro MUST hand
    over to the **board**, not to the onboarding: "How to Earn Points" MUST NOT be shown, and no
    action MUST be required to reach the standing. The onboarding teaches how points are earned, and
    a visitor this device knows has met it already — at the gate, on every reload, and between every
    mission. The intro itself still plays: it is the event's branding, not an instruction.
  - The choice MUST be made from the server's own read of the visitor, so no onboarding is painted
    and then withdrawn.
- **FR-004**: The board MUST show at most 20 participants: ranks 1–3 on a podium (first in the centre,
  second on the left, third on the right) and ranks 4–20 as a list. Each entry shows its rank, an
  initials avatar, the username and the total points with thousands separators.
- **FR-005**: The board MUST show usernames and point totals only. No email address, real name,
  ticket code or point-history detail may appear on the page or in any data delivered to it.
- **FR-006**: With fewer than three participants, the unfilled podium places MUST render as empty
  placeholders; with none, an explicit empty state MUST replace the podium and the list.
- **FR-007**: No participant ranked below 20 may appear on the public board or in any public response.
  Zero-point participants are no exception *(clarified 2026-09-17)*: with twenty already on the board,
  a newly admitted visitor ranks 21st or below and MUST NOT appear there.
- **FR-078**: Every visitor leaderboard surface — the intro, the onboarding, the board, the standing
  card, the mission page and the dialogs they open — MUST render in **Outfit**, and the
  "Welcome to Millions Vault" title MUST render in **Overlock** (design nodes `928-1919`,
  `928-2351`, `501-5`, `1493-53`). Both faces MUST be served by the application itself: a board on a
  venue's patchy signal must not depend on a third party answering for its own typography, and no
  visitor's request for a page may be disclosed to one. Staff screens, including the admin and
  super-admin leaderboards, are unchanged and keep Inter. A device that cannot load either face MUST
  fall back to the application's existing sans stack, with the layout intact.
- **FR-079** *(clarified 2026-09-16)*: The event's **leaderboard duration** (spec 028 FR-131's "Set
  Event Time") MUST fall inside the event's own dates. The calendars MUST disable every day outside
  the event, the End calendar MUST also disable days before the chosen start, and the API MUST refuse
  a bound outside the event's dates — a duration is what the visitor board counts, so one set outside
  the event counts a span during which the event was not running.
  - The rule MUST be **day-granular** in the deployment's timezone, so the API and the calendar agree:
    00:00 on the event's first day is inside it even when the event itself starts at 09:00.
  - An **unset bound** is not outside anything. `null` is the all-time board and MUST stay accepted.
  - It is a **write-time rule on the duration endpoint, not an invariant**. Moving an event's dates
    MUST NOT alter, clamp or invalidate a stored duration, and MUST NOT be refused because of one;
    only the next save of the duration has to fit.
  - The start MUST NOT be bounded by the chosen end. The existing "the end must come after the start"
    refusal covers that, and bounding both ways would trap an organiser moving a whole duration later.
  - When the event's dates cannot be read, the calendars MUST stay usable and unbounded; the API's
    refusal is what still holds the rule.

### B. Ranking and live updates

- **FR-008**: Participants MUST be ranked by total points, highest first, counting only points inside
  the event's leaderboard window, with one entry per email address (spec 028 FR-126, FR-127).
  *(Clarified 2026-09-17)* An email holding a ticket the gate has **admitted** is a participant even
  on **0 points**: admission, not a first credit, is what puts a visitor on the board. The window
  decides which points count and never who is on the board, so an admission MUST count whenever it
  happened — before the window opens, inside it, or after it closes. A ticket counts while its status
  is admitted; one withdrawn after admission no longer does, though points already credited to the
  email still rank it. The **staff leaderboards read the same ranking** and MUST list zero-point
  participants too, inside their search and pager.
- **FR-009**: Participants on equal points MUST be ordered by who reached that total first. Ranks are
  never shared (spec 028 FR-129). A participant on 0 points who has never scored reached it when the
  gate admitted them, so zero-point participants MUST be ordered **earliest admission first**, with an
  admission that has no recorded moment after every dated one *(clarified 2026-09-17)*.
- **FR-010**: The ranking MUST derive from the points ledger and MUST stay correct with the cache
  flushed or unavailable (spec 028 FR-128, FR-136).
- **FR-011**: A credit or reversal from any of the four sources — tenant sale, booth award, admin
  adjustment, story submission — MUST reach every open board within 5 seconds, without a reload. That
  covers the podium, the list, the visitor's standing, the header rank and the "YOU" marker. A **gate
  admission** MUST reach every open board within the same bound *(clarified 2026-09-17)*: it is what
  puts a zero-point participant on the board (FR-008).
- **FR-012**: The public board's live feed MUST be separate from the staff feed and MUST carry only
  what FR-005 permits. Whether an entry is the viewer's own MUST be decided without sending other
  participants' emails to the page.
- **FR-013**: No admin action may be needed for ranks to change.

### C. Visitor identification ("COME JOIN US!")

- **FR-014**: An unrecognised viewer MUST be offered "COME JOIN US!". It opens a dialog titled
  "Welcome to the JIVE Challenge!" with the line "Enter the email address associated with your
  e-ticket", an email field with placeholder `name@email.com`, and Continue and Cancel.
- **FR-015**: Continue MUST be unavailable while the field is empty. A submission of only whitespace
  MUST show "Email address is required". A malformed address MUST be refused with a format message
  before any lookup.
- **FR-016**: An email holding at least one issued ticket at the event MUST be recognised: the dialog
  closes and the recognised view (section D) appears. Addresses MUST be compared trimmed and
  lower-cased (spec 028 A-35). **Issued, not admitted** (clarified 2026-09-16): a ticket the gate has
  not scanned yet counts, exactly as one already scanned does; only a withdrawn ticket does not
  (research R5). Gate admission gates the story mission and nothing else (FR-047). Recognition MUST
  also NOT depend on the event's leaderboard window — it is offered from the moment the event is
  published, because the window governs when points can be EARNED, not who the board recognises. A
  visitor recognised on zero points is an ordinary state rather than an error. Admitted, they are on
  the board and have a place like anyone else (FR-008); not admitted, they have none, and FR-026 and
  FR-027 say what they see instead.
- **FR-017**: Any other email MUST show "Email address not registered. Please contact the organizing
  committee if you're already registered." The dialog stays open with the entry intact so another
  address can be tried. The refusal MUST NOT disclose anything beyond the address holding no ticket at
  this event.
- **FR-018**: Cancel MUST close the dialog, send nothing and leave the board unchanged.
- **FR-019**: Identification MUST remain an asserted identity under Principle XII: no password, no
  emailed code, no proof of possession. It MUST NOT be described as authentication, a login, sign-in
  or an account in any specification, contract, document, UI string or code comment. This holds
  because no prize of real value attaches to rank: the subtitle "Earn the most points to win the
  grand prize!" is flavour copy. Attaching a real prize later fires Principle XII's void trigger, and
  identification MUST then gain proof of possession before that change ships.
- **FR-020**: Recognition MUST be remembered on the device, so a returning visitor is recognised
  without re-entering the address. The identifier MUST be held in a cookie page script cannot read,
  with a same-site policy, and every visitor write MUST verify its origin. The identity MUST be scoped
  to one event and confined to the points subsystem. It MUST NOT reach any staff surface, any order,
  or any other visitor's data.
- **FR-021**: Identification, username changes and mission submissions MUST be throttled per client
  address, each with its own switch and env-settable thresholds defaulting to the shipped values
  (Principle IX). The daily allowance in FR-057 is an allowance, not a throttle, and MUST NOT be
  described as one.

### D. The recognised visitor's standing

- **FR-022**: The recognised view MUST replace "COME JOIN US!" with the visitor's chip: an initials
  avatar, the username, an edit control, and "Rank {N}" **only** when N is 20 or better.
- **FR-023**: The recognised view MUST show "YOUR TOTAL POINTS" with the visitor's total — the same
  in-window total the ranking uses, so the card and the board never disagree.
- **FR-024** *(changed 2026-09-17)*: At rank 1 the standing MUST read "🏆 You're in 1st place! Keep it
  up!" with no gap figure and no arrow, as node 1524-30067 draws it.
- **FR-025** *(reversed back 2026-09-21)*: At ranks 2–20 the standing MUST read
  "Need {X} points more to claim 1st place!", where **X is first place's total minus the visitor's**,
  with the singular "point" at a gap of 1. This follows design node **933-3173**, and it WITHDRAWS the
  participant count this requirement named between 2026-09-16 and 2026-09-21: a distance the visitor
  can close by earning beats a count of people they can only outrank, and node 933-3173 is the same
  pill drawn with the points gap.
  - It MUST be computed from the **live** board, so the leader pulling away changes the sentence
    within FR-011's bound and without a reload. Being **overtaken** does not change it — neither
    total moved — though the chip beside it moves in the same frame.
  - The visitor's entry, on the podium or in the list, MUST carry a "YOU" label.
  - The **figure and its unit** MUST be set apart from the rest of the sentence — bold, in the
    foreground colour, against the pill's cyan — with an up arrow leading it, as node 933-3173 draws
    them. It is the only part that moves, so it is the part a returning reader looks for. The same
    emphasis applies to the Top-20 sentence's figure; rank 1's has none, because it carries no figure.
  - The count of people ahead MUST NOT be computed or delivered anywhere: nothing reads it.
- **FR-026** *(wording changed 2026-09-21)*: A visitor not on a **full** board — ranked 21 or below, or
  not a participant at all — MUST read "Need {X} points more to reach Top 20!", where X is twentieth
  place's total minus the visitor's. The two sentences MUST differ only in their last three words, as
  node 933-3173 draws the pill. The visitor's rank number MUST NOT appear anywhere — not in the chip,
  the standing card, the list, or any data delivered to the page — and no "YOU" label is shown.
- **FR-027**: A gap that would be zero or negative (tied on points but placed lower by the tie-break)
  MUST be shown as 1. A gap of 1 uses the singular "point".
  - *(Changed 2026-09-17)* When the board holds **fewer than 20** participants and the visitor is not
    on it, there is no Top 20 to reach — they race for first like everyone on it. The standing MUST
    read the "claim 1st place!" sentence rather than the Top-20 one, and still no rank. *(Changed
    2026-09-21: it named the participants on the board until then; it now names the points to first,
    like every other gap.)* With **nobody** on the board the floor makes that one point.
- **FR-028**: The chip, the "YOU" label and the standing copy MUST switch automatically as live
  changes move the visitor into or out of first place or the Top 20, within the FR-011 bound.
  - **The rows MUST travel** *(clarified 2026-09-16)*. A row that changes place moves from where it
    was to where it now is, and the rows around it shift with it; a row leaving the list — promoted
    onto the podium — MUST stay on screen long enough to fade out and go, rather than blinking out.
    A row arriving fades in. The staff table MUST use the same mechanism, so an overtake looks the
    same on the console as on the venue screen.
  - **The podium MUST NOT animate its places.** Three plinths sliding past each other is the busiest
    thing on a venue screen and says nothing the crown does not. A NAME that changes mid-event MUST
    be noticed instead: it scales up and glows once, then settles.
  - All of it MUST respect a reader's request for reduced motion, and MUST NOT depend on a motion
    library (research R19).
- **FR-029**: The recognised view MUST show an "EVENT ENDS IN" countdown in days, hours, minutes and
  seconds. It counts to the end of the event's leaderboard window, or to the event's end date when
  the window has no end. Once that moment passes it shows an ended state.
- **FR-030**: The recognised view MUST show the banner "UPLOAD YOUR EXCITING INSTAGRAM STORY! Share
  your thrilling moments & earn +{award} Points", leading to the mission page. {award} is the event's
  configured Points per Upload. The banner MUST be hidden when the Daily Upload Limit is 0.

### E. Usernames and the default-name prefix

- **FR-031**: Every visitor at an event MUST have exactly one username there (spec 028 FR-169: one
  address at one event resolves to one name). Until they choose one, it is a **default name** of the
  form `{prefix}_{8 random digits}` (e.g. `JAVER_04817263`), issued with the ticket exactly as today.
  Default names are not unique: a repeat of the 8 digits is tolerated, never retried or refused.
  Existing default names are not converted.
- **FR-032**: The system MUST record, for every username, whether it is a default name or one the
  visitor chose.
- **FR-033**: A visitor's real name — the name captured on their ticket — MUST NEVER appear on a
  public surface.
- **FR-034**: A recognised visitor MUST be able to change their username through a "Change Username"
  dialog with a field, Save and Cancel. Save MUST be unavailable while the field is empty, and a blank
  submission MUST show "Username must not be empty". Cancel changes nothing. A saved name MUST replace
  the previous one everywhere — the public board, the chip, and every staff list — within 5 seconds.
- **FR-035**: A chosen username MUST be 3–24 characters after trimming, using letters, digits, spaces,
  `.`, `_` and `-`, with no control characters or markup. It MUST NOT end in an underscore followed by
  exactly 8 digits, which is the shape of a default name under any prefix. Anything else MUST be
  refused with the rule it broke.
- **FR-036**: A chosen username MUST be unique within the event, compared case-insensitively. A taken
  name MUST be refused with "This username is already taken." Uniqueness MUST be enforced by the
  database: two visitors saving the same name at the same moment MUST leave exactly one holding it. A
  name frees up when its holder changes it or staff reset it (FR-041). Because a chosen name can never
  have the default shape (FR-035), it can never collide with a default name either.
- **FR-037**: Changing an event's prefix MUST re-issue **every default name at that event** under the
  new prefix, whether its ticket was issued before or after the change, keeping each name's 8 digits.
  **Chosen names MUST remain exactly as the visitor set them.** New tickets receive the new prefix.
  This supersedes spec 028 FR-169's final sentence and its "prefix applies forward" clarification.
- **FR-038**: The re-issue MUST be all-or-nothing for the event, MUST be reflected on every surface
  that shows usernames within 5 seconds, and MUST NOT change any point total, rank or tie-break order.
- **FR-039**: Before saving, the prefix editor MUST say that existing default names will change and
  chosen names will not. This replaces today's warning that only new names change.
- **FR-040**: The prefix rules are unchanged: 1–20 characters of letters, digits, `_` and `-`,
  editable by the event's Admin and by a Super Admin on any event.
- **FR-041**: An Admin, or a Super Admin on any event, MUST be able to reset a visitor's chosen
  username back to their own default name — the one issued with their ticket, under the current
  prefix. After the reset it follows prefix changes again. This is the remedy for the rename exposure Principle XII accepts.

### F. The Instagram Story mission

- **FR-042**: A recognised visitor MUST be able to open "Claim Mission Instagram Story". A viewer who
  is not recognised MUST be asked to identify first, and a back control returns to the board.
- **FR-043**: The mission page MUST show the instruction "Complete this mission to earn +{award}
  Points! Make sure you submit the correct proof for the points to be validated by the system." and
  two objectives:
  - **Objective 01: Follow Accounts**
    1. *Proof of Following @jive.expo* — required image
    2. *Proof of Following @manjoindonesia* — required image
  - **Objective 02: Upload Story**
    3. *Proof of Uploading Story* — required image, "Must tag Jive and Manjo"
    4. *Your Story Link* — required *(2026-09-22)*, "Must tag Jive and Manjo", placeholder
       `https://instagram.com/stories/...`

  **The page MUST be laid out as the design draws it** *(clarified 2026-09-16, nodes 548-1793 and
  551-2139)*: the heading and a square back control above **one card**, and inside it the instruction
  against a crimson rule, then the two objectives as panels in the design's cyan. Each proof carries
  its label, a pink note — "(Required)", or the condition for the story and the link — a grey hint
  **derived from the label's own account**, and a drop target that fills the panel's width. The
  target holds its own state: "[ PENDING ]" in the corner while empty, and the file's name over
  "[ UPLOADED ]" once attached (FR-044). Submit is a lit crimson outline, unavailable at half
  strength until FR-046 is satisfied. Every surface colour MUST come from the theme's tokens — the
  card is `--card`, the objectives' accent is `--highlight`, the attached state is `--success` — so
  that re-theming the board cannot leave this page behind.
- **FR-081** *(added 2026-09-16)*: Every surface that can end a visit MUST **ask before it does**,
  and the visitor board MUST have one.
  - **On the board**, an icon beside the visitor's chip forgets the visitor this DEVICE has been
    showing: the per-event cookie is deleted and the board offers "COME JOIN US!" again, without a
    reload and without replaying the arrival. Points, entries and rankings are untouched — nothing is
    told to the API, because the token is a signed claim no session row backs.
  - **Its words MUST NOT describe a session.** Principle XII and FR-019 govern UI strings: the
    control is "Forget this device", and the confirmation says what happens to the phone rather than
    to an account. Staff surfaces keep "Sign out", because staff genuinely sign in.
  - **Being forgotten is per event** (FR-020): a visitor identified at two events stays recognised at
    the other one.
  - **Staff sign-out MUST be confirmed too**, on all five surfaces. The control sits at thumb height
    beside a theme toggle, and a single press used to return a cashier mid-transaction to a sign-in
    screen. Confirming MUST still submit the existing form, so the sign-out remains the POST the
    framework's origin check covers.
- **FR-080** *(clarified 2026-09-16)*: The two accounts the mission asks a visitor to follow MUST be
  **configuration, never literals in the page**.
  - **The event's account** comes from `event_social_media`, which already holds one row per platform
    per event. That table gains a nullable **`username`** — the handle, stored without its `@` — and a
    **`leaderboard`** flag. **At most one row per event may carry the flag**, and the database
    MUST enforce that rather than a read-then-write; a row carrying it MUST have a username, since the
    flag exists to name an account the mission can print.
  - **The platform's own account** comes from the environment (`PLATFORM_INSTAGRAM_USERNAME`),
    because it is the same at every event and is not an organiser's to set. An unset value falls back
    to the shipped default rather than leaving the proof unnamed.
  - The proof labels and hints MUST be composed from those two values (FR-043). With no account
    marked, proof 1 MUST read "1. Proof of Following our Instagram" with a hint to match, and the
    mission MUST still ask for its three proofs.
  - The chosen account MUST reach the visitor surface through the mission's own payload, so the page
    and the submission it would make cannot disagree about who is being followed.
- **FR-044**: Each proof MUST accept one JPG, JPEG or PNG image of at most 5 MB, from the camera or the
  gallery. A file failing either rule MUST be rejected with the reason before anything is submitted.
  Each proof shows "[ PENDING ]" until an image is attached, then "[ UPLOADED ]" with the file name,
  and can be replaced until the visitor submits.
- **FR-045** *(relaxed 2026-09-16; link made REQUIRED 2026-09-22)*: The story link MUST be given, and
  MUST be a valid link — an `http` or `https` address with a host — and nothing more: the Instagram
  host and the `/stories/` prefix are NOT required. A claim naming no story MUST be refused with
  "Please enter your story link."; one naming something that is not an address MUST be refused with
  "Please enter a valid link." In both cases the submission MUST be blocked, and NOTHING — no
  allowance, no ledger entry, no submission row — may be written.
  - The two sentences are SEPARATE on purpose: an empty box has nothing to correct, and "Please enter
    a valid link." aimed at it complains about something the visitor never typed.
  - **Why it stopped being optional.** The duplicate rule below compares a key derived from the link,
    so a claim carrying none collides with nothing — a visitor could post one story and spend a whole
    day's allowance on it by leaving the box empty. The rule that stops a story being claimed twice
    needs every claim to say which story it is.
  - Submissions STORED while the link was optional keep their empty link: the column stays nullable,
    the admin surfaces still render "None" for them, and history is not rewritten by a rule that
    arrived after it.
  - The reason the shape went: a visitor pastes what their phone's share sheet gives them, which is a
    shortlink as often as a story address, and **nothing is verified from the link** (FR-050). A claim
    refused for the shape of an address was a claim refused for nothing.
  - The duplicate rule (section G) is UNCHANGED, and the key it compares is unchanged for every link
    already stored: normalising to host + path produces exactly what the Instagram-only rule produced.
  - `javascript:` and `file:` addresses parse as URLs and MUST be refused: the field holds something a
    reader may follow.
- **FR-046** *(amended 2026-09-22)*: "SUBMIT YOUR DATA" MUST be unavailable until all three proofs
  are attached AND a valid link is given. A link box that has been typed in and then emptied MUST say
  "Please enter your story link." rather than only disabling the button — a visitor facing a dead
  control has no other way to learn what is missing. An UNTOUCHED box MUST stay silent. A submission reaching the server without all three MUST be refused with "Please
  upload the required proof."
- **FR-047**: On submission the system MUST, in order:
  1. confirm the visitor holds a ticket at the event — otherwise "Email address not registered. Please
     contact the organizing committee if you're already registered.";
  2. refuse a submission before the event's leaderboard window opens with "The challenge hasn't
     started yet.", after it closes with "The challenge has ended. Submissions are closed." (spec 028
     FR-275), and from a visitor none of whose tickets at the event has been admitted at the gate with
     "This mission opens once your ticket has been scanned at the entrance." (spec 028 FR-170);
  3. check the daily allowance (section G);
  4. check the story link for duplicates (section G);
  5. record the submission with its three proofs and link, and credit the award — all or nothing.
- **FR-048**: A credited submission MUST open the success dialog the tenant and game-master workspaces
  already share, titled "Mission Completed!" with the sentence "+{award} Points". It carries no
  controls and cannot be dismissed by the visitor. After 3 seconds it MUST close by itself and return
  the visitor to the event's leaderboard, showing their new total without replaying the intro (FR-003).
  A refused submission MUST NOT open it.
- **FR-049**: The award MUST be the event's Points per Upload at the moment of submission (spec 028
  FR-216). A later change MUST NOT alter points already granted.
- **FR-050**: Submissions MUST NOT be verified. No check of an image's content or authenticity, and no
  check that the visitor really follows the accounts or posted the story, gates the award. Staff
  review after the fact, through Story Management, is the remedy (A-04).
- **FR-051**: A submission's ledger entry MUST name the **visitor** as its author and MUST be
  distinguishable from a staff-created entry by its source alone (Principle XI). Visitor History MUST
  label it "Story".
- **FR-052**: Each image MUST go directly to the object store under its own server-minted,
  time-limited, single-object credential that constrains the key, the content type and the maximum
  size — reusing spec 028's upload mechanism, not a second one. Stored proofs MUST be private,
  readable only by staff of the owning event through time-limited links.
- **FR-053**: An image no recorded submission claims MUST be unreachable from every surface and MUST
  be swept, as spec 028 requires of payment proofs.
- **FR-054**: When the object store is unavailable, the mission MUST refuse with a try-again message
  and credit nothing. The board, identification and username changes MUST keep working.
- **FR-055**: The mission page MUST show the FR-047 step-2 notice as soon as it opens, with submission
  unavailable, so a visitor is not asked for three screenshots they cannot claim. The server check at
  submission still applies. The banner (FR-030) MUST be hidden once the leaderboard window has closed.
- **FR-056**: A submission record MUST hold at least: its identifier, the visitor (event and email),
  the time submitted, the three proofs, the story link (empty only on a submission stored before
  2026-09-22), the points earned, and its status —
  active, or deleted with who deleted it and when.

### G. The daily allowance and duplicate stories

- **FR-057**: A visitor (event and email) MUST make at most the event's Daily Upload Limit of
  submissions per calendar day, with the day turning at midnight Asia/Jakarta (spec 028 FR-216,
  FR-071). The JIVE event is configured to 5.
- **FR-058**: The allowance MUST be enforced on the server, atomically, by the database. Any number of
  concurrent submissions against one remaining allowance MUST credit exactly one.
- **FR-059**: At the limit, a submission MUST be refused with "Daily submission limit reached. You can
  submit again tomorrow." It writes no ledger entry, moves no points, and claims no images.
- **FR-060**: The allowance MUST count submissions made. Deleting a submission MUST NOT give it back.
- **FR-061**: A Daily Upload Limit of 0 MUST switch submissions off: the banner is hidden (FR-030) and a
  direct attempt is refused.
- **FR-062**: A story link already used on any submission at the event — by any visitor, deleted or
  not — MUST be refused with "This Instagram Story has already been submitted." Links MUST be compared
  with the host's case, a leading `www.`, the query string, any `#fragment` and a trailing slash
  ignored. Two concurrent
  submissions of one link MUST credit exactly one.
- **FR-063**: The duplicate-link rule stops one story being claimed twice. It is not verification
  (FR-050), and the daily allowance remains the only bound on how many submissions a visitor can make
  (Principle XII).

### H. Story Management (staff)

- **FR-064**: An Admin MUST reach Story Management at `/admin/story-management` for their own event,
  and a Super Admin at `/super-admin/story-management` across events with an event filter. A
  "Story Management" entry MUST appear in both sidebars, filling spec 028 FR-218's slot. Each route and
  data read MUST carry its seeded permission, and every other role MUST be refused.
- **FR-065** *(narrowed 2026-09-16)*: The page, titled "Visitor Submissions" with the subtitle
  "Manage Instagram story proofs and validate visitor points.", MUST list active submissions, newest
  first, in **exactly the columns node 1244-5376 draws**: the username with its initials avatar, the
  email, **one** proofs control, the story link with a copy action, and the points earned. The delete
  action MUST be **frozen** against the horizontal scroll (spec 027 FR-257).
  - The submission's TIME and the visitor's NAME are NOT columns. The list is newest-first, so a time
    column restated the order it was sorted by; the handle already identifies the visitor.
  - The list MUST still be **searchable by username, email or name** (case-insensitive substring):
    what a column shows and what a query reaches are different questions, and staff are handed a name
    as often as a handle. Paged with the console's shared pagination.
- **FR-066** *(amended 2026-09-16)*: Viewing a proof MUST open it through a time-limited link issued
  to staff of the owning event (spec 028 FR-094). The three proofs MUST open **together, in one
  carousel**, one at a time and full width, with the reader told how many there are — three thumbnails
  side by side are three images too small to check a face, a handle or a tag in. It MUST be the same
  component the till's receipts use (`components/shared/proof-dialog.tsx`): a second viewer is how two
  screens that show evidence start disagreeing about what "all of it" means.
- **FR-067**: Delete MUST ask "Delete Point? This will deduct {points} points from {username} total
  score and cannot be undone." with Cancel and Delete.
- **FR-068**: Confirming MUST append a compensating ledger entry that reverses exactly that
  submission's award, mark the submission deleted with who and when, and remove it from the list. The
  original credit and its reversal MUST both stay visible in Visitor History — ledger entries are never
  edited or removed (Principle XI). The board MUST reflect the change within 5 seconds.
- **FR-069**: Deletion MUST reverse the full award even when that takes the visitor's total below zero.
  Two concurrent deletions of one submission MUST produce exactly one reversal. A deleted submission
  cannot be restored.
- **FR-070**: Story Management is a staff surface and MAY show emails and ticket names. It MUST NOT be
  served from the cache, because it is not one of Principle VII's cacheable surfaces.

### I. Verification and observability

- **FR-071**: These flows MUST arrive with end-to-end acceptance coverage in the same change:
  - onboarding to board, the board capped at 20, and no emails or real names on it
  - identification recognised, refused and cancelled
  - standing at #1, at 2–20 with "YOU", and beyond 20 with no rank anywhere
  - a live change moving a visitor across the Top-20 boundary
  - a username change, an empty name and a taken name
  - a prefix change renaming default names but not chosen ones
  - a mission credited, its success dialog closing by itself and returning to the leaderboard, a
    missing proof, an invalid link and a duplicate link
  - an uploaded proof, story screenshot or banner arriving in the store as a JPEG re-saved at 70%
    quality, and a PNG logo arriving unchanged (in the existing tenant and admin-event specs as well as
    the new ones)
  - the daily limit, including concurrent submissions
  - a Story Management deletion reversing points
  - both staff pages refused to other roles
- **FR-072**: Each new acceptance spec file MUST present its own client address, with its own
  `CLIENT_SUBNETS` entry (next free octet: 32).
- **FR-073**: The suite MUST pass with the cache enabled and disabled, and with throttling enabled and
  disabled — a whole-suite property the maintainer runs.
- **FR-074**: Identification outcomes, username changes, prefix re-issues, submissions and deletions
  MUST emit a structured record carrying the route, the outcome and correlation identifiers. The
  record MUST NOT carry email addresses, real names, usernames or story links.
- **FR-075**: Acceptance scenarios MUST arrange tickets, points and submissions through the real API,
  never by writing them into the database.

### J. Image compression before upload (every browser upload)

- **FR-076**: Every photo-type image a browser sends to the object store MUST be converted in the
  browser to **JPEG at 70% image quality** before it is uploaded, whether it was chosen as a JPG, JPEG
  or PNG. That covers spec 028's tenant payment proofs and event banners, and this feature's three
  story proofs (FR-044). The quality is the requirement; the resulting file size varies with the
  picture, and no size target is imposed. The upload is declared as the type actually sent — a PNG
  chosen as a proof arrives in the store as a JPEG.

  Compression runs **only in the transfer to the object store**, immediately before the bytes are
  sent. Choosing a file, the JPG/JPEG/PNG and 5 MB checks, and the on-screen preview all work on the
  original exactly as today, so a file over 5 MB is still refused when chosen (spec 028's limit,
  unchanged). The bytes never pass through the application's server (Principle X), so the browser
  performs the step. The saved image MUST appear the same way up as the original. An image the browser
  cannot re-encode MUST be refused with the flow's existing upload-failed message, and nothing is
  uploaded — an uncompressed fallback is never sent.
- **FR-077**: **Event logos are exempt from FR-076.** A logo MUST be uploaded in its original format
  with no quality loss, so a transparent PNG keeps its transparency on the dark event pages, in the
  e-ticket PDF and in emails.

---

## Key Entities

- **Visitor**: An email address that holds a ticket at an event. It is not an account and has no
  credential. It is identified per event, and carries one username and one daily allowance there.
- **Username**: The visitor's public name at an event. It is either a **default name** (prefix, an
  underscore and 8 random digits; not unique; re-issued under a new prefix with the same digits when
  the prefix changes) or a **chosen name** (unique within the event; set by the visitor, untouched by
  prefix changes). It is never the visitor's real name.
- **Default-Name Prefix**: The event's setting that begins every default name (`JAVER` in the
  requirement). It already exists (spec 028).
- **Story Submission**: One claim of the Instagram Story mission. It carries the visitor, the time,
  three proof images, the story link, the points earned, and its status (active or deleted,
  with who and when). It is never verified.
- **Proof Image**: A private stored image claimed by exactly one submission, in one of three roles:
  following @jive.expo, following @manjoindonesia, or the story itself.
- **Visitor Point Ledger Entry** *(spec 028's, extended)*: It gains the story-submission source and a
  visitor author. A deletion appends a compensating entry that names the deleting staff user.
- **Event Point Settings** *(spec 028's, unchanged)*: Supplies Points per Upload and Daily Upload
  Limit, plus the leaderboard window.

---

## Success Criteria *(mandatory)*

- **SC-001**: A ticket holder goes from opening the leaderboard to seeing their own standing in under
  30 seconds, with nothing but their email address.
- **SC-002**: 0 public pages or public responses carry a visitor's email address, real name or ticket
  code.
- **SC-003**: 0 visitors ranked 21 or below can learn their rank number from any surface or response.
- **SC-004**: A point change appears on every open board within 5 seconds, from any of the four
  sources, in 100% of trials.
- **SC-005**: When 10 complete submissions are sent at once against one remaining daily allowance,
  exactly 1 is credited.
- **SC-006**: When 2 submissions of the same story link are sent at once, exactly 1 is credited.
- **SC-007**: After a prefix change, 100% of default names at the event carry the new prefix within 5
  seconds, and 0 chosen names have changed.
- **SC-008**: 100% of story credits are attributed to the visitor that made them, and 0 to a staff
  user.
- **SC-009**: Each Story Management deletion lowers the visitor's total by exactly the submission's
  award, and leaves both the credit and the reversal visible, in 100% of cases.
- **SC-010**: With the cache flushed, the board returns an identical ranking, differing only in
  latency.
- **SC-011**: 0 chosen usernames collide within an event, with each other or with a default name.
- **SC-012**: A visitor completes the mission — three screenshots attached and submitted — in under 2
  minutes on a phone.

---

## Assumptions

- **A-01**: **Identification is deliberately unguarded — an accepted risk with revisit intent**
  (Principle XII). Anyone who knows an attendee's email can act as them: rename them, use their daily
  allowance, and learn their standing. They cannot take points, spend points, reach a staff surface or
  affect an order. The remedies previously declined were the ticket code as a shared secret and a
  one-time code to the address. Reaffirmed 2026-09-15.
- **A-02**: What bounds the damage is that points carry no value outside the game (Principle VI).
  The "grand prize" in the board's subtitle is flavour copy; no prize of real value is awarded on rank
  (FR-019).
- **A-03**: The prefix in the requirement is `JAVER`. The prefix is per-event configuration, not a
  constant; `jivester` in the older designs is an earlier example value.
- **A-04**: Submissions are unverified by product decision. The design's "for the points to be
  validated by the system" refers to staff review after the fact, not a gate on the award. That is why
  the daily allowance carries the weight of bounding the source, and why Story Management deletion is
  the remedy rather than prevention.
- **A-05**: "Maximum 5 submissions per day" is the JIVE event's value for spec 028's Daily Upload
  Limit, not a new constant. The shipped default of that setting is unchanged.
- **A-06**: The "+100 Points" in the designs is an example. The award is always Points per Upload.
- **A-07**: The two mission accounts, @jive.expo and @manjoindonesia, are fixed for this event.
  Configuring mission accounts per event is out of scope.
- **A-08**: "Holds a ticket" means an issued ticket at the event, the same population spec 028 already
  keys balances by. A held, unpaid or expired booking does not count.
- **A-09**: The public board and staff's leaderboard read the same ranking. There is one ranking with
  two audiences, and the public one sees only its top 20.
- **A-10**: The intro is shown each time the leaderboard page is freshly opened, as designed, for
  recognised and unrecognised viewers alike. The onboarding behind it is shown only to a device with
  no recognised visitor *(withdrawn in part 2026-09-21: this assumed both stages were shown to
  everybody, which is the proposition FR-003 now forbids)*.
- **A-11**: A recognised identity is remembered on the device for up to 30 days. Clearing the
  browser's storage forgets it. The design offers no "not you?" control (Out of Scope).
- **A-12**: The dialog title's "JIVE Challenge" is this event's copy as designed.
- **A-13**: Nothing here changes the guest purchase journey. Identifying oneself has no effect on an
  order or a ticket, and the purchase journey still moves no points (Principle XI).
- **A-14**: Compression (FR-076) is a quality setting, not resizing: an image keeps its pixel
  dimensions. Re-encoding also drops embedded metadata such as a photo's camera location, which is
  welcome for proofs.
- **A-15**: Compression is a browser step, not a server-enforced guarantee. The store cannot tell a
  re-encoded JPEG from an original one, so a modified client could upload an uncompressed image. That
  is acceptable: the 5 MB ceiling, the content-type pin and the byte check remain the controls.

---

## Dependencies

- **D-01**: Spec 028 — landed. This feature reuses its ledger, balances, ranking, live feed, point
  settings (Points per Upload, Daily Upload Limit, leaderboard window), prefix editor and upload
  mechanism.
- **D-02**: **Spec 028 text changes in the same change as the code**:
  - FR-169's final sentence and the "prefix applies forward" clarification, replaced by FR-037;
  - FR-218 and FR-221, where Story Management and the "Story" label now exist;
  - FR-093, where upload credentials are no longer issued only to tenant users;
  - FR-104 and Key Entities, which list three point sources;
  - its upload requirements for payment proofs and event banners, which gain FR-076's compression
    (logos are exempt, FR-077).

  The backend test pinning "a prefix change leaves issued handles alone" is inverted, not deleted.
- **D-03**: Constitution v8.1.0 admits everything here as written: the fourth source (XI), the visitor
  surface (VI, XII) and visitor uploads to the private prefix. **No amendment is needed**, because no
  prize of real value attaches to rank (FR-019).
- **D-04**: `SCHEMA.md` is updated in the same commit as every migration.
- **D-05**: The acceptance suite's `CLIENT_SUBNETS` map gains an entry per new spec file, starting
  at 32.
- **D-06**: The user named an animation library for the intro fade. The plan uses the animation utility
  the frontend already ships instead (research R19). Adding a library later is a frontend dependency
  the constitution requires to be justified in the plan.
- **D-07**: The Figma designs below are consumed at plan time.

---

## Out of Scope

- Automatically verifying a proof: image analysis, Instagram lookups, or confirming follows or story
  tags (A-04).
- Real authentication of a visitor — no password, one-time code or social sign-in (A-01, FR-019).
- A "not you?" or forget-me control on a shared device (A-11).
- A visitor's own history of submissions or points.
- Editing a submission after it is submitted, or restoring a deleted one.
- Configuring the mission's accounts, objectives or copy per event (A-07).
- Pages of the public board beyond the Top 20, a cross-event board, or historical snapshots.
- A visitor reverting their own chosen name to a default name. Staff can (FR-041).
- Points that can be spent, redeemed, transferred or expired (Principle VI).
- Resizing uploaded images, a size target for them, or compressing them on the server (A-14, FR-076).
- Any prize of real value awarded on rank. The subtitle's "grand prize" is flavour copy (FR-019).

---

## Design References

Within the `Project---JIVE` Figma file (`kelTjyctfqKz5pJQ90U6BM`).

| Surface | Nodes |
|---------|-------|
| Intro and onboarding (FR-002) | `928-1919` (Welcome to Millions Vault), `928-2351` (How to Earn Points) |
| Public board (FR-004) | `501-5` |
| Identification dialog (FR-014–FR-017) | `1524-29760` (empty), `1005-178` (placeholder), `1638-258` (not registered), `1046-1597` (filled) |
| Recognised view (FR-022–FR-030) | `1493-53` |
| Change Username (FR-034) | `518-2713` (empty), `1429-7770` (filled), `1127-546` (empty error) |
| Story mission (FR-043–FR-046) | `548-1793` (pending), `551-2139` (uploaded) |
| Mission success (FR-048) | No node of its own — reuses the tenant and game-master success dialog, design node `1777-2410` |
| Story Management (FR-064–FR-068) | `1244-5376` (list), `1458-7567` (delete confirmation, with visitor name column) |

**Typography (FR-078)**: the frames are drawn in **Outfit**, with **Overlock** on the
"Welcome to Millions Vault" title alone. Earlier implementation of this spec used the application's
Inter for both; that was a substitution, and FR-078 withdraws it for these screens.
