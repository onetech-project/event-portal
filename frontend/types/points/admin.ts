import type { Page } from "@/types/common/paging";

/**
 * The event Admin's management wire types.
 *
 * Points and money are decimal STRINGS, as everywhere else on this wire: a JSON
 * number is an IEEE double, and a total that rounds stops reconciling against
 * the ledger.
 */

/**
 * One tenant, as the management screen shows it (FR-122).
 *
 * Note what is absent and CANNOT be added: revenue, transaction totals,
 * averages — any monetary figure at all. That is not a projection choice. The
 * transaction amount is never stored (FR-090), so there is nothing to put here
 * and no future field could surface one by accident.
 */
export type TenantRow = {
  id: string;
  name: string;
  code: string;
  is_active: boolean;
  staff_count: number;
  points: string;
};

/** How a booth's award limit is decided (FR-071). */
export type LimitMode = "INHERIT" | "UNLIMITED" | "FIXED";

/** What a limit is counted within (FR-071). */
export type AwardPeriod = "LIFETIME" | "DAY" | "WEEK" | "MONTH";

/**
 * One booth, with the award in force and the limit that governs it.
 *
 * There is NO `points` field (FR-124, revised 2026-09-07). The awarded-point
 * total is not withheld from a screen — the API stopped computing one for a
 * booth, so there is nothing to render by accident. The Activity tab lists each
 * award with its own figure, which is what an organiser reads.
 */
export type BoothRow = {
  id: string;
  name: string;
  code: string;
  is_active: boolean;
  staff_count: number;

  /** The value IN FORCE, already resolved against the event. */
  award: string;
  /**
   * The booth's own value, or null when it inherits. Carried beside `award`
   * because an editor must tell the two apart: "10, inherited" and "10, set
   * here" render identically otherwise, and a screen that cannot show the
   * difference cannot be used to clear one.
   */
  award_override: string | null;

  /** null means UNLIMITED. Already resolved against the event. */
  award_limit: number | null;
  award_limit_mode: LimitMode;
  award_period: AwardPeriod;
};

/**
 * One award a booth granted, as its Activity tab lists it (FR-188).
 *
 * These are LEDGER ENTRIES, one row per award. `booth_ticket_awards` is a
 * per-period counter — five awards to one ticket in a day are one row with a
 * count of five — so it could not produce this list even if it were asked to.
 *
 * An award that has been removed is ABSENT: the compensating entry names the
 * one it cancels, and the API filters on that. It is not marked and hidden
 * client-side, because the row that reversed it is not in this list either —
 * an admin adjustment may not carry a booth.
 *
 * Carries points and no money. Unlike a tenant sale there is no amount anywhere
 * near a booth award, so nothing here needs the exception FR-122 spells out.
 */
export type BoothAward = {
  id: string;
  created_at: string;
  /** What this award granted. Positive; the reversal is a separate entry. */
  points: string;
  email: string;
  /** The visitor's handle, resolved per address exactly as the ledger resolves it. */
  username: string;
};

/** Which of the two tenant pricing rules is in force (FR-211). */
export type TenantRuleMode = "MULTIPLY" | "CONDITIONS";

/**
 * How a rule compares a sale against its threshold (FR-213).
 *
 * THE VALUE IS THE ASCII SYMBOL, and that is what is stored and sent. The screen
 * renders `>=` and `<=` as `≥` and `≤`; those glyphs are presentation only and
 * must never reach the wire — a confusable character inside an operator is
 * invisible in a diff and matches nothing on the server.
 */
export type TenantRuleOperator = ">" | "<" | ">=" | "<=" | "=";

/** `MULTIPLY`: every completed step of `amount` earns `point` (FR-212). */
export type TenantRuleMultiply = {
  amount: string;
  point: string;
};

/**
 * One `CONDITIONS` rule (FR-213).
 *
 * There is no id and no position: resolution is by highest matching reward, so
 * order is presentation and never data.
 */
export type TenantRuleCondition = {
  operator: TenantRuleOperator;
  amount: string;
  point: string;
};

/**
 * The whole tenant rule: both modes, and the selector.
 *
 * BOTH BRANCHES ARE ALWAYS PRESENT. `mode` says which one prices a sale; the
 * other is RETAINED, not applied (FR-211) — which is what makes a mode switch
 * reversible without retyping. The API refuses a partial document rather than
 * merging it into what is stored, so a save always sends the whole thing.
 */
export type TenantRule = {
  mode: TenantRuleMode;
  multiply: TenantRuleMultiply;
  conditions: TenantRuleCondition[];
};

/** The event's point configuration (FR-065 to FR-074, FR-211 to FR-216). */
export type PointSettings = {
  tenant_rule: TenantRule;
  default_booth_award: string;
  /** null means UNLIMITED — a real setting, not a missing one. */
  default_award_limit: number | null;
  /** The global every booth follows until it overrides. Never null. */
  default_award_period: AwardPeriod;
  /** What one self-service submission awards (FR-216). */
  social_points_per_upload: string;
  /**
   * How many submissions one visitor may make PER DAY, refilling at midnight
   * Asia/Jakarta (FR-216).
   *
   * There is no period field because the period is FIXED — do not infer one is
   * coming. Zero switches submissions off; there is deliberately no "unlimited",
   * because this cap is the only control on an unverified point source.
   */
  social_upload_limit: number;
};

/*
 * `username_prefix` WAS HERE and is gone from this payload. The column moved to
 * `events` (migration 000039) and this API no longer stores, validates or serves
 * it. Its editor arrives with Event Management (FR-219); until then the seeded
 * value stands and nothing can write it.
 */

/** The event's brand colour, or null for the design system's own palette. */
export type Brand = { brand_primary_color: string | null };

/** One staff account on a roster. It carries no credential — there is none. */
export type StaffRow = {
  id: string;
  username: string;
  /**
   * Contact detail, NEVER credentials (A-19, FR-181). Empty means nobody
   * recorded one, which a roster shows as absent rather than as a blank cell.
   *
   * This was `contact_email` until migration 000033 merged the two address
   * columns into one — two existed only because one of them was a credential,
   * and sign-in moved to usernames for every role (FR-007).
   */
  email: string;
  phone: string;
  display_name: string;
  /**
   * The SEEDED role id (SCHEMA.md §16), which is what the roster colours and
   * icons each row by (FR-205).
   *
   * Resolved by id and never by `role_name`: renaming a role is a display change
   * and must not alter behaviour (migration 000019), and a pill keyed on the
   * name would silently lose its colour the day someone edits `roles.name`.
   */
  role_id: number;
  role_name: string;
  is_active: boolean;
  tenant_id: string | null;
  booth_id: string | null;
  /**
   * The Tenant or Booth NAME (FR-191). Empty for an Admin or a Super Admin —
   * neither is bound to one (FR-005) — which the roster renders as absent.
   */
  assignment: string;
  /**
   * `users.last_login_at`, stamped at sign-in and NOT derived from `sessions`
   * (FR-191): session rows are swept on expiry and cleared by every reset, move
   * and delete, so a session-derived column is blank in normal use.
   *
   * null until the account first signs in, which every freshly created account
   * is.
   */
  last_login_at: string | null;
  /**
   * The event this role is held on, for the Super Admin's cross-event list
   * (FR-191). null on a Super Admin's own row: that role is bound to no event.
   */
  event_id: string | null;
  event_name: string;
  /**
   * What the CALLER may do to this row (FR-189, FR-197), computed by the server
   * from the same actor that enforces the refusal.
   *
   * A COURTESY, not the guard: the API refuses the write regardless of what the
   * screen drew (Principle X). The browser cannot derive these — it does not
   * know who is signed in — and a second copy of the rule is how the screen and
   * the enforcement end up disagreeing.
   */
  can_edit: boolean;
  can_delete: boolean;
};

/**
 * One tenant or booth as a picker or filter offers it (FR-198, FR-203).
 *
 * `event_name` qualifies the row when the list SPANS events, which a Super
 * Admin's unscoped filter does: two events may each have a booth called "Ring
 * Toss", and a list showing that name twice cannot be chosen between. Once an
 * event is chosen the qualifier is redundant and the caller drops it.
 */
export type OrgOptionRow = {
  id: string;
  name: string;
  /**
   * The organisation's short identifier, shown UNDER its name in the create
   * wizard's picker (design nodes 1432-12785, 1432-14465).
   *
   * OPTIONAL on the type, because the Admin's surface answers this shape from
   * its management list rather than from the options endpoint — the picker
   * renders a name without a code rather than the word "undefined".
   */
  code?: string;
  event_name: string;
};

/**
 * Whether a username may still be claimed (FR-204).
 *
 * ADVISORY. The API refuses a taken name at creation with a 409 and the unique
 * index refuses two concurrent creations; this only lets the console say so
 * while the admin is still on the field. It reports RESERVED names rather than
 * live rows — a soft-deleted account keeps its username (FR-192).
 */
export type UsernameAvailability = {
  username: string;
  available: boolean;
};

/** One per-role card above the roster (FR-191). */
export type RoleCount = {
  role_id: number;
  role_name: string;
  active_accounts: number;
};

/** The roster and its cards, which are read together and must agree. */
export type StaffPage = Page<StaffRow> & { role_counts: RoleCount[] };

/**
 * A newly created account, or a reset one.
 *
 * `initial_password` is the ONLY moment the credential exists outside a hash
 * (FR-045). It is not retrievable afterwards, only replaceable — so a screen
 * showing it must make clear it will not be shown again.
 */
export type IssuedCredential = {
  id: string;
  username: string;
  display_name: string;
  role_name: string;
  initial_password: string;
};

/** Where a point movement came from (Principle XI's closed set). */
/**
 * The closed set of Constitution Principle XI. `VISITOR_SUBMISSION` is a
 * visitor's own story submission (spec 029) — the only source no member of
 * staff triggers.
 */
export type LedgerSource =
  "TENANT_SALE" | "BOOTH_AWARD" | "ADMIN_ADJUSTMENT" | "VISITOR_SUBMISSION";

/**
 * One point movement.
 *
 * There is no amount field, and none can be added: the figure was discarded
 * before the transaction row existed (FR-090). A dispute is settled by the
 * proof image, not by arithmetic against a stored sum (A-28).
 */
export type LedgerEntry = {
  id: string;
  email: string;
  /**
   * The visitor's display handle (FR-221), shown beside the address that keys
   * the balance. An EMPTY string is a handle that was never chosen — never
   * null, so nothing has to branch to draw the avatar's initials.
   */
  username: string;
  source: LedgerSource;
  /** Signed. Negative is ordinary — an admin correcting a mis-keyed award. */
  delta: string;
  balance_after: string;
  reason: string;
  /**
   * The staff user's display name, or null for a `VISITOR_SUBMISSION` — that
   * entry's author is the visitor it credits, not a member of staff (spec 029,
   * Constitution Principle XI).
   */
  created_by: string | null;
  created_at: string;
  tenant_name: string;
  booth_name: string;
  /**
   * The rule IN FORCE when the figure was produced (FR-104), so the arithmetic
   * stays verifiable after the configuration changes — which is exactly when a
   * dispute arrives. Null for an award or adjustment, neither of which applies
   * a per-amount rule.
   */
  applied_step_amount: string | null;
  applied_points_per_step: string | null;
  /**
   * There is no `has_proof`, removed 2026-09-10 with FR-221. It said whether a
   * per-row proof CONTROL should be drawn, and this screen became read-only —
   * the proof opens from the tenant Overview now.
   *
   * `balance_after` above is deliberately KEPT though this screen no longer
   * renders it: it states a ledger FACT (FR-104, FR-106) rather than describing
   * a control. Remove the field that implies a control; keep the field that
   * states a fact.
   */
};

/**
 * One page of the history.
 *
 * The shared paging envelope since spec 027 FR-174, so `entries` became `items`
 * and the pager's fields came with it. Every admin list answers in one shape
 * now — a per-list envelope is how two screens end up disagreeing about what a
 * page is.
 */
export type LedgerPage = Page<LedgerEntry>;

/** A short-lived link to one stored proof (FR-094). */
export type ProofLink = {
  id: string;
  url: string;
  content_type: string;
  expires_in_seconds: number;
};

/** One competitor's place in the ranking. */
export type Standing = {
  /**
   * The position in the WHOLE ranking, not within the page or the search
   * results. Page two continues the numbering (FR-171).
   */
  rank: number;
  email: string;
  /**
   * The visitor's display handle (FR-169). One address at one event has one, so
   * two tickets held by the same person show the same name.
   */
  username: string;
  /**
   * False when the visitor CHOSE this name, which is when an admin's "Reset
   * username" has something to reset (spec 029 FR-041).
   */
  username_is_default: boolean;
  /**
   * Points earned INSIDE the leaderboard window (FR-127).
   *
   * May be negative: a void or a booth-award reversal can take a total below
   * zero. An ADJUSTMENT can no longer (FR-110, amended 2026-09-11) — but the
   * other two paths still can, so nothing may assume this is non-negative.
   */
  points: string;
  /**
   * The ALL-TIME total for this event, which is NOT `points` — that counts only
   * the window. Identical until a window is set.
   *
   * Carried so the adjustment dialog can refuse a deduction past it before the
   * round trip (FR-110, FR-223). The endpoint refuses it too; this is the
   * courtesy, not the rule.
   */
  balance: string;
  /**
   * When this email last scored inside the window — the tie-break (FR-129).
   * Carried so a screen can explain why two equal scores are ordered as they
   * are, rather than leaving it looking arbitrary.
   */
  last_at: string;
};

/**
 * The ranking and the window it was computed over.
 *
 * `from`/`to` null means unbounded on that side — the default all-time
 * leaderboard, which is a real configuration rather than an unset one.
 */
export type Leaderboard = {
  /**
   * The top three, and NEVER narrowed by the search (FR-172). The podium
   * answers "who is winning", which has nothing to do with what was typed.
   */
  podium: Standing[];
  /**
   * The table, starting at position 4 in every state. The top three appear here
   * under no circumstances, search included — so a search matching only a
   * podium competitor returns an empty page, and the screen has to say why
   * rather than reporting that nobody was found.
   */
  standings: Standing[];
  /** The shared paging envelope's fields (FR-174), counted BELOW the podium. */
  page: number;
  limit: number;
  total: number;
  total_pages: number;
  from: string | null;
  to: string | null;
};

/**
 * One visitor's activity at one tenant (spec 027 FR-180).
 *
 * Points and NO money, and there is deliberately no field for one: FR-090
 * forbids any response returning the transaction amount and FR-122 makes the
 * organiser's view of a merchant a points view. The aggregate behind this reads
 * the ledger, which has no amount column — so the rule holds by construction.
 */
/**
 * One of a tenant's sales, as the Overview tab lists it (spec 027 FR-180).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONLY TYPE IN THIS APP CARRYING A TRANSACTION AMOUNT.
 *
 * Constitution Principle XI v8.0.0 admits exactly one reader for the figure, and
 * this is its shape on the client. What keeps merchant revenue invisible is that
 * a row carries its OWN amount and nothing sums them — no total, no average,
 * anywhere on the screen or in the envelope around it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type TenantSale = {
  id: string;
  /**
   * The ledger entry this sale wrote. A receipt is minted through the existing
   * per-entry proof path (FR-094) rather than a second endpoint, so the row
   * carries the id that path takes.
   */
  entry_id: string;
  created_at: string;
  /** Decimal string, per row. Never aggregated. */
  amount: string;
  points: string;
  email: string;
  /** The display handle (FR-169), so a visitor reads the same as on the leaderboard. */
  username: string;
  /**
   * Whether a receipt exists — NOT where it is. The address is minted on demand
   * for the one row an admin asks about (FR-094), so listing a page hands out no
   * credentials at all.
   */
  has_receipt: boolean;
};

export type TenantVisitor = {
  email: string;
  /** The display handle (FR-169), so a visitor reads the same as on the leaderboard. */
  username: string;
  points: string;
};
