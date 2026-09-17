import { describe, expect, it } from "bun:test";

import {
  USERNAME_EMPTY,
  USERNAME_RESERVED,
  USERNAME_SHAPE,
  identifySchema,
  usernameSchema,
} from "./visitor";

function refusal(email: string): string | undefined {
  const parsed = identifySchema.safeParse({ email });
  return parsed.success ? undefined : parsed.error.issues[0]?.message;
}

describe("identifySchema", () => {
  it("accepts an address, trimmed as typed", () => {
    const parsed = identifySchema.safeParse({ email: "  Arjuna@Gmail.com " });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.email).toBe("Arjuna@Gmail.com");
  });

  // The two sentences are fixed copy (contracts/frontend.md §7), and the API
  // answers with the same ones.
  it("says an empty box is required rather than invalid", () => {
    expect(refusal("")).toBe("Email address is required");
    expect(refusal("   ")).toBe("Email address is required");
  });

  it("says a malformed address is invalid", () => {
    expect(refusal("not-an-address")).toBe("Enter a valid email address");
    expect(refusal("arjuna@")).toBe("Enter a valid email address");
  });
});

describe("usernameSchema", () => {
  function refusal(name: string): string | undefined {
    const parsed = usernameSchema.safeParse(name);
    return parsed.success ? undefined : parsed.error.issues[0]?.message;
  }

  it("accepts a name a visitor would choose, trimmed", () => {
    const parsed = usernameSchema.safeParse("  Arjuna 23  ");

    expect(parsed.success).toBe(true);
    expect(parsed.data).toBe("Arjuna 23");
  });

  it("says an empty box is empty rather than malformed", () => {
    expect(refusal("")).toBe(USERNAME_EMPTY);
    expect(refusal("    ")).toBe(USERNAME_EMPTY);
  });

  it("names the rule a bad name broke", () => {
    expect(refusal("Ar")).toBe(USERNAME_SHAPE);
    expect(refusal("a".repeat(25))).toBe(USERNAME_SHAPE);
    expect(refusal("<b>Arjuna</b>")).toBe(USERNAME_SHAPE);
  });

  /*
    FR-035: it is the shape of an AUTOMATIC name under any prefix, so a visitor
    holding one would be the single name a prefix change failed to follow.
  */
  it("reserves anything shaped like an automatic name", () => {
    expect(refusal("JAVER_04817263")).toBe(USERNAME_RESERVED);
    expect(refusal("Arjuna_00000001")).toBe(USERNAME_RESERVED);
    // Seven digits is not the shape, and is a name somebody may legitimately want.
    expect(usernameSchema.safeParse("Arjuna_0000001").success).toBe(true);
  });
});
