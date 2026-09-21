/**
 * The route gatekeeper's entry point (frontend-architecture-refactor FR-007, FR-033h).
 *
 * This file holds the framework's two exports and the orchestration that needs a
 * framework request: reading cookies off it, asking whether the session behind
 * them is still live, and clearing them when it is not. What it DECIDES lives in
 * `lib/server/gatekeeper.ts`, which takes a plain description of a request and
 * returns a plain decision — so the rules can be tested without standing up a
 * framework request, and so logic does not collect in the one file the framework
 * compiles apart from the application and may deploy in front of it.
 *
 * `proxy.ts` is this major version's convention — `middleware.ts` is deprecated
 * and renamed — and it **defaults to the Node.js runtime**. That default is what
 * makes reading cookies here straightforward; under the previous edge default it
 * would not have been.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOTHING IS RENEWED HERE ANY MORE (spec 030, the Better Auth model).
 *
 * An earlier draft of this feature refreshed the staff session in this file,
 * because a server component cannot set a cookie and the rotated credential had
 * to reach the browser somehow. There is nothing to rotate now: the session
 * credential lasts as long as the session does, and the API slides the
 * session's end forward in the same statement that resolves it. Refresh is
 * something the API DOES, not something this application asks for, and the
 * cookie the browser holds never changes.
 *
 * WHAT REPLACED IT IS SMALLER AND ASKS A DIFFERENT QUESTION: not "give me a new
 * credential" but "is this one still good". The credential is opaque, so this
 * is the only way to know, and knowing is what sends a revoked staff member to
 * the sign-in screen instead of a workspace that renders normally until
 * something they do is refused (US2, acceptance scenario 4). See
 * `lib/server/staff-session-check.ts` for what the call costs and why an outage
 * signs nobody out.
 *
 * And the cookie has to go with them. A redirect alone would loop: the
 * gatekeeper reads "cookie present" as "signed in" and sends anyone holding one
 * away from a sign-in screen. Clearing it is a cookie write, which is why this
 * still has to happen HERE.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextResponse, type NextRequest } from "next/server";

import { clientAddressFrom } from "@/lib/server/client-address";
import { decide } from "@/lib/server/gatekeeper";
import {
  SESSION_COOKIE,
  SESSION_CREDENTIAL_COOKIES,
} from "@/lib/server/session";
import { checkStaffSession } from "@/lib/server/staff-session-check";

/**
 * Where the gatekeeper runs — declared, never defaulted (FR-010b).
 *
 * The framework intercepts **every request** unless told otherwise. Left
 * unstated, that means a session check on every image, font and framework asset
 * the guest journey loads — on the path the Constitution makes guest-first by
 * principle.
 *
 * Scoped to the staff surfaces rather than to "everything except assets", so a public route
 * added tomorrow is outside it by construction rather than by someone
 * remembering to exclude it (FR-010c). Public routes therefore have no session
 * evaluated at all, which is the requirement — not merely permitted, but never
 * asked (FR-010a).
 *
 * THE FIVE WORKSPACE PREFIXES AND NOTHING ELSE. `/api/admin/*` and
 * `/api/super-admin/*` were matched while this file refreshed, because those
 * handlers call the API with the staff credential and a spent credential had to
 * be refreshed before they used it. They belong outside again, and now for a
 * second reason as well: their callers are `fetch` and `EventSource`, which
 * take a redirect as a file to save or a stream to reconnect to. The handler's
 * own 401 is the only thing they can act on.
 */
export const config = {
  matcher: [
    "/super-admin",
    "/super-admin/:path*",
    // The four role workspaces spec 027 adds. Declared here before their pages
    // exist, so each arrives guarded rather than being retrofitted — a page
    // that ships unmatched is a page nobody notices is unguarded.
    "/admin",
    "/admin/:path*",
    "/tenant",
    "/tenant/:path*",
    "/game-master",
    "/game-master/:path*",
    "/gate-keeper",
    "/gate-keeper/:path*",
  ],
};

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const credential = request.cookies.get(SESSION_COOKIE)?.value;

  /*
    A SERVER ACTION IS LEFT ENTIRELY ALONE, and this is not an optimisation.

    An action POSTs to the page's OWN address, so it arrives here like any
    navigation — and redirecting it throws away what the person had typed and
    replaces a refusal they could read with one they cannot. Spec 026 FR-019b
    exists for exactly that: an admin whose session ended elsewhere must be told
    "Sign in to continue." beside the form, not bounced mid-submission.

    So the check is skipped and the cookie is left in place: the action reaches
    the API, is refused, and renders its own message. The next NAVIGATION is
    what sends them to sign in.

    `next-action` is set by the framework on every server action and on nothing
    else.
  */
  const isServerAction = Boolean(request.headers.get("next-action"));

  /*
    A PREFETCH IS NOT A VISIT, and asking about one is pure cost.

    The App Router prefetches every `<Link>` it can see or that is hovered, so a
    staff console with a sidebar full of them produces several of these per
    page. Each was resolving the session — multiplying the API calls, and
    widening the window in which a page is on screen but not yet interactive,
    which is where tests and people both trip.

    Nothing is lost by skipping them: a prefetch only fills the router cache,
    and the real navigation that follows is checked. A revoked session is caught
    there, one navigation later at worst — and redirecting a prefetch would
    cache the redirect rather than the page, which is worse than not asking.

    Both headers are checked because the framework has used both spellings.
  */
  const isPrefetch =
    request.headers.get("next-router-prefetch") === "1" ||
    request.headers.get("purpose") === "prefetch";

  // ASKED ONLY WHEN THERE IS SOMETHING TO ASK ABOUT. A signed-out visitor
  // carries no credential, so every sign-in screen and every redirect to one
  // costs nothing.
  const ended =
    !isServerAction &&
    !isPrefetch &&
    Boolean(credential) &&
    (await checkStaffSession(credential!, {
      forwardedFor: clientAddressFrom(request.headers),
      traceparent: request.headers.get("traceparent"),
    })) === "ended";

  // Off the REQUEST first, so `decide` below sees an unauthenticated visitor
  // and sends them to their workspace's sign-in screen — rather than seeing a
  // cookie, calling them signed in, and letting the page render.
  if (ended) {
    for (const name of SESSION_CREDENTIAL_COOKIES) {
      request.cookies.delete(name);
    }
  }

  const decision = decide(
    {
      pathname: request.nextUrl.pathname,
      search: request.nextUrl.search,
      next: request.nextUrl.searchParams.get("next"),
      cookie: (name: string) => request.cookies.get(name)?.value,
    },
    Date.now(),
  );

  const response =
    decision.kind === "redirect"
      ? NextResponse.redirect(new URL(decision.to, request.url))
      : NextResponse.next({ request });

  // And off the BROWSER, so the next request does not present them again. The
  // expiry marker is deliberately left: it carries no credential, and it is the
  // only thing that can still tell the sign-in screen whether this was an
  // expiry or a revocation (FR-015).
  if (ended) {
    for (const name of SESSION_CREDENTIAL_COOKIES) {
      response.cookies.delete(name);
    }
  }

  return response;
}
