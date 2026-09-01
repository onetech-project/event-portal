/**
 * The thin vertical divider between the info bar's cells (Figma 4-5). Hidden
 * when the bar wraps on small screens — a vertical line between stacked rows
 * would read as noise.
 */
export function CellSeparator() {
  return (
    <span
      aria-hidden
      className="hidden h-10 w-px self-center bg-background/20 sm:block"
    />
  );
}
