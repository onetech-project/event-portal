/**
 * How a visitor is NAMED on screen: a display name, and the initials drawn in
 * its avatar.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A STANDING CARRIES A USERNAME NOW. THIS MODULE USED TO SAY IT COULD NOT.
 *
 * Its first version derived a name from the email's local part, because
 * `Standing` then had no name field. Since spec 028 every visitor has a DEFAULT
 * handle stamped on their ticket (`attendees.username`, `{prefix}_{8 digits}`),
 * and since spec 029 they may CHOOSE one (`visitor_usernames`), which wins. The
 * API resolves which applies; the staff board and the public board both
 * receive the result as `username`.
 *
 * `displayNameOf` remains as the fallback for a row that somehow arrives with
 * no username — the staff screens pass `username || email` — and `initialsOf`
 * is fed the username directly on the public board, which never receives an
 * email at all (spec 029 FR-005).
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
