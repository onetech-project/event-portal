export function Separator() {
  return (
    // h-10 matches the digit box height (text-xl line + py-1.5) so the colon
    // centers on the red boxes, not the box-plus-label column.
    <span
      aria-hidden
      className="flex h-10 items-center text-xl font-bold text-muted-foreground"
    >
      :
    </span>
  );
}
