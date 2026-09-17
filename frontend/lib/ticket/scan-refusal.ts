import { formatDateTime } from "@/lib/format";

/**
 * Why a scanned code was refused, what the operator is told, and the address
 * that carries it home (spec 028 FR-151, FR-274, FR-275; research Decision 28).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE ADDRESS FOR EVERY REFUSAL, BUILT IN ONE PLACE.
 *
 * All three ticket screens — the till's, the booth's and the gate's — refuse a
 * code by redirecting to their workspace home, and the home tells the operator
 * why. It used to be a parameter per reason (`?invalid=`, `?notAdmitted=`);
 * eight reasons that way is eight reads and an eight-branch notice. Now it is
 * `?refused=<reason>&code=<code>` plus the instants the notice names, and a
 * `t` that makes every refusal a distinct address.
 *
 * The pages build the address through `refusalAddress` so that `t` cannot be
 * forgotten on one branch: without it, a second refusal of a code still held up
 * to the lens is a byte-identical address, and the scanner's ignore interval
 * would never re-arm (FR-274).
 * ─────────────────────────────────────────────────────────────────────────────
 */

export const REFUSAL_REASONS = [
  "not_found",
  "not_admitted",
  "used",
  "revoked",
  "not_yet_valid",
  "expired",
  "leaderboard_not_open",
  "leaderboard_closed",
  "signed_out",
] as const;

export type RefusalReason = (typeof REFUSAL_REASONS)[number];

export function isRefusalReason(value: string): value is RefusalReason {
  return (REFUSAL_REASONS as readonly string[]).includes(value);
}

/**
 * Whether a WRITE's refusal means the leaderboard window has closed or not yet
 * opened since the ticket was scanned (spec 028 FR-275) — `409015` or `409016`.
 *
 * The till and the booth do not word these themselves. They re-read the page,
 * whose scan now refuses too and redirects home with the one legible notice
 * (research Decision 30's reasoning). Numbers rather than `API_CODES`, because
 * that module is server-only and these callers are client components; the
 * values are `apperr.Numeric`'s, and the test below pins them.
 */
export function isLeaderboardWindowRefusal(code: number | undefined): boolean {
  return code === 409015 || code === 409016;
}

export type RefusalFacts = {
  code: string;
  /** When an already-used ticket was used. RFC3339, or absent. */
  at: string | null;
  /** A window's bounds, RFC3339. Either may be absent. */
  from: string | null;
  until: string | null;
};

/**
 * The workspace-home address a refusal redirects to.
 *
 * `t` is the refusal's server instant and is a CHANGE MARKER only — the browser
 * never compares it with its own clock. The instants are display data: a forged
 * address shows its author a wrong date in a toast on their own screen, and
 * nothing is read, admitted or credited from it.
 */
export function refusalAddress(
  home: string,
  reason: RefusalReason,
  code: string,
  instants: {
    at?: string | null;
    from?: string | null;
    until?: string | null;
  } = {},
  now: number = Date.now(),
): string {
  const params = new URLSearchParams({ refused: reason, code });
  for (const key of ["at", "from", "until"] as const) {
    const value = instants[key];
    if (typeof value === "string" && value !== "") params.set(key, value);
  }
  params.set("t", String(now));
  return `${home}?${params.toString()}`;
}

/** "from X to Y", "from X" or "until Y" — whatever the window actually has. */
function windowPhrase(
  from: string | null,
  until: string | null,
): string | null {
  if (from && until) {
    return `from ${formatDateTime(from)} to ${formatDateTime(until)}`;
  }
  if (from) return `from ${formatDateTime(from)}`;
  if (until) return `until ${formatDateTime(until)}`;
  return null;
}

/**
 * What each refusal says.
 *
 * The words are the operator's next action, so each reason names the fact that
 * action turns on: the CODE (did I scan the right thing?), the TIME a ticket was
 * used (passed back over a fence, or scanned twice?), or the WINDOW (come back
 * when?). Instants are formatted in the DEVICE's zone: the product carries no
 * per-event timezone, and a handset at the venue is in the venue's (FR-151).
 */
const COPY: Record<
  RefusalReason,
  (facts: RefusalFacts) => { title: string; description: string }
> = {
  not_found: ({ code }) => ({
    title: "Ticket not recognised",
    // The CODE is named. "Not recognised" alone leaves an operator unsure
    // whether they scanned the wrong thing or the scanner misread it.
    description: `${code} is not a ticket for this event. Try scanning again.`,
  }),
  /*
   * Spec 027, FR-170. A ticket that has not been through the gate is real, is
   * for this event, and still cannot earn anything. Told "not recognised" an
   * operator would send a paying visitor away; the one useful instruction is to
   * point them at the entrance.
   */
  not_admitted: ({ code }) => ({
    title: "Not checked in yet",
    description: `${code} has not been scanned at the entrance. Send the visitor to the gate first.`,
  }),
  used: ({ code, at }) => ({
    title: "Already checked in",
    // WHEN, because a ticket passed back over a fence and one scanned twice by
    // mistake look identical without it (FR-143). A ticket admitted before the
    // admission record existed has no time to name.
    description: at
      ? `${code} was used at ${formatDateTime(at)}.`
      : `${code} has already been used.`,
  }),
  revoked: ({ code }) => ({
    title: "Ticket not valid",
    description: `${code} has been revoked.`,
  }),
  not_yet_valid: ({ code, from, until }) => {
    const window = windowPhrase(from, until);
    return {
      title: "Ticket not valid yet",
      description: window
        ? `${code} is valid ${window}.`
        : `${code} is not valid yet.`,
    };
  },
  expired: ({ code, from, until }) => {
    const window = windowPhrase(from, until);
    return {
      title: "Ticket expired",
      description: window
        ? `${code} was valid ${window}.`
        : `${code} is no longer valid.`,
    };
  },
  // Spec 028 FR-275. Nobody can earn, whatever they hold, so the code is not the
  // point — the WINDOW is, both ends whenever both are set.
  leaderboard_not_open: ({ from, until }) => {
    const window = windowPhrase(from, until);
    return {
      title: "Points not open yet",
      description: window
        ? `Points can be earned ${window}.`
        : "Points can't be earned at this event yet.",
    };
  },
  leaderboard_closed: ({ from, until }) => {
    const window = windowPhrase(from, until);
    return {
      title: "Points have closed",
      description: window
        ? `Points could be earned ${window}.`
        : "Points can no longer be earned at this event.",
    };
  },
  /*
   * Spec 026 FR-019b. The OPERATOR's session has ended — deactivated, reset, or
   * signed out elsewhere — and the ticket was never looked at. Every failed read
   * used to become "not recognised", which told a gate keeper a good ticket was
   * bad. The browser still holds the cookie, so the gatekeeper lets the page
   * render and a sign-in screen would bounce straight back here; saying so on
   * the home, where the sign-out control is, is the one honest place.
   */
  signed_out: () => ({
    title: "You have been signed out",
    description:
      "Your session has ended, so nothing was checked. Sign out and sign in again to keep scanning.",
  }),
};

export function refusalCopy(
  reason: RefusalReason,
  facts: RefusalFacts,
): { title: string; description: string } {
  return COPY[reason](facts);
}
