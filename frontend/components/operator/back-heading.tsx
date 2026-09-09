import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/**
 * A screen title with the way back beside it.
 *
 * Both operator ticket screens carry one, and both go back to their own
 * scanner rather than to `history.back()`. That is deliberate: an operator
 * arrives here from a scan, so "back" means "scan someone else" — while the
 * browser's own history could return them to a spent form, or out of the
 * workspace entirely if they opened the link cold.
 */
export function BackHeading({
  title,
  href,
}: Readonly<{ title: string; href: string }>) {
  return (
    <div className="flex items-center gap-3">
      <Link
        href={href}
        className="flex size-8 items-center justify-center rounded-full bg-card text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" />
        <span className="sr-only">Scan another ticket</span>
      </Link>
      <h1 className="text-base font-semibold text-foreground">{title}</h1>
    </div>
  );
}
