import type { iconsData } from "./icons-data";

/**
 * One row of the icon catalogue.
 *
 * Derived from the generated data rather than declared beside it, so the shape
 * cannot drift from what the generator actually emits (frontend-architecture-refactor FR-028f). The
 * import is type-only: nothing of the 285KB catalogue reaches the bundle
 * through this file.
 */
export type IconData = (typeof iconsData)[number];
