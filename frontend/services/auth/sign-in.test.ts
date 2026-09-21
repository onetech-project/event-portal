import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const apiFetch = vi.hoisted(() => vi.fn());
const startSession = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetch(...args),
  };
});

vi.mock("@/lib/server/session", () => ({
  startSession: (...args: unknown[]) => startSession(...args),
}));

const { signIn } = await import("./sign-in");

const CREDENTIALS = { username: "ring-toss-1", password: "123456" };

function response(role: string, brand: string | null = null) {
  return {
    // The opaque session credential (spec 030). It replaced a JWT called
    // `token`, and nothing here decodes it — which is the point.
    session_token: "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdoaWo",
    expires_at: "2026-09-02T00:00:00+07:00",
    actor: {
      user_id: "6f1b0c9e-0000-4000-8000-000000000001",
      display_name: "Ring Toss",
      role,
      scope_kind: "BOOTH",
      event_id: "6f1b0c9e-0000-4000-8000-000000000002",
      tenant_id: null,
      booth_id: "6f1b0c9e-0000-4000-8000-000000000003",
      brand_primary_color: brand,
    },
  };
}

beforeEach(() => {
  apiFetch.mockReset();
  startSession.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a successful sign-in", () => {
  it("posts the USERNAME, never an email field", async () => {
    apiFetch.mockResolvedValue(response("Game Master"));

    await signIn(CREDENTIALS);

    const [path, init] = apiFetch.mock.calls[0] as [string, { body: unknown }];
    expect(path).toBe("/auth/login");
    expect(init.body).toEqual({
      username: "ring-toss-1",
      password: "123456",
    });
  });

  it("records the workspace and the event's colour", async () => {
    apiFetch.mockResolvedValue(response("Game Master", "#3b82f6"));

    await signIn(CREDENTIALS);

    // THE WHOLE RESPONSE plus the workspace, not fields picked out of it.
    // `sessionCookieWrites` owns which cookies a sign-in produces — including
    // the brand colour and the organisation label — so this call site passes
    // the shape and has no opinion about the set.
    expect(startSession).toHaveBeenCalledWith(
      response("Game Master", "#3b82f6"),
      "/game-master",
    );
  });

  it("lands them in the workspace the API says they own", async () => {
    apiFetch.mockResolvedValue(response("Tenant"));
    await expect(signIn(CREDENTIALS)).resolves.toMatchObject({
      redirectTo: "/tenant",
    });
  });
});

describe("where a `next` may send them", () => {
  beforeEach(() => {
    apiFetch.mockResolvedValue(response("Tenant"));
  });

  it("honours one inside their own workspace", async () => {
    await expect(
      signIn(CREDENTIALS, "/tenant/scan?code=TIX-1"),
    ).resolves.toMatchObject({
      redirectTo: "/tenant/scan?code=TIX-1",
    });
  });

  it("discards one belonging to another workspace", async () => {
    // A stale link into a workspace they do not own would land them where every
    // read is refused — which reads as a broken product, not as a permission.
    await expect(
      signIn(CREDENTIALS, "/super-admin/events"),
    ).resolves.toMatchObject({
      redirectTo: "/tenant",
    });
  });

  it("discards an absolute URL", async () => {
    await expect(
      signIn(CREDENTIALS, "https://evil.example/tenant"),
    ).resolves.toMatchObject({ redirectTo: "/tenant" });
  });

  it("discards a protocol-relative URL", async () => {
    // `//evil.example` is a URL that a naive "starts with /" check accepts, and
    // it is the classic open-redirect payload.
    await expect(
      signIn(CREDENTIALS, "//evil.example/tenant"),
    ).resolves.toMatchObject({
      redirectTo: "/tenant",
    });
  });

  it("does not accept a workspace name as a mere prefix", async () => {
    // `/tenants-report` starts with `/tenant` as a string but is not inside it.
    await expect(signIn(CREDENTIALS, "/tenants-report")).resolves.toMatchObject(
      {
        redirectTo: "/tenant",
      },
    );
  });
});

describe("when it does not work", () => {
  it("reports field errors without calling the API", async () => {
    const result = await signIn({ username: "", password: "1" });

    expect(result.status).toBe("error");
    expect(result.fieldErrors?.username).toBeDefined();
    expect(result.fieldErrors?.password).toBeDefined();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("passes the API's own message through for a refused credential", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(
        401,
        API_CODES.unauthorized,
        "Those sign-in details are incorrect.",
      ),
    );

    await expect(signIn(CREDENTIALS)).resolves.toMatchObject({
      status: "error",
      message: "Those sign-in details are incorrect.",
    });
  });

  // Spec 026 FR-019b: a wrong password has its own number, 401003. Without
  // this branch the one refusal this screen exists to explain would read as
  // "Something went wrong signing you in".
  it("passes the API's own message through for a wrong password", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(
        401,
        API_CODES.invalidCredentials,
        "Those sign-in details are incorrect.",
      ),
    );

    await expect(signIn(CREDENTIALS)).resolves.toMatchObject({
      status: "error",
      message: "Those sign-in details are incorrect.",
    });
  });

  it("passes a lockout or throttle message through", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(
        429,
        API_CODES.rateLimited,
        "Too many attempts. Try again in 15 minutes.",
      ),
    );

    await expect(signIn(CREDENTIALS)).resolves.toMatchObject({
      message: "Too many attempts. Try again in 15 minutes.",
    });
  });

  it("does NOT blame the credential when something else broke", async () => {
    // Telling an operator their PIN is wrong when the API is unreachable sends
    // them to an admin to reset a PIN that works.
    apiFetch.mockRejectedValue(new Error("boom"));

    const result = await signIn(CREDENTIALS);
    expect(result.message).toBe(
      "Something went wrong signing you in. Please try again.",
    );
    expect(startSession).not.toHaveBeenCalled();
  });

  it("opens no session for a role this build does not know", async () => {
    // No workspace means no destination. Guessing one would strand them.
    apiFetch.mockResolvedValue(response("Auditor"));

    const result = await signIn(CREDENTIALS);
    expect(result.redirectTo).toBe("/");
    // No workspace passed at all, so no workspace cookie is written and the
    // gatekeeper reads that as "cannot tell" rather than as a refusal.
    expect(startSession).toHaveBeenCalledWith(response("Auditor"), null);
  });
});
