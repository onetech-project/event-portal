import { ApiError } from "@/lib/api-client";

/**
 * Reads one of THIS application's own endpoints, never the ticketing API
 * (frontend-architecture-refactor FR-001, FR-003a, FR-005).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The same name as the server wrapper, deliberately.
 *
 * `lib/server/api.ts` also exports `apiFetch`. One vocabulary, two
 * implementations, and the **import path** is what selects between them — which
 * keeps the boundary a check a linter can express (FR-005f) rather than a
 * runtime branch inside a module both sides could import.
 *
 * This one can never reach the ticketing API. There is no argument, option or
 * fallback that would let it: its destination is this application, always.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Every surviving interactive read goes through here. Their credential — where
 * they need one — is an HttpOnly cookie this code cannot see, so the request
 * goes to a read-only route handler in `app/api/`, which holds it and forwards
 * upstream on the browser's behalf.
 *
 * The route handlers return their payload already unwrapped, so there is no
 * envelope to peel here; a failure still arrives as the API's `{code, message}`
 * so a caller can branch on the business code rather than on message text.
 */
export async function apiFetch<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: "no-store" });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      code?: number;
      message?: string;
    };
    throw new ApiError(
      response.status,
      body.code ?? response.status * 1000,
      body.message ?? `Request failed with status ${response.status}.`,
    );
  }

  return (await response.json()) as T;
}
