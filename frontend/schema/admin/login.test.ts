import { describe, expect, it } from "bun:test";

import { loginSchema } from "./login";

describe("loginSchema", () => {
  it("accepts valid credentials", () => {
    expect(
      loginSchema.safeParse({
        email: "admin@example.com",
        password: "secret123",
      }).success,
    ).toBe(true);
  });

  it("rejects a malformed email", () => {
    expect(
      loginSchema.safeParse({ email: "admin", password: "secret123" }).success,
    ).toBe(false);
  });

  it("rejects an empty password", () => {
    expect(
      loginSchema.safeParse({ email: "admin@example.com", password: "" })
        .success,
    ).toBe(false);
  });
});
