/**
 * The route gatekeeper's entry point (frontend-architecture-refactor FR-007, FR-033h).
 *
 * This file holds the framework's two exports and nothing else. What it decides
 * lives in `lib/server/gatekeeper.ts`, which takes a plain description of a
 * request and returns a plain decision — so the rules can be tested without
 * standing up a framework request, and so logic does not collect in the one file
 * the framework compiles apart from the application and may deploy in front of
 * it.
 *
 * `proxy.ts` is this major version's convention — `middleware.ts` is deprecated
 * and renamed — and it **defaults to the Node.js runtime**. That default is what
 * makes reading cookies here straightforward; under the previous edge default it
 * would not have been.
 */

import { NextResponse, type NextRequest } from "next/server";

import { decide } from "@/lib/server/gatekeeper";

/**
 * Where the gatekeeper runs — declared, never defaulted (FR-010b).
 *
 * The framework intercepts **every request** unless told otherwise. Left
 * unstated, that means a session check on every image, font and framework asset
 * the guest journey loads — on the path the Constitution makes guest-first by
 * principle.
 *
 * Scoped to `/super-admin` rather than to "everything except assets", so a public route
 * added tomorrow is outside it by construction rather than by someone
 * remembering to exclude it (FR-010c). Public routes therefore have no session
 * evaluated at all, which is the requirement — not merely permitted, but never
 * asked (FR-010a).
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

export function proxy(request: NextRequest): NextResponse {
  const decision = decide({
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    next: request.nextUrl.searchParams.get("next"),
    cookie: (name) => request.cookies.get(name)?.value,
  });

  return decision.kind === "continue"
    ? NextResponse.next()
    : NextResponse.redirect(new URL(decision.to, request.url));
}
