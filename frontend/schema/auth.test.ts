import { describe, expect, it } from "bun:test";

import { STAFF_SECRET_MIN_LENGTH, staffSignInSchema } from "./auth";

const valid = { username: "tenant-01", password: "123456" };

describe("staffSignInSchema", () => {
  it("accepts a username and a secret at the shipped minimum", () => {
    expect(staffSignInSchema.safeParse(valid).success).toBe(true);
  });

  it("trims the username", () => {
    // A pasted username carrying whitespace is the ordinary way this happens,
    // and the API matches exactly — so an untrimmed value fails as "no such
    // account", which is the least helpful refusal available.
    const parsed = staffSignInSchema.safeParse({
      ...valid,
      username: "  tenant-01  ",
    });
    expect(parsed.success && parsed.data.username).toBe("tenant-01");
  });

  it("requires a username", () => {
    const parsed = staffSignInSchema.safeParse({ ...valid, username: "   " });
    expect(parsed.success).toBe(false);
  });

  it("imposes no format on the username", () => {
    // A username carries no event and the system imposes nothing beyond global
    // uniqueness. A format rule here would refuse accounts the API would accept.
    for (const username of [
      "ada",
      "TENANT_01",
      "booth.3",
      "ring-toss-2",
      "用户",
    ]) {
      expect(staffSignInSchema.safeParse({ ...valid, username }).success).toBe(
        true,
      );
    }
  });

  it("refuses a secret below the shipped minimum", () => {
    expect(
      staffSignInSchema.safeParse({ ...valid, password: "12345" }).success,
    ).toBe(false);
  });

  it("accepts a secret LONGER than the minimum", () => {
    // The minimum is deployment configuration and this is only its shipped
    // default. A check that demanded exactly six characters would refuse a
    // credential the server issued.
    expect(
      staffSignInSchema.safeParse({
        ...valid,
        password: "a-much-longer-passphrase",
      }).success,
    ).toBe(true);
  });

  it("does not require the secret to be digits", () => {
    // The PIN input is a presentation choice for two of the four workspaces.
    // The schema is shared by all of them, including the two using a password.
    expect(
      staffSignInSchema.safeParse({ ...valid, password: "letmein" }).success,
    ).toBe(true);
  });

  it("ships a minimum of six, matching the operator design's PIN", () => {
    expect(STAFF_SECRET_MIN_LENGTH).toBe(6);
  });
});
