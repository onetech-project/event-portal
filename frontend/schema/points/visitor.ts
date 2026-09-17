import { z } from "zod";

/**
 * What the identification dialog may submit (spec 029 FR-014–FR-016).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE EXACT WORDS ARE THE CONTRACT, AND THEY ARE THE API'S TOO.
 *
 * "Email address is required" and "Enter a valid email address" are fixed by
 * contracts/frontend.md §7 and acceptance scenarios assert them. The API refuses
 * the same two shapes with the same two sentences, so a visitor sees one message
 * whether the dialog caught it or the server did — this only saves the round
 * trip, it is not the enforcement.
 *
 * TRIMMED BEFORE ANYTHING ELSE. A pasted address arrives with a trailing space
 * often enough that refusing it would read as the product being broken; the
 * ledger keys on the canonical form anyway.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Note what is NOT here: no password, no code, no second factor. The visitor
 * identity is an assertion (Constitution Principle XII) and this file must not
 * grow a field that pretends otherwise.
 */
export const identifySchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Email address is required")
    .pipe(z.email("Enter a valid email address")),
});

export type IdentifyInput = z.infer<typeof identifySchema>;

/**
 * What Change Username may submit (spec 029 FR-035).
 *
 * The rules mirror `visitorUsername` in `internal/points/visitor_service.go`
 * AND the table's own CHECK, in that order of authority: the database is the
 * guarantee, the API is the enforcement, and this is what saves a visitor a
 * round trip to be told what the field could have told them.
 *
 * THE LAST RULE IS THE ONE THAT LOOKS ARBITRARY. A name ending in an underscore
 * and eight digits is the shape of an automatic name under any prefix — and a
 * visitor holding one would keep it through a prefix change (FR-037), becoming
 * the single name that did not follow the prefix and looking exactly like a
 * re-issue that failed.
 */
export const USERNAME_EMPTY = "Username must not be empty";
export const USERNAME_SHAPE =
  "Choose a name of 3 to 24 letters, digits, spaces, dots, underscores or hyphens.";
export const USERNAME_RESERVED =
  "That name is reserved: it looks like an automatic name.";

export const usernameSchema = z
  .string()
  .trim()
  .min(1, USERNAME_EMPTY)
  .regex(/^[A-Za-z0-9 ._-]{3,24}$/, USERNAME_SHAPE)
  .refine((value) => !/_[0-9]{8}$/.test(value), USERNAME_RESERVED);

export type UsernameInput = z.infer<typeof usernameSchema>;
