/**
 * The ticket holder's own details.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

/**
 * One row of GET /ticket/genders — the gender master list the registration
 * forms build their options from. `name` is the canonical stored value.
 *
 * `id` narrowed from a uuid string to a number in migration 0013. Nothing reads
 * it as data — the form's select binds to `name`, which is also what checkout
 * submits — so it survives only as a React key.
 */
export type GenderOption = { id: number; name: string };
