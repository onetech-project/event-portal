"use client";

import { Camera, Gamepad2, ShoppingBag, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * How points are earned, shown once before the board (spec 029 FR-002, design
 * node 928-2351).
 *
 * The three ways are the ledger's three visitor-facing sources in the order a
 * visitor meets them at the venue: a purchase at a tenant, the story mission,
 * a booth game. The copy is the design's, verbatim.
 */
export function EarnPointsOnboarding({
  onContinue,
}: Readonly<{ onContinue: () => void }>) {
  return (
    <section
      aria-labelledby="earn-points-title"
      className="flex min-h-dvh flex-1 flex-col items-center justify-center gap-10 px-4 py-10 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-700"
    >
      <h1
        id="earn-points-title"
        className="text-center text-3xl font-extrabold text-foreground sm:text-[40px]"
      >
        How to Earn Points
      </h1>

      <div className="flex w-full max-w-lg flex-col gap-6">
        <ul className="flex flex-col gap-4 rounded-[20px] border bg-card p-6">
          {WAYS.map((way) => (
            <li
              key={way.title}
              className="flex items-start gap-3 rounded-2xl border bg-black/20 p-4"
            >
              <way.icon
                aria-hidden
                className="mt-0.5 size-4.5 shrink-0 text-primary"
              />
              <p className="text-xs leading-[19.5px] text-foreground">
                <strong className="font-bold">{way.title}: </strong>
                {way.body}
              </p>
            </li>
          ))}
        </ul>

        <Button
          type="button"
          onClick={onContinue}
          className="h-auto w-full rounded-full px-10 py-4.5 text-base font-extrabold"
        >
          View the Leaderboard
        </Button>
      </div>
    </section>
  );
}

const WAYS: ReadonlyArray<{ icon: LucideIcon; title: string; body: string }> = [
  {
    icon: ShoppingBag,
    title: "Treat Yourself",
    body: "Snag some awesome merch! Just flash your QR Ticket when you buy, and watch your points grow.",
  },
  {
    icon: Camera,
    title: "Do it for the Story",
    body: "Having a blast? Prove it! Share your excitement at the venue on your socials.",
  },
  {
    icon: Gamepad2,
    title: "Game On",
    body: "Step up to the Game Booths, crush the challenges, and get that QR Ticket scanned!",
  },
];
