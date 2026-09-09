/**
 * How a visitor is NAMED on staff screens.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONLY IDENTITY A STANDING CARRIES IS AN EMAIL ADDRESS.
 *
 * The leaderboard design (node 1109-7764) shows a username — "Jivester_23" —
 * beside an avatar of initials. No such field exists: `Standing` is
 * `{rank, email, points, last_at}`, and the ledger identifies a visitor by
 * email because that is what a ticket is issued against.
 *
 * So the local part of the address stands in. It is derived, never stored, and
 * this module is the single place that derivation happens — if a real display
 * name is added later, both call sites change here and nowhere else.
 *
 * The cost is stated: `j.doe+jive@example.com` reads as "j.doe", and two people
 * at different domains with the same local part look identical on screen. The
 * EMAIL column beside it is what disambiguates, which is why the table keeps
 * both and the podium — which has room for one — shows the derived name.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** The part before `@`, with any `+tag` dropped. Falls back to the whole input. */
export function displayNameOf(email: string): string {
  const local = email.split("@")[0] ?? "";
  const untagged = local.split("+")[0] ?? "";
  return untagged || email;
}

/**
 * Up to two initials for the avatar.
 *
 * Split on the separators people actually use in an address — dot, underscore,
 * hyphen — so `budi.santoso` gives "BS" rather than "BU". A single word gives
 * its first two characters, because one letter in a 72px circle reads as an
 * error rather than as an initial.
 */
export function initialsOf(email: string): string {
  const name = displayNameOf(email);
  const words = name.split(/[._\-\s]+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}
