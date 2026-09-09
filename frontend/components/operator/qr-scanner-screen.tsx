"use client";

import { X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { type ScannerFault, useQrScanner } from "@/hooks/scan/useQrScanner";

/**
 * What each way of failing actually means, and the one thing that fixes it.
 *
 * There used to be a single card here telling every operator to allow camera
 * access. That is right for exactly ONE of these six. On an insecure origin it
 * is worse than useless — no browser will ever offer that permission on
 * `http://`, so the operator follows instructions that cannot succeed and
 * concludes the product is broken.
 */
const FAULT_COPY: Record<ScannerFault, { title: string; detail: string }> = {
  permission: {
    title: "Camera access was blocked",
    detail:
      "Allow camera access for this site in your browser, then try again.",
  },
  insecure: {
    title: "This address cannot open a camera",
    detail:
      "Browsers only allow the camera on a secure (https://) address. Open this workspace on its https address and sign in again \u2014 no permission prompt will appear here.",
  },
  missing: {
    title: "No camera found",
    detail:
      "This device has no camera the scanner can use. Sign in on a phone or tablet with a rear camera.",
  },
  busy: {
    title: "The camera is being used by something else",
    detail: "Another app is holding the camera. Close it, then try again.",
  },
  interrupted: {
    title: "The camera stopped",
    detail: "The connection to the camera was lost. Try again.",
  },
  unknown: {
    title: "The camera could not be opened",
    detail:
      "Something stopped the camera starting. Try again, or ask an administrator to sign you in on another device.",
  },
};

/**
 * The full-screen viewfinder both operator workspaces scan through (FR-146).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THERE IS NO WAY TO TYPE A CODE HERE, AND THAT IS THE POINT — AND THE RISK.
 *
 * FR-147 removed manual entry to match the design. The consequence is stated
 * rather than discovered: an operator whose camera is blocked, missing or
 * broken cannot record a sale or grant an award at all, and the product has
 * nothing else to offer them. The failure branch below is therefore written to
 * be USEFUL to a person standing at a booth — it names WHICH of the six ways
 * the camera failed and the one thing that fixes that one, and it offers a
 * retry — instead of rendering an empty frame and leaving them to guess.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A decoded code goes into the URL and the destination page resolves it. That
 * is Principle X applied rather than worked around: the lookup is a READ, so it
 * renders its page instead of travelling through an action.
 */
export function QrScannerScreen({
  title,
  hint,
  closeHref,
  destination,
}: Readonly<{
  title: string;
  hint: string;
  /** Where the close control returns to — the workspace home. */
  closeHref: string;
  /** Path prefix a decoded code is appended to, e.g. `/tenant`. */
  destination: string;
}>) {
  const router = useRouter();
  const params = useSearchParams();

  /*
   * The bounce-back notice (FR-078).
   *
   * All three ticket screens redirect here with `?invalid=<code>` when a scanned
   * code does not resolve — another event's ticket, a revoked one, a QR from
   * something else entirely. Until this existed NOTHING read that parameter:
   * the operator was returned to a live camera with no explanation, which reads
   * as a scanner that simply did not work.
   *
   * A ref, not state: this must fire once per arrival, and an effect that
   * re-toasted on every render would stack duplicates while the camera warms up.
   */
  const invalid = params.get("invalid");
  /*
   * The SECOND bounce-back reason (spec 027, FR-170).
   *
   * A ticket that has not been through the gate is real, is for this event, and
   * still cannot earn anything. Told "not recognised" an operator would send a
   * paying visitor away; the one useful instruction is to point them at the
   * entrance, so the two arrive as different parameters and read as different
   * refusals.
   */
  const notAdmitted = params.get("notAdmitted");
  const announced = useRef<string | null>(null);
  useEffect(() => {
    const bounced = invalid ?? notAdmitted;
    if (!bounced || announced.current === bounced) return;
    announced.current = bounced;
    if (notAdmitted) {
      toast.error("Not checked in yet", {
        description: `${notAdmitted} has not been scanned at the entrance. Send the visitor to the gate first.`,
      });
      return;
    }
    toast.error("Ticket not recognised", {
      // The CODE is named. "Not recognised" alone leaves an operator unsure
      // whether they scanned the wrong thing or the scanner misread it.
      description: `${invalid} is not a ticket for this event. Try scanning again.`,
    });
  }, [invalid, notAdmitted]);

  // A REF, not state. Two decodes in the same tick both read a state value of
  // `false` — the re-render has not happened yet — and both navigate. A ref is
  // written synchronously, so the second call sees the first. The hook already
  // stops the camera on the first decode, which makes this belt as well as
  // braces; it is kept because "the camera stops" and "we navigate once" are
  // different guarantees and only one of them is this component's.
  const leaving = useRef(false);

  const { videoRef, state, fault, retry } = useQrScanner((code) => {
    if (leaving.current) return;
    leaving.current = true;
    // Escaped: a ticket code carrying `/`, `?` or `#` must not become URL
    // syntax and address a different route.
    router.replace(`${destination}/${encodeURIComponent(code.trim())}`);
  });

  /*
   * The camera's own failures, raised to the top of the page as well as shown
   * in the card (FR-152).
   *
   * The card alone is not enough for the two faults that arrive AFTER a working
   * viewfinder — an interrupted stream and a retry that failed again. The
   * operator is looking at the phone, not reading it; a card that quietly swaps
   * in where the picture was is easy to miss, and the failure that matters most
   * here is exactly the one that used to show nothing at all.
   *
   * Keyed on the fault so a retry that fails the same way does not re-toast,
   * but a DIFFERENT cause does.
   */
  const toasted = useRef<ScannerFault | null>(null);
  useEffect(() => {
    if (!fault) {
      toasted.current = null;
      return;
    }
    if (toasted.current === fault) return;
    toasted.current = fault;
    toast.error(FAULT_COPY[fault].title, {
      description: FAULT_COPY[fault].detail,
    });
  }, [fault]);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <div className="flex items-center justify-between px-4 py-3">
        <h1 className="text-sm font-semibold text-foreground">{title}</h1>
        <button
          type="button"
          onClick={() => router.push(closeHref)}
          className="text-muted-foreground transition-colors hover:text-foreground"
        >
          <X aria-hidden className="size-5" />
          <span className="sr-only">Close the scanner</span>
        </button>
      </div>

      <div className="relative flex flex-1 flex-col items-center justify-center gap-8 px-6">
        {/*
          `playsInline` is required, not cosmetic: without it iOS Safari takes
          the stream full-screen in its own player and the viewfinder below is
          never seen. `muted` is what allows autoplay at all.
        */}
        {/*
          `autoPlay`, `muted` and `playsInline` are all declared HERE as well as
          being set by zxing, and the duplication is deliberate: the element is
          play-ready before the library touches it, which is what stops
          `play()` racing a React remount and rejecting with AbortError.

          `playsInline` in particular is required rather than cosmetic — without
          it iOS Safari takes the stream full-screen in its own player and the
          viewfinder below is never seen. `muted` is what permits autoplay at
          all.
        */}
        <video
          ref={videoRef}
          className="absolute inset-0 size-full object-cover"
          autoPlay
          playsInline
          muted
          aria-label="Camera viewfinder"
        />

        {state === "failed" ? (
          <div
            role="alert"
            className="relative max-w-sm rounded-[12px] border border-border bg-card px-5 py-4 text-center"
          >
            <p className="text-sm font-semibold text-foreground">
              {FAULT_COPY[fault ?? "unknown"].title}
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
              Scanning is the only way to find a ticket here, so this has to be
              working. {FAULT_COPY[fault ?? "unknown"].detail}
            </p>
            {/*
              Failure used to be a dead end: no button, and an effect that could
              never re-run. A reflex "Block" on the permission prompt, or an app
              that held the camera for a second, stranded the operator on this
              card with no signposted way out.
            */}
            <Button type="button" onClick={retry} className="mt-4 w-full">
              Try again
            </Button>
          </div>
        ) : (
          /*
            The glow is the BRAND colour, not a fixed one. It was written as
            `rgba(203,28,79,.45)` \u2014 the crimson fallback frozen into the
            markup \u2014 so an event with any other primary colour got a
            correctly-coloured border inside a crimson halo.
          */
          <div
            aria-hidden
            className="relative size-56 rounded-[20px] border-2 border-primary shadow-[0_0_24px_color-mix(in_srgb,var(--primary)_45%,transparent)]"
          >
            <span className="absolute inset-x-0 top-2 h-0.5 bg-primary/80" />
          </div>
        )}
      </div>

      <p className="px-6 pb-10 text-center text-[13px] text-muted-foreground">
        {state === "failed" ? "" : hint}
      </p>
    </div>
  );
}
