/**
 * An event's brand colour, as a stylesheet.
 *
 * ## Why a `<style>` element and not an inline `style` on a wrapper
 *
 * The obvious answer is a wrapper `<div style={{ "--primary": hex }}>`, and it
 * is wrong here. Base UI portals its overlays out of the tree — `Dialog`,
 * `Popover`, `Tooltip`, `Select` and the sidebar's mobile `Sheet` all append to
 * `<body>` — so a wrapper's custom properties never reach them. Every
 * confirmation dialog and every mobile nav sheet would render in the default
 * palette while the page behind it was branded.
 *
 * Declaring on `body` covers in-flow and portalled content alike. `:root` and
 * `body` are different elements, so there is no specificity contest with the
 * theme.
 *
 * ## Why redeclaring a variable rebrands anything at all
 *
 * `app/globals.css` declares its palette under `@theme inline`, which inlines
 * each definition into the utilities rather than leaving a `--color-*` in
 * `:root`. `.bg-primary` compiles to `background-color: var(--primary)`, so
 * redeclaring `--primary` on an element rebrands its whole subtree. The
 * existing `.dark` block already works this way.
 *
 * **That `inline` keyword is load-bearing and its removal fails SILENTLY** —
 * drop it and both this and dark mode go inert with no build error. A unit test
 * of the emitted string would still pass, which is why the real guard is an
 * acceptance assertion on the computed colour of a rendered element.
 */

/**
 * Strict `#RRGGBB` or `#RRGGBBAA`, anchored at both ends.
 *
 * The value is interpolated into a stylesheet, so this is a security boundary
 * and not a tidiness check: anything permitting `;` or `}` would let a stored
 * colour close the declaration and open its own rules.
 */
const HEX = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** The six tokens branding touches, and deliberately no more. */
const TOKENS = [
  "--primary",
  "--ring",
  "--sidebar-primary",
  "--sidebar-ring",
] as const;

/**
 * The stylesheet for one event's brand colour, or `""` when it has none.
 *
 * The unset case is not an edge case — it is how the Super Admin console
 * renders, since a Super Admin acts on no single event and has no brand colour.
 * `""` means no `<style>` element, which means the design system's own palette.
 * One code path, not two.
 */
export function brandStyleSheet(hex: string | null | undefined): string {
  if (!hex || !HEX.test(hex)) return "";

  const foreground = readableForeground(hex);
  const declarations = [
    ...TOKENS.map((token) => `${token}:${hex}`),
    `--primary-foreground:${foreground}`,
    `--sidebar-primary-foreground:${foreground}`,
  ].join(";");

  return `body{${declarations}}`;
}

/**
 * Black or white, whichever is legible on the given colour.
 *
 * Computed rather than configured. An organiser picking a brand colour is not
 * choosing a text colour to sit on it, and letting them would make "insufficient
 * contrast" a state the product can be configured into. Deriving it means the
 * pairing is always legible and there is nothing to get wrong.
 *
 * The threshold is WCAG relative luminance at 0.179, which is where contrast
 * against black and against white are equal. A naive `> 0.5` on the raw average
 * would put white text on yellow.
 */
function readableForeground(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) =>
    Number.parseInt(hex.slice(i, i + 2), 16),
  );
  return relativeLuminance(r!, g!, b!) > 0.179 ? "#000000" : "#ffffff";
}

/** WCAG 2.1 relative luminance, on the 0..1 scale. */
function relativeLuminance(r: number, g: number, b: number): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const c = channel / 255;
    // The linearisation WCAG specifies. A plain c/255 would misjudge mid-tones
    // in exactly the range brand colours cluster in.
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
}
