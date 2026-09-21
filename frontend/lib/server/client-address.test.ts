import { describe, expect, it } from "vitest";
import { stubEnv } from "@/lib/test/globals";

import { clientAddressFrom, trustProxyHeaders } from "./client-address";

/**
 * Which address this server tells the API a request came from (FR-005c).
 *
 * The API keys every per-client throttle on it, so the two ways to get this
 * wrong are not symmetric: reading the WRONG hop lets a visitor claim any
 * address through us, and reading NONE pools every honest guest onto this
 * server's address until the eleventh is refused checkout.
 */

const headers = (entries: Record<string, string>) => new Headers(entries);

describe("clientAddressFrom", () => {
  it("prefers x-real-ip, which a proxy sets from the peer it accepted", () => {
    expect(
      clientAddressFrom(
        headers({
          "x-real-ip": "203.0.113.7",
          "x-forwarded-for": "198.51.100.1, 203.0.113.7",
        }),
      ),
    ).toBe("203.0.113.7");
  });

  /*
   * The LAST hop is the one the nearest proxy appended. The first is whatever
   * the client claimed — taking it is the classic way this check is got wrong,
   * and it would make every throttle forgeable.
   */
  it("takes the last hop of the chain, never the client's own claim", () => {
    expect(
      clientAddressFrom(
        headers({ "x-forwarded-for": "10.0.0.9, 192.0.2.4, 203.0.113.7" }),
      ),
    ).toBe("203.0.113.7");
  });

  it("tolerates the spacing and empty entries a chain arrives with", () => {
    expect(
      clientAddressFrom(headers({ "x-forwarded-for": " 198.51.100.1 ,, " })),
    ).toBe("198.51.100.1");
  });

  it("reports nothing when no header says where the request came from", () => {
    expect(clientAddressFrom(headers({}))).toBeNull();
    expect(clientAddressFrom(headers({ "x-forwarded-for": "" }))).toBeNull();
  });

  /*
   * Whether a header can be believed is a fact about the deployment, not about
   * this code. With no proxy in front, forwarding what a client sent would
   * launder a spoofed address through a server the API trusts.
   */
  it("forwards nothing when proxy headers are not to be believed", () => {
    stubEnv("TRUST_PROXY_HEADERS", "false");

    expect(trustProxyHeaders()).toBe(false);
    expect(
      clientAddressFrom(headers({ "x-real-ip": "203.0.113.7" })),
    ).toBeNull();
  });

  it("believes them by default, where a proxy is the norm", () => {
    expect(trustProxyHeaders()).toBe(true);
  });
});
