/**
 * The address an event name implies (spec 027 FR-252).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS IS A PREVIEW, NOT THE AUTHORITY.
 *
 * The slug it derives is shown in the form's disabled Slug input so an organiser
 * can SEE the address their name is about to produce. The server still owns
 * whether that slug is free — uniqueness is not a thing this side can know — and
 * `eventFormSchema` still validates whatever is finally submitted.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The output either matches `^[a-z0-9]+(?:-[a-z0-9]+)*$` or is `""`. There is no
 * third case: a name of nothing but punctuation yields the empty string rather
 * than a lone hyphen, because "" is what the required-field message is for and a
 * "-" would pass the eye and fail the pattern.
 */
export function slugify(name: string): string {
  return (
    name
      .normalize("NFKD")
      // Combining marks, so "Café" becomes "cafe" rather than losing the e.
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      // Every run of anything else collapses to ONE hyphen, which is what keeps
      // "Jazz  —  Night" from producing the double hyphen the pattern refuses.
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
  );
}
