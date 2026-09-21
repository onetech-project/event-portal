import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The visitor token's cookie (spec 029 research R4).
 *
 * The attributes are the point: Principle XII waives proof of possession, never
 * the handling of the value, so the cookie must be exactly as unreadable and as
 * same-site as the staff one.
 */

const jar = new Map<string, { value: string; options?: unknown }>();
const set = vi.hoisted(() =>
  vi.fn((name: string, value: string, options?: unknown) => {
    jar.set(name, { value, options });
  }),
);
const remove = vi.hoisted(() =>
  vi.fn((name: string) => {
    jar.delete(name);
  }),
);

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const entry = jar.get(name);
      return entry ? { name, value: entry.value } : undefined;
    },
    set,
    delete: remove,
  }),
}));

const {
  clearVisitorToken,
  readVisitorToken,
  setVisitorToken,
  visitorCookieName,
  visitorCookieOptions,
} = await import("./visitor");

beforeEach(() => {
  jar.clear();
  set.mockClear();
  remove.mockClear();
});

describe("the visitor cookie", () => {
  it("is named per event, so two events keep separate identities", () => {
    expect(visitorCookieName("event-a")).toBe("visitor_event-a");
    expect(visitorCookieName("event-a")).not.toBe(visitorCookieName("event-b"));
  });

  it("is unreadable by page script and withheld from cross-site writes", () => {
    expect(visitorCookieOptions(3600)).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 3600,
    });
  });

  it("lives until the token's own expiry", async () => {
    const inAnHour = new Date(Date.now() + 3_600_000).toISOString();

    await setVisitorToken("event-a", "visitor-token", inAnHour);

    const stored = jar.get("visitor_event-a");
    expect(stored?.value).toBe("visitor-token");
    const maxAge = (stored?.options as { maxAge: number }).maxAge;
    expect(maxAge).toBeGreaterThan(3590);
    expect(maxAge).toBeLessThanOrEqual(3600);
  });

  it("reads back only the token for the event asked about", async () => {
    jar.set("visitor_event-a", { value: "token-a" });

    expect(await readVisitorToken("event-a")).toBe("token-a");
    expect(await readVisitorToken("event-b")).toBeNull();
  });

  it("forgets the token when cleared", async () => {
    jar.set("visitor_event-a", { value: "token-a" });

    await clearVisitorToken("event-a");

    expect(await readVisitorToken("event-a")).toBeNull();
  });
});
