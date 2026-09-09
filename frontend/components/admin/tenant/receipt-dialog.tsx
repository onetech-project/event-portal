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
import type { ProofLink } from "@/types/points/admin";

/**
 * A sale's receipt, on the screen it was opened from (spec 027 FR-180).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A DIALOG RATHER THAN A NEW TAB, AND EVERY PROOF RATHER THAN THE FIRST.
 *
 * A receipt is checked AGAINST the row beside it — this amount, this visitor,
 * this sale. A new tab takes the reader away from the thing they are comparing
 * it to and then leaves them to find their way back to the right page of a
 * paged list.
 *
 * And a sale may own SEVERAL proofs: a till attaches a set, and the API returns
 * all of them. An earlier version opened `proofs[0]` and discarded the rest, so
 * a sale with two photos looked identical to one with a single photo — an admin
 * settling a dispute could be reading partial evidence with nothing on screen
 * to say more existed. The carousel exists for that, not for decoration, which
 * is why the counter below is not optional: with one proof there is nothing to
 * page and the controls stay out of the way, and with several the reader is
 * told how many there are before they decide they have seen enough.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Uploads are `image/jpeg` or `image/png` only (`objectstore.go`), so every
 * proof renders as an image and no document viewer is needed. The URLs are
 * short-lived presigned reads (FR-094) held only while this is open — closing
 * it drops them rather than caching an address for a private object.
 */
export function ReceiptDialog({
  proofs,
  onClose,
}: Readonly<{
  /** `null` while closed. Non-empty when an admin has asked for a receipt. */
  proofs: ProofLink[] | null;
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

  const open = proofs !== null && proofs.length > 0;
  const several = (proofs?.length ?? 0) > 1;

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
            <DialogTitle>Receipt</DialogTitle>
            {/*
              The counter sits where a description would, which is what the
              design leaves room for. Rendered as the DESCRIPTION so assistive
              technology is told how many proofs there are rather than having to
              infer it from the images.
            */}
            <DialogDescription className={several ? undefined : "sr-only"}>
              {several
                ? `Proof ${current} of ${proofs?.length}`
                : "The proof attached to this sale."}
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
          <Carousel setApi={setApi} className="w-full">
            <CarouselContent>
              {(proofs ?? []).map((proof, index) => (
                <CarouselItem key={proof.id}>
                  {/*
                    The proof gets its OWN frame on a lighter ground. A receipt
                    photographed on paper is mostly white, and without this it
                    bleeds into the dialog and stops reading as a document.
                  */}
                  <div className="overflow-hidden rounded-lg border border-border bg-muted shadow-[inset_0_0_20px_rgba(0,0,0,0.5)]">
                    {/*
                      A plain `img`, not `next/image`: the source is a presigned
                      URL on the object store that expires, and the optimiser
                      would fetch and cache it server-side — caching a private
                      object behind a public address is exactly what FR-094
                      avoids.
                    */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={proof.url}
                      alt={
                        several
                          ? `Receipt ${index + 1} of ${proofs?.length}`
                          : "Receipt for this sale"
                      }
                      className="max-h-[60vh] w-full object-contain"
                    />
                  </div>
                </CarouselItem>
              ))}
            </CarouselContent>
            {/*
              Only when there is somewhere to go. A pair of dead arrows on a
              single-proof receipt invites a reader to look for a second one —
              and the design draws none, because it draws the single-proof case.
            */}
            {several ? (
              <>
                <CarouselPrevious />
                <CarouselNext />
              </>
            ) : null}
          </Carousel>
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
