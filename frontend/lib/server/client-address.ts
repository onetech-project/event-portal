/**
 * Which address this server tells the API a request came from.
 *
 * Its own module, and that placement is load-bearing: `lib/server/api.ts` reads
 * `next/headers`, which is unavailable in the request gatekeeper, and the
 * gatekeeper needs this rule too when it renews a session (spec 030). Keeping
 * the rule here lets both callers share it without either dragging the other's
 * dependencies along.
 */

/**
 * Whether headers set by an upstream proxy may be believed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * This flag is the whole of the frontend's half of FR-005c/FR-005d, so it is
 * worth being plain about what it buys.
 *
 * The API accepts a forwarded address from this server alone (FR-005d). That
 * closes the spoofing hole only if this server does not launder it: forwarding a
 * visitor-supplied header unchecked would let any visitor claim any address,
 * through us, and the narrowing would achieve nothing.
 *
 * The framework gives a server component no access to the socket's peer
 * address — there is no equivalent of it in this version — so a proxy header is
 * the only source available, and whether it can be believed is a fact about the
 * deployment's topology rather than anything this code can determine. Hence a
 * setting.
 *
 * Default true, because every environment where the limits matter has a proxy in
 * front of it, and the two failure modes are not symmetric. Trusting the header
 * with no proxy present costs a determined visitor's evasion of a rate limit
 * they could already evade. NOT forwarding costs every honest guest: they all
 * arrive at the API from one address, and the eleventh is refused checkout
 * because ten others are mid-payment (SC-021).
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function trustProxyHeaders(): boolean {
  return process.env.TRUST_PROXY_HEADERS !== "false";
}

/**
 * The visitor's address, as far as this server can tell.
 *
 * `x-real-ip` first: a proxy sets it to the peer it actually accepted the
 * connection from, overwriting anything the client sent. `x-forwarded-for` is a
 * chain, and the LAST entry is the one the nearest proxy appended — the first is
 * whatever the client claimed, which is the classic way this check is got wrong.
 *
 * Null when there is nothing to go on. Then no header is sent and the API sees
 * this server's address for every guest, which is honest about what we know and
 * is the local-development case.
 */
export function clientAddressFrom(inbound: Headers): string | null {
  if (!trustProxyHeaders()) return null;

  const realIP = inbound.get("x-real-ip")?.trim();
  if (realIP) return realIP;

  const chain = inbound.get("x-forwarded-for");
  if (!chain) return null;

  const hops = chain
    .split(",")
    .map((hop) => hop.trim())
    .filter(Boolean);
  return hops.at(-1) ?? null;
}
