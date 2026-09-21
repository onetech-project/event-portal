/**
 * Whether the staff session a request is carrying is still live (spec 030 US2,
 * acceptance scenario 4).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE GATEKEEPER HAS TO ASK, AND WHY IT COULD NOT BEFORE.
 *
 * The credential is opaque since spec 030 — 32 bytes of randomness, with
 * nothing inside to read. The gatekeeper used to open the token and judge its
 * expiry itself; it cannot now, and with a SLIDING session there would be
 * nothing useful to read even if it could, because the end moves on the API
 * side and this application is never told.
 *
 * So "is this session still good" has exactly one answer-holder: the API. Not
 * asking leaves a revoked staff member looking at a workspace that renders
 * normally until something they do is refused — and on the till, the booth and
 * the gate, nothing is refused until they scan.
 *
 * ONE ROUND TRIP PER STAFF NAVIGATION, and the cost is bounded where it
 * matters: `proxy.ts`'s matcher covers the five staff workspaces and nothing
 * else, so the guest journey — the path Principle X makes guest-first — never
 * pays it. A request carrying no credential is not asked about at all, which is
 * every sign-in screen and every signed-out visitor.
 *
 * IT ALSO RENEWS, and that is not a side effect to remove. Resolving a session
 * IS refreshing it (research R2), so this check slides the session exactly as the
 * page's own reads do. Doing it twice in one navigation costs one extra write
 * at an update age of zero and nothing at all at the shipped 24h.
 *
 * AN OUTAGE IS NOT A REVOCATION. Anything that is not a clean 401 answers
 * `unknown`, and an unknown session is left alone: signing someone out because
 * a health check timed out would be the worst possible reading of silence
 * (FR-014).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { apiBaseUrl } from "./env";
import { SESSION_COOKIE } from "./session";

/**
 * What the API said about the credential.
 *
 * `unknown` is deliberately not called `error`: the question was not answered,
 * which is a different thing from the answer being no.
 */
export type StaffSessionState = "live" | "ended" | "unknown";

/**
 * The route the check calls.
 *
 * `/auth/me` rather than a purpose-built endpoint: it is already held by all
 * five roles through the Account folder, it already resolves the session the
 * way every authenticated request does, and a new route would need its own
 * seeded permission to be reachable at all (see the permission-seed rule in
 * `SCHEMA.md`). Its body is discarded.
 */
const CHECK_PATH = "/auth/me";

/** How long the check waits before giving up and answering `unknown`. */
const TIMEOUT_MS = 2_000;

/**
 * Asks the API whether this credential still names a live, entitled session.
 *
 * The credential travels as the session cookie, which is the staff carrier —
 * the same header `lib/server/api.ts` sends, so this asks the same question the
 * page's own reads will ask a moment later.
 */
export async function checkStaffSession(
  credential: string,
  headers: { forwardedFor?: string | null; traceparent?: string | null } = {},
): Promise<StaffSessionState> {
  const outgoing: Record<string, string> = {
    cookie: `${SESSION_COOKIE}=${credential}`,
  };
  // The client's own address, so the API's throttling and its session list see
  // the browser rather than this server (FR-005c).
  if (headers.forwardedFor) outgoing["X-Forwarded-For"] = headers.forwardedFor;
  if (headers.traceparent) outgoing.traceparent = headers.traceparent;

  try {
    const response = await fetch(`${apiBaseUrl()}${CHECK_PATH}`, {
      headers: outgoing,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (response.ok) return "live";
    // 401 is the API's one answer for revoked, expired, deactivated, unknown
    // and malformed — deliberately indistinguishable (FR-029), and all five
    // mean the same thing here.
    if (response.status === 401) return "ended";
    // A 403 says the session is LIVE and this route is not theirs, which would
    // be a seeding mistake rather than a revocation. 5xx says nothing. Neither
    // may sign anybody out.
    return "unknown";
  } catch {
    // A timeout, a DNS failure, a dropped connection. The question was not
    // answered.
    return "unknown";
  }
}
