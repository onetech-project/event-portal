"use client";

import { XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  type CarouselApi,
} from "@/components/ui/carousel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusAlert } from "@/components/ui/feedback";

/** One image in the carousel. `caption` labels it where a set is mixed. */
export type ProofSlide = {
  /** Stable within one set — an upload id, or the proof's role. */
  key: string;
  /** A presigned read at the object store. Short-lived by design (FR-094). */
  url: string;
  /** What this image is, when the set holds more than one KIND of thing. */
  caption?: string;
};

/**
 * THE proof viewer — one dialog for every screen that shows stored images
 * (spec 027 FR-180, spec 029 FR-066).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A DIALOG RATHER THAN A NEW TAB, AND EVERY IMAGE RATHER THAN THE FIRST.
 *
 * A proof is checked AGAINST the row beside it — this amount, this visitor,
 * this claim. A new tab takes the reader away from the thing they are comparing
 * it to and then leaves them to find their way back to the right page of a
 * paged list.
 *
 * And a row may own SEVERAL images: a till attaches a set, a story submission
 * always carries three. An earlier version of the till's dialog opened
 * `proofs[0]` and discarded the rest, so a sale with two photos looked
 * identical to one with a single photo — an admin settling a dispute could be
 * reading partial evidence with nothing on screen to say more existed. The
 * carousel exists for that, not for decoration, which is why the counter is not
 * optional: with one image there is nothing to page and the controls stay out
 * of the way, and with several the reader is told how many there are before
 * they decide they have seen enough.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * EXTRACTED FROM `tenant/receipt-dialog.tsx` on 2026-09-16, when Story
 * Management needed the same thing. It lives in `shared/` because two audiences
 * now use it — the admin's till review and the admin's story review — and a
 * second copy is how two screens that show evidence start disagreeing about
 * what "all of it" means.
 *
 * Uploads are `image/jpeg` or `image/png` only (`objectstore.go`), so every
 * proof renders as an image and no document viewer is needed. The URLs are
 * short-lived presigned reads held only while this is open — closing it drops
 * them rather than caching an address for a private object.
 */
export function ProofDialog({
  open,
  slides,
  title,
  description,
  loading = false,
  failure = null,
  onClose,
}: Readonly<{
  open: boolean;
  /** Empty while `loading`, or when the caller has nothing to show. */
  slides: ProofSlide[];
  title: string;
  /** What the set is, for a reader who cannot see it. Replaced by the counter
   *  once there is more than one image to count. */
  description: string;
  /** The images are still being fetched — a caller that mints links on open. */
  loading?: boolean;
  failure?: string | null;
  onClose: () => void;
}>) {
  const [api, setApi] = useState<CarouselApi>();
  const [current, setCurrent] = useState(1);

  /*
    SUBSCRIBE ONLY. No setState in the effect body.

    An earlier version seeded `current` with `api.selectedScrollSnap() + 1` here
    and `react-hooks/set-state-in-effect` refused it — correctly: a synchronous
    setState in an effect cascades a second render. The seed is also
    unnecessary. This dialog mounts a FRESH carousel every time it opens, and a
    fresh carousel is on its first slide, so `current` starts at 1 by
    initialisation and only ever moves in response to the external system —
    which is precisely the shape the rule asks for.
  */
  useEffect(() => {
    if (!api) return;
    const onSelect = () => setCurrent(api.selectedScrollSnap() + 1);
    api.on("select", onSelect);
    // Embla keeps the subscription until told otherwise.
    return () => {
      api.off("select", onSelect);
    };
  }, [api]);

  const several = slides.length > 1;

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      {/*
        `p-0` and `gap-0` because the header and footer are BARS that reach the
        dialog's edges (node 2149-2459), which the default padding would inset.
        `bg-background` rather than the default `bg-popover` so the body sits
        DARKER than those bars — the design's contrast runs that way round, and
        with `--popover` and `--card` sharing a value the bars would otherwise
        vanish into the body.
      */}
      <DialogContent
        showCloseButton={false}
        className="gap-0 overflow-hidden bg-background p-0 sm:max-w-md"
      >
        <DialogHeader className="flex-row items-center justify-between gap-3 border-b border-border bg-card p-5">
          <div className="flex items-baseline gap-2">
            <DialogTitle>{title}</DialogTitle>
            {/*
              The counter sits where a description would, which is what the
              design leaves room for. Rendered as the DESCRIPTION so assistive
              technology is told how many proofs there are rather than having to
              infer it from the images.
            */}
            <DialogDescription className={several ? undefined : "sr-only"}>
              {several ? `Proof ${current} of ${slides.length}` : description}
            </DialogDescription>
          </div>
          {/*
            The dialog's own close is disabled above and rendered here instead:
            the built-in one is absolutely positioned against the content box,
            which puts it near the top edge rather than centred in this bar.
          */}
          <DialogClose render={<Button variant="ghost" size="icon-sm" />}>
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogClose>
        </DialogHeader>

        <div className="p-6">
          {failure !== null ? <StatusAlert>{failure}</StatusAlert> : null}

          {loading && failure === null ? (
            // A shell rather than a spinner: a box appears where the image
            // will, so the dialog does not jump when it arrives.
            <div className="h-64 animate-pulse rounded-lg bg-muted" />
          ) : null}

          {!loading && failure === null ? (
            <>
              <Carousel setApi={setApi} className="w-full">
                <CarouselContent>
                  {slides.map((slide, index) => (
                    /*
                      EVERY SLIDE THE SAME HEIGHT, and the image centred in it.

                      Proofs are a receipt in portrait, a screenshot in
                      whatever a phone took — so slides sized to their own
                      image made the dialog jump on every press, and put the
                      arrows (which centre on the CONTENT's height) somewhere
                      other than the middle of the picture. A fixed box with
                      `items-center` gives the image a vertical centre that
                      does not move between slides, which is the same line the
                      arrows sit on.
                    */
                    <CarouselItem
                      key={slide.key}
                      className="flex h-[60vh] max-h-125 items-center justify-center"
                    >
                      {/*
                        The proof gets its OWN frame on a lighter ground. A
                        receipt photographed on paper is mostly white, and
                        without this it bleeds into the dialog and stops reading
                        as a document. `max-h-full` keeps the frame hugging the
                        image rather than the box.
                      */}
                      <div className="flex max-h-full items-center overflow-hidden rounded-lg border border-border bg-muted shadow-[inset_0_0_20px_rgba(0,0,0,0.5)]">
                        {/*
                          A plain `img`, not `next/image`: the source is a
                          presigned URL on the object store that expires, and
                          the optimiser would fetch and cache it server-side —
                          caching a private object behind a public address is
                          exactly what FR-094 avoids.
                        */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={slide.url}
                          alt={
                            slide.caption ??
                            (several
                              ? `Proof ${index + 1} of ${slides.length}`
                              : description)
                          }
                          className="max-h-[60vh] max-w-full object-contain"
                        />
                      </div>
                    </CarouselItem>
                  ))}
                </CarouselContent>
                {/*
                  INSIDE THE FRAME (`left-3`/`right-3`), not the primitive's own
                  `-left-12`: shadcn hangs its arrows 48px OUTSIDE the carousel,
                  and this one lives in a dialog that is `overflow-hidden` and
                  only as wide as its content — so left alone both controls were
                  clipped away entirely. `inset-y-0 my-auto` from the primitive
                  is what centres them, and it now measures a box whose height
                  is the image's.

                  Only when there is somewhere to go: a pair of dead arrows on a
                  single-proof set invites a reader to look for a second one.
                */}
                {several ? (
                  <>
                    <CarouselPrevious className="left-3" />
                    <CarouselNext className="right-3" />
                  </>
                ) : null}
              </Carousel>

              {/*
                ONE caption, under the carousel, for the slide on screen —
                rather than one inside each slide. In the slide it was part of
                the measured height, so it pushed the image (and the arrows
                centred on it) off the middle by half a line.
              */}
              {slides[current - 1]?.caption !== undefined ? (
                <p className="pt-3 text-center text-xs font-semibold text-muted-foreground">
                  {slides[current - 1]?.caption}
                </p>
              ) : null}
            </>
          ) : null}
        </div>

        {/*
          `mx-0 mb-0` undoes the footer's own negative margins, which exist to
          bleed past `DialogContent`'s default `p-4`. There is no padding to
          escape here, and left alone they would drag the bar outside the
          dialog's rounded corners.
        */}
        <DialogFooter
          showCloseButton
          className="mx-0 mb-0 border-border bg-card p-5"
        />
      </DialogContent>
    </Dialog>
  );
}
