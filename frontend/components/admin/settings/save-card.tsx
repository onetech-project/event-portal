"use client";

import { PencilLine } from "lucide-react";

import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The floating save card (FR-217, node 2157-3818).
 *
 * FLOATS OVER THE CONTENT — rounded, narrower than the column, centred — rather
 * than spanning the viewport edge to edge. The full-bleed bar this replaced read
 * as browser chrome; this reads as a thing belonging to the page it is saving.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT IS ALWAYS MOUNTED, AND THAT IS WHAT MAKES THE EXIT ANIMATION SAFE.
 *
 * FR-217 wants it to fly in when the form becomes dirty and fly back out when it
 * stops being — which means it has to survive `dirty` going false, or there is
 * nothing left on screen to animate. The obvious shape is a `leaving` flag
 * alongside `dirty`, and it carries three hazards the requirement had to spell
 * out: the flag drifting from `dirty`, a re-dirty mid-exit queueing a second
 * card, and a click landing during the fade saving a form that is already clean.
 *
 * Never unmounting removes all three rather than managing them:
 *
 *   - There is NO second state. `visible` is `dirty`, passed straight down, so
 *     the two cannot disagree.
 *   - A re-dirty mid-exit REVERSES the transition, because a CSS transition
 *     interpolates from wherever it currently is. Nothing to cancel, nothing to
 *     queue.
 *   - Inertness is one attribute, below.
 *
 * A TRANSITION, NOT `animate-in`/`animate-out`. Those are keyframes that play
 * once on mount; there is no mount here, and nothing for them to play on the way
 * out. Transitioning between two class states is what runs in both directions.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## `aria-hidden` is doing real work, in two places
 *
 * It takes the card out of the accessibility tree while it is away, so a screen
 * reader is not told about a save control that is not offered. And because
 * Testing Library's `getByRole` skips hidden subtrees, the assertions that this
 * card is ABSENT until the form is dirty keep meaning exactly what they meant
 * when it really was unmounted.
 *
 * `pointer-events-none` and the disabled buttons are the other half: a click
 * landing during the fade must not save a form that is already clean.
 *
 * ## A refused Apply is explained HERE as well as at the top of the form
 *
 * The admin pressed Apply at the bottom of a long form, and the refusal used to
 * render only at its top — off screen, so Apply read as a button that did
 * nothing (FR-016b, 2026-09-17). `errors` is the form's unplaced sentences; the
 * ones that belong to an input are on that input.
 */
export function SaveCard({
  visible,
  onDiscard,
  pending,
  ready,
  errors = [],
}: Readonly<{
  /** Whether the form has unsaved changes. The ONLY thing deciding this card. */
  visible: boolean;
  onDiscard: () => void;
  pending: boolean;
  ready: boolean;
  /** Why the last Apply was refused, where no input shows it. */
  errors?: readonly string[];
}>) {
  return (
    <div
      aria-hidden={!visible}
      /*
        PINNED TO THE VIEWPORT BOTTOM, INSIDE THE CONTENT COLUMN.

        `left` is `--content-inset-left`, which `SidebarShell` publishes from its
        own sidebar state (16rem expanded, the rail's width collapsed, 0 on
        mobile). With `right-0` and `justify-center` the card centres on the
        content area rather than on the whole page — a viewport-centred card sits
        visibly left of its own content, because the sidebar owns part of that
        width.

        `sticky` WAS TRIED AND WITHDRAWN. It pins only while the containing block
        extends below the fold, so a form that ends above the viewport left the
        card stranded mid-screen with dead space beneath it. That is what sticky
        means, not a value that could be tuned.
      */
      className={cn(
        "fixed bottom-6 right-0 left-(--content-inset-left) z-20",
        "flex justify-center px-4",
        "transition-all duration-200 ease-out motion-reduce:transition-none",
        visible
          ? "translate-y-0 opacity-100"
          : "pointer-events-none translate-y-4 opacity-0",
      )}
    >
      <div className="flex w-full max-w-2xl flex-wrap items-center gap-4 rounded-xl border border-border bg-card/95 p-4 shadow-lg backdrop-blur">
        <FormErrorAlert errors={errors} className="basis-full" />

        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted"
        >
          <PencilLine className="size-5" />
        </span>

        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Save Changes</p>
          <p className="text-sm text-muted-foreground">
            Save your changes to keep your data up to date.
          </p>
        </div>

        <div className="flex shrink-0 gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onDiscard}
            // Disabled while away as well as while saving: a disabled button is
            // not focusable, so the card cannot be tabbed into on its way out.
            disabled={pending || !visible}
          >
            Discard
          </Button>
          <Button type="submit" disabled={pending || !ready || !visible}>
            {pending ? "Saving…" : "Apply Changes"}
          </Button>
        </div>
      </div>
    </div>
  );
}
