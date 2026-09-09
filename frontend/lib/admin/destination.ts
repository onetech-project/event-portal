/**
 * The login redirect contract (frontend-architecture-refactor FR-008, research R11).
 *
 * Behaviour that already existed, undocumented and uncovered by the acceptance
 * suite, which had to survive being rebuilt on the server. Its producer used to
 * be the client route guard; that is now the gatekeeper, and if the guard were
 * not carried across with it the login screen would quietly lose its memory of
 * where the admin was headed — with nothing failing anywhere.
 *
 * Deliberately free of server-only imports: the gatekeeper, the login action and
 * the login page all apply it, and one definition across the three is the point.
 */

/**
 * The Super Admin's sign-in screen, and the fallback for a path belonging to no
 * workspace.
 *
 * Each workspace has its own (see `loginPathFor`), because each names the role
 * it admits. This one is the console's.
 */
export const ADMIN_LOGIN_PATH = "/super-admin/login";

/** Where an admin lands after signing in with nowhere particular in mind. */
export const DEFAULT_ADMIN_DESTINATION = "/super-admin/events";

/**
 * Only same-origin admin paths are honoured as a post-login destination.
 *
 * Redirecting to whatever a query parameter says would turn the login screen
 * into an open redirect — a link that looks like ours, landing somewhere else,
 * having just been handed a freshly authenticated session.
 *
 * `//evil.example` is the case worth naming: it begins with a slash, so a
 * `startsWith("/")` check waves it through, and it is a protocol-relative URL to
 * another origin entirely.
 */
export function safeDestination(next: string | null | undefined): string {
  if (!next || !next.startsWith("/super-admin/") || next.startsWith("//")) {
    return DEFAULT_ADMIN_DESTINATION;
  }

  // Folding the login route back on itself would bounce a signed-in admin
  // straight into the screen they just left.
  return next.split("?")[0] === ADMIN_LOGIN_PATH
    ? DEFAULT_ADMIN_DESTINATION
    : next;
}
