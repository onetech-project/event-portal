"use server";

import { type ActionResult } from "@/lib/action-state";
import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import { startSession } from "@/lib/server/session";
import { workspaceForRole } from "@/lib/staff/workspace";
import { staffSignInSchema, type StaffSignInForm } from "@/schema/auth";
import type { LoginResponse } from "@/types/admin/session";

export type StaffSignInResult = ActionResult<StaffSignInForm> & {
  redirectTo?: string;
};

/**
 * Signs a member of staff in. EVERY role arrives here.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE ACTION, TWO KINDS OF IDENTIFIER.
 *
 * `users` carries a CHECK enforcing exactly one identifier: an issued USERNAME
 * for Tenant, Game Master, Admin and Gate Keeper, an EMAIL for the Super Admin.
 * `/auth/login` accepts either and refuses both, so something has to choose
 * which field to send — and that choice lives here rather than in the form,
 * because the form's job is to collect one string and it should not need to
 * know the identity model to do it.
 *
 * The rule is the presence of an `@`. It is not a validation: an entry with no
 * `@` is sent as a username and refused by the API if no such user exists,
 * which is the same answer a wrong username gets. Nothing here decides whether
 * an account exists, and nothing here should.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## Where the caller lands
 *
 * The destination comes from the ACTOR the API returns, not from a parameter.
 * A cashier signing in has no say in which workspace they get, and a `next`
 * cannot be honoured across workspaces: a stale link into `/tenant` carried by
 * a game master would send them somewhere every request is refused.
 */
export async function signIn(
  values: StaffSignInForm,
  next?: string,
): Promise<StaffSignInResult> {
  const parsed = staffSignInSchema.safeParse(values);
  if (!parsed.success) {
    const fieldErrors: StaffSignInResult["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as keyof StaffSignInForm & string;
      fieldErrors[field] ??= issue.message;
    }
    return { status: "error", fieldErrors };
  }

  let session: LoginResponse;
  try {
    session = await apiFetch<LoginResponse>("/auth/login", {
      method: "POST",
      body: identifiedBody(parsed.data),
    });
  } catch (error) {
    return { status: "error", message: signInFailureMessage(error) };
  }

  // The whole response, not fields picked out of it. `sessionCookieWrites`
  // decides which cookies a sign-in produces and what lifetime each carries,
  // and handing it the response rather than five arguments is what stops this
  // call site from having an opinion about the set.
  const workspace = workspaceForRole(session.actor?.role);
  await startSession(session, workspace);

  return { status: "success", redirectTo: destinationFor(workspace, next) };
}

/**
 * Sends the typed identifier as a USERNAME, always.
 *
 * Spec 027 FR-007, rewritten 2026-09-08: every role signs in with a username,
 * Super Admin included. This used to sniff for an "@" and send an `email`
 * instead, because the Super Admin's identifier was an address — that branch is
 * gone with the two-kinds rule.
 *
 * An address typed here is now sent as a username and refused by the API
 * (FR-018), which is the correct outcome: guessing at the caller's intent and
 * re-routing it to a field the server no longer accepts would turn one clear
 * refusal into a confusing one.
 */
function identifiedBody(values: StaffSignInForm): Record<string, string> {
  return { username: values.username.trim(), password: values.password };
}

/**
 * Where to send someone who has just signed in.
 *
 * A `next` is honoured only if it sits inside the workspace this account owns.
 * Anything else — another workspace, an absolute URL, a protocol-relative one —
 * is discarded in favour of the workspace root. Without that check the
 * parameter would be an open redirect dressed as a convenience, and even an
 * honest cross-workspace `next` would land them where every read is refused.
 */
function destinationFor(workspace: string | null, next?: string): string {
  const fallback = workspace ?? "/";
  if (!next || !workspace) return fallback;

  // Must be a path, not a URL. `//evil.example` is a protocol-relative URL that
  // a naive "starts with /" check would accept.
  if (!next.startsWith("/") || next.startsWith("//")) return fallback;

  const path = next.split("?")[0] ?? "";
  const inWorkspace = path === workspace || path.startsWith(`${workspace}/`);
  return inWorkspace ? next : fallback;
}

/**
 * What to tell someone whose sign-in did not work.
 *
 * The API's own message for a refused credential, a lockout or a throttle,
 * because each is written for this screen and each means something different to
 * the person reading it. Anything else gets a message that does NOT imply the
 * credential was wrong — telling an operator their PIN is incorrect when the
 * API is unreachable sends them to an admin to reset a PIN that works.
 */
function signInFailureMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "Something went wrong signing you in. Please try again.";
  }
  if (
    error.code === API_CODES.unauthorized ||
    // A wrong password has its own number since spec 026 FR-019b; its message
    // is the one this screen exists to show.
    error.code === API_CODES.invalidCredentials ||
    error.code === API_CODES.network ||
    error.code === API_CODES.rateLimited
  ) {
    return error.message;
  }
  return "Something went wrong signing you in. Please try again.";
}
