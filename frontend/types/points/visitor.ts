/**
 * The visitor leaderboard's wire shapes (spec 029, contracts/http-api.md).
 *
 * THE VISITOR IS AN ASSERTION, NOT AN ACCOUNT (Constitution Principle XII): an
 * email holding a ticket, supplied without proof. Nothing here is a session,
 * and no type here is named as one.
 *
 * Points are strings, as everywhere in the points API, because the column is
 * NUMERIC(20,2) and a float would round a figure an admin may later dispute.
 */

/** One place on the PUBLIC board. Carries no email, name, balance or time. */
export type PublicEntry = {
  /**
   * Opaque and stable per visitor per event. What the page keys rows on and
   * marks "YOU" with — an email is never sent to the page (FR-005, FR-012).
   */
  entry_id: string;
  /** 1..20. The public board never carries anyone below twentieth (FR-007). */
  rank: number;
  username: string;
  points: string;
};

/** The public board (`GET /leaderboard/:event_id`). */
export type PublicBoard = {
  event: {
    id: string;
    name: string;
    slug: string;
    /**
     * The event's brand logo, or absent.
     *
     * Go serialises the empty string for an event with none, so `""` is the
     * shape this actually arrives in; `null` is admitted so the type matches
     * `EventDetail.logo_url` and one `EventMark` can take either (spec 031
     * FR-007, FR-008). It was a bare `string` used as a truthiness flag, which
     * was true of the wire and silent about the meaning.
     */
    logo_url: string | null;
  };
  /** The leaderboard window's end, or the event's own end (research R21). */
  ends_at: string;
  mission: {
    points_per_upload: string;
    /** Daily Upload Limit above zero and the window not closed. */
    enabled: boolean;
  };
  /**
   * At most 20, ranked 1..n. Empty until somebody scores or the gate admits
   * somebody — an admitted visitor is a participant on "0" (spec 029 FR-008).
   */
  entries: PublicEntry[];
};

/** One live frame from the public stream. */
export type PublicBoardFrame = {
  entries: PublicEntry[];
  /**
   * The viewer's OWN entry id when their total or name moved since their last
   * frame, and nothing else — never another participant's id (FR-007).
   */
  changed: string[];
};

/** How far the visitor is from first place or from the Top 20. */
export type StandingGap =
  | { kind: "defend" }
  | { kind: "first"; points: string }
  | { kind: "top20"; points: string };

/**
 * Whether the visitor can claim the story mission right now, first match wins
 * (data-model §3.5).
 */
export type MissionState =
  "open" | "off" | "not_started" | "ended" | "not_admitted" | "limit_reached";

/** What an accepted identification returns (`POST …/visitor/identify`). */
export type VisitorIdentification = {
  /** Held in an HttpOnly cookie by the server; the page never sees it. */
  token: string;
  expires_at: string;
  visitor: {
    entry_id: string;
    username: string;
    username_is_default: boolean;
  };
};

/** The recognised visitor's standing (`GET /leaderboard/:event_id/me`). */
export type VisitorStanding = {
  entry_id: string;
  username: string;
  username_is_default: boolean;
  /** The in-window total the ranking uses, so the card and board agree (FR-023). */
  points: string;
  /**
   * PRESENT ONLY in the Top 20. Absent — not null — beyond it: a visitor ranked
   * 21st or lower is never told their number (FR-026).
   */
  rank?: number;
  gap: StandingGap;
  ends_at: string;
  mission: {
    state: MissionState;
    points_per_upload: string;
    used_today: number;
    daily_limit: number;
    accounts: MissionAccounts;
  };
};

/**
 * Who the mission asks a visitor to follow and tag (spec 029 FR-080).
 *
 * TWO SOURCES, DELIBERATELY. `follow_event` is one of the accounts the event's
 * own organiser lists, marked as the leaderboard's; `follow_platform` and
 * `platform_name` are Manjo's, the same at every event and configuration rather
 * than a row. Handles arrive WITHOUT their '@' — the page adds it, so one
 * account is never two strings.
 *
 * `follow_event` is EMPTY for an event that has marked none, which the page
 * renders as "our Instagram" rather than as a gap or somebody else's account.
 */
export type MissionAccounts = {
  follow_event: string;
  follow_platform: string;
  platform_name: string;
};

/** The three proofs of one story submission. */
export type StoryProofRole = "follow_event" | "follow_platform" | "story";

/** One minted direct-to-object-store upload for one proof. */
export type StoryCredential = {
  role: StoryProofRole;
  upload_id: string;
  url: string;
  /** Every one is appended to the form BEFORE the file. */
  fields: Record<string, string>;
  expires_at: string;
  max_bytes: number;
};

/** A credited submission (`POST /leaderboard/:event_id/story`). */
export type StorySubmissionResult = {
  submission_id: string;
  points_awarded: string;
  /** The visitor's new in-window total. */
  points: string;
};

/** One row of Story Management (staff). */
export type StorySubmissionRow = {
  id: string;
  /** Super Admin only. */
  event?: { id: string; name: string };
  submitted_at: string;
  /** The name captured on the ticket — staff may see it; the public board never. */
  visitor_name: string;
  username: string;
  email: string;
  story_link: string | null;
  points_awarded: string;
  proofs: StoryProofRole[];
};

/** A short-lived link to one stored proof. */
export type StoryProofLink = {
  role: StoryProofRole;
  url: string;
  expires_at: string;
};
