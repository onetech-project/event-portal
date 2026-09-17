/**
 * A points figure as the visitor board prints it: thousands separated, no
 * trailing zeros — `"24180.00"` reads `24,180` (design node 1493-53).
 *
 * The API sends points as a decimal STRING (NUMERIC(20,2)); this is the one
 * place the public board turns one into text, so the podium, the list and the
 * standing card cannot disagree about how 1,000 looks.
 *
 * A value that is not a number is returned as sent rather than printed as
 * "NaN" — a figure the page cannot read is still better shown than invented.
 */
export function formatPoints(points: string): string {
  const value = Number(points);
  if (points.trim() === "" || !Number.isFinite(value)) return points;
  return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}
