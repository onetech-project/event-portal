import { Info, QrCode } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";

/**
 * An operator workspace's home: one instruction, one button (spec 027 FR-149).
 *
 * The tenant and the game master differ by two sentences and a destination, so
 * this is one component with copy passed in rather than two screens that would
 * drift. What must NOT drift is the shape — a cashier and a booth operator are
 * often the same person on the same evening, and a button that moved between
 * the two would cost a mis-scan.
 *
 * The notice is above the button on purpose. It states the precondition —
 * payment completed, game completed — and a precondition below the control it
 * gates is read after the press.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A BUTTON, NOT A LINK, AND THE DIFFERENCE IS THE CAMERA (2026-09-11).
 *
 * This was a `<Link>` to `/tenant/scan` and its two siblings. Those routes are
 * gone: the press now opens the camera on this very screen, so the browser is
 * asked for the device by the tap itself rather than by a page the operator
 * has not looked at yet. Chrome remembers a camera refusal permanently, and an
 * unbidden prompt is the one people dismiss.
 *
 * No directive here. It takes a callback and renders markup, so it belongs to
 * whichever client component owns the scanner state — pushing the boundary any
 * lower than that is what the census exists to prevent.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function ScanPrompt({
  title,
  instruction,
  onScan,
}: Readonly<{
  title: string;
  instruction: React.ReactNode;
  /** Opens the camera. Reached from this press, which is the whole point. */
  onScan: () => void;
}>) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-6 px-6 py-10">
      <Card className="w-full border-border bg-card">
        <CardContent className="flex flex-col items-center gap-2 px-6 py-5 text-center">
          <Info aria-hidden className="size-6 text-highlight" />
          <h1 className="text-base font-bold text-foreground">{title}</h1>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {instruction}
          </p>
        </CardContent>
      </Card>

      <button
        type="button"
        onClick={onScan}
        className="flex w-full max-w-sm flex-col items-center justify-center gap-2 rounded-[12px] bg-primary px-6 py-6 font-bold tracking-wide text-primary-foreground transition-opacity hover:opacity-90"
      >
        <QrCode aria-hidden className="size-6" />
        SCAN TICKET NOW
      </button>
    </main>
  );
}
