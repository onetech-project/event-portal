/**
 * Which workspace an account belongs to, and where that workspace lives.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOT THE SECURITY BOUNDARY. Read this before using anything here.
 *
 * The API decides access, by matching each request's method and route pattern
 * against the permissions the actor's role actually holds. Everything in this
 * file is a ROUTING hint: it stops one role's workspace being rendered for
 * someone who does not own it, which is FR-037's requirement that no markup,
 * data or code be transmitted for a workspace the role does not own.
 *
 * A forged workspace cookie therefore buys nothing. It gets a page shell
 * rendered whose every read is then refused by the API — a worse experience
 * than the redirect, and no more access. Nothing here should ever become the
 * thing that grants.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** The five workspace prefixes, longest-first so matching is unambiguous. */
export const WORKSPACE_PREFIXES = [
  "/super-admin",
  "/game-master",
  "/gate-keeper",
  "/tenant",
  "/admin",
] as const;

export type WorkspacePrefix = (typeof WORKSPACE_PREFIXES)[number];

/**
 * The two workspaces that share screens, and therefore share an API choice.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE API PREFIX AND THE SCREEN PREFIX ARE THE SAME WORD, IN ALL FIVE.
 *
 * They were not always. The Gate Keeper's screens were `/gate-keeper` while its
 * API was `/gate`, so a path built by interpolating a workspace worked in four
 * places and 404'd in the fifth — the kind of bug that ships, because the four
 * that work are the ones anybody tests by hand. Migration 000060 renamed the
 * API to match, which is why `useStaffWorkspace` can now hand out one value for
 * both purposes.
 *
 * KEEP IT THAT WAY. A new staff route whose API prefix differs from its screens
 * brings the exception back, and the hook would start lying rather than start
 * failing.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type StaffWorkspace = "admin" | "super-admin";

/**
 * A screen's workspace plus, for a Super Admin, the event it is acting on.
 *
 * An Admin needs no event: theirs comes from their credential, which is what
 * makes another event's data unaddressable rather than merely unlinked.
 */
export type StaffEventSurface =
  { workspace: "admin" } | { workspace: "super-admin"; eventId: string };

/**
 * Which of the two shared workspaces an address belongs to, or null.
 *
 * Built on `workspaceForPath` so there is ONE mapping from address to
 * workspace in the application — the same one the route gatekeeper uses to
 * decide whether a page may be rendered at all. Two mappings would eventually
 * disagree, and the disagreement would be invisible: a screen calling the wrong
 * workspace's API is refused by that API, which reads as a permissions bug.
 */
export function staffWorkspaceForPath(pathname: string): StaffWorkspace | null {
  switch (workspaceForPath(pathname)) {
    case "/admin":
      return "admin";
    case "/super-admin":
      return "super-admin";
    default:
      return null;
  }
}

/**
 * Role name to workspace, keyed on the name the API returns.
 *
 * The names are the seeded `roles.name` values, which are human-readable by
 * design and carry no machine meaning anywhere else — authorization matches
 * routes, never names. This map is the one place a name is read, and it is read
 * to choose a URL rather than to decide access.
 */
const WORKSPACE_BY_ROLE: Readonly<Record<string, WorkspacePrefix>> = {
  Tenant: "/tenant",
  "Game Master": "/game-master",
  Admin: "/admin",
  "Gate Keeper": "/gate-keeper",
  "Super Admin": "/super-admin",
};

/** The workspace a role owns, or null for a role this build does not know. */
export function workspaceForRole(
  role: string | undefined,
): WorkspacePrefix | null {
  if (!role) return null;
  return WORKSPACE_BY_ROLE[role] ?? null;
}

/**
 * The workspace a path belongs to, or null for a public path.
 *
 * Longest match wins, and it must: `/game-master` and `/gate-keeper` share no
 * prefix, but a future workspace could, and a first-match scan would then
 * silently route it wrong.
 */
export function workspaceForPath(pathname: string): WorkspacePrefix | null {
  let best: WorkspacePrefix | null = null;
  for (const prefix of WORKSPACE_PREFIXES) {
    const matches = pathname === prefix || pathname.startsWith(`${prefix}/`);
    if (matches && (best === null || prefix.length > best.length)) {
      best = prefix;
    }
  }
  return best;
}

/**
 * Where a workspace's sign-in screen lives.
 *
 * One per workspace, and the reason is COPY rather than access: each screen
 * names the role it admits — "Please log in to access your game master" — and a
 * single generic page cannot, because it does not know which role is about to
 * sign in. The screen itself is one shared component; only the words differ.
 *
 * It grants nothing. Opening `/admin/login` makes nobody an admin; the API
 * decides that, and the role a person actually holds decides where they land
 * afterwards.
 */
export function loginPathFor(workspace: WorkspacePrefix): string {
  return `${workspace}/login`;
}

/** Whether a path IS a sign-in screen, for any workspace. */
export function isLoginPath(pathname: string): boolean {
  const workspace = workspaceForPath(pathname);
  return workspace !== null && pathname === loginPathFor(workspace);
}
