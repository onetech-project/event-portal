"use client";

import { X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { ScanPrompt } from "@/components/operator/scan-prompt";
import { Button } from "@/components/ui/button";
import { type ScannerFault, useQrScanner } from "@/hooks/scan/useQrScanner";
import {
  isRefusalReason,
  type RefusalReason,
  refusalCopy,
} from "@/lib/ticket/scan-refusal";
import { useStaffWorkspacePrefix } from "@/hooks/useStaffWorkspacePrefix";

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
  /*
   * The wording NAMES THE CONTROL, because on Chrome there is no prompt to
   * find (2026-09-11).
   *
   * "Allow camera access for this site, then try again" — what this said
   * before — assumes a dialog is waiting to be answered. On Android Chrome, the
   * handset this is actually used on, a refusal is remembered for good: no
   * prompt appears, `getUserMedia` rejects immediately, and an operator told to
   * "allow access" has nowhere to go. The same build still prompts on iOS,
   * which is what makes the report read as "it works on iPhone and the Android
   * is broken".
   *
   * So the detail gives the route to the setting rather than the outcome.
   */
  permission: {
    title: "Camera access is blocked for this site",
    detail:
      "Your browser is refusing without asking — Chrome remembers a refusal and stops offering the prompt. Tap the icon to the left of the web address, choose Permissions, set Camera to Allow, then try again.",
  },
  insecure: {
    title: "This address cannot open a camera",
    detail:
      "Browsers only allow the camera on a secure (https://) address. Open this workspace on its https address and sign in again — no permission prompt will appear here.",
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

/** How long a code that was just refused is ignored (spec 028 FR-274). */
const IGNORE_REFUSED_MS = 3000;

/**
 * An operator workspace's home AND its viewfinder — one screen, two views
 * (spec 027 FR-146/FR-149, revised 2026-09-11).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SCANNER IS NOT A ROUTE ANY MORE, AND THAT IS THE POINT.
 *
 * `/tenant/scan`, `/game-master/scan` and `/gate-keeper/scan` are gone. The
 * press on "SCAN TICKET NOW" used to be a LINK: it navigated, and the camera
 * was opened by the arriving screen rather than by the press. The operator was
 * therefore asked for the camera on a page they had not yet looked at.
 *
 * Chrome remembers a camera refusal per origin FOREVER — Safari and Firefox
 * forget — so a single reflex dismissal on an Android handset silently disables
 * scanning for that account on that device, with no prompt ever shown again.
 * Measured 2026-09-11 on the same build: iOS prompted, Android Chrome refused
 * without asking.
 *
 * Switching the view instead of the route puts the ask inside the tap, on a
 * screen whose entire content is the button that caused it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## There is still no way to type a code here, and that is still the risk
 *
 * FR-147 removed manual entry to match the design. The consequence is stated
 * rather than discovered: an operator whose camera is blocked, missing or
 * broken cannot record a sale or grant an award at all, and the product has
 * nothing else to offer them. The failure branch below is therefore written to
 * be USEFUL to a person standing at a booth — it names WHICH of the six ways
 * the camera failed and the one thing that fixes that one, and it offers a
 * retry — instead of rendering an empty frame and leaving them to guess.
 *
 * A decoded code goes into the URL and the destination page resolves it. That
 * is Principle X applied rather than worked around: the lookup is a READ, so it
 * renders its page instead of travelling through an action.
 */
export function ScanWorkspace({
  title,
  instruction,
}: Readonly<{
  /** The precondition the idle card states, e.g. "QRIS Manjo Required". */
  title: string;
  /** The sentences under it. A node, because the till bolds a product name. */
  instruction: React.ReactNode;
}>) {
  /*
    Where a decoded code lands: this workspace's own prefix, read from the
    address (spec 030 FR-035). Each of the three operator pages passed its own
    literal until then — `/tenant`, `/game-master`, `/gate-keeper` — which is
    the same string the page is already displayed at.

    A ROUTE, not an API path. The Gate Keeper's screens are `/gate-keeper` and
    its API is `/gate`, so this value is for `router.replace` alone (FR-037).
  */
  const destination = useStaffWorkspacePrefix();
  const router = useRouter();
  const params = useSearchParams();

  /*
   * The bounce-back (FR-078, FR-152; spec 028 research Decision 28).
   *
   * Every ticket screen that refuses a scanned code redirects here with ONE
   * address: `?refused=<reason>&code=<code>&t=<ms>`, plus the instants the
   * notice names. It used to be a parameter per reason — `?invalid=` and
   * `?notAdmitted=` — and eight reasons as eight parameters is eight reads, an
   * eight-term resume condition and an eight-branch effect.
   *
   * Until a notice existed at all NOTHING read the refusal: the operator was
   * returned to a live camera with no explanation, which reads as a scanner
   * that simply did not work.
   */
  const refused = params.get("refused");
  const reason: RefusalReason | null =
    refused === null ? null : isRefusalReason(refused) ? refused : "not_found";
  const refusedCode = params.get("code");
  /*
   * `t` is a CHANGE MARKER, never a clock this component reads.
   *
   * It is the refusal's server-side instant, so two refusals of the same code
   * produce two different addresses. That is load-bearing (FR-274): a second
   * refusal of a code still held up to the lens would otherwise be a
   * byte-identical address, and on a navigation that does not remount this
   * screen nothing it keys on would change. It is never subtracted from the
   * browser's own clock — the API host's clock is not this one.
   */
  const refusalMark = params.get("t");
  const at = params.get("at");
  const from = params.get("from");
  const until = params.get("until");

  /*
   * One notice per refusal, and a repeat REPLACES it (FR-274).
   *
   * The ref stops a re-render re-toasting within one arrival. The `id` is what
   * stops a repeat STACKING across arrivals: the Toaster lives in the
   * persistent staff layout, so a ref that dies with this screen guarded
   * nothing — measured 2026-09-15, a held-up QR stacked 49 toasts in 4.5 s.
   * Sonner updates an existing id in place.
   */
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (!reason || !refusedCode) return;
    const key = `${reason}:${refusedCode}:${refusalMark ?? ""}`;
    if (announced.current === key) return;
    announced.current = key;
    const copy = refusalCopy(reason, { code: refusedCode, at, from, until });
    toast.error(copy.title, {
      id: `refused:${reason}:${refusedCode}`,
      description: copy.description,
    });
  }, [reason, refusedCode, refusalMark, at, from, until]);

  // A REF, not state. Two decodes in the same tick both read a state value of
  // `false` — the re-render has not happened yet — and both navigate. A ref is
  // written synchronously, so the second call sees the first. The hook already
  // stops the camera on the first decode, which makes this belt as well as
  // braces; it is kept because "the camera stops" and "we navigate once" are
  // different guarantees and only one of them is this component's.
  const leaving = useRef(false);

  /*
   * The refused code's ignore interval (FR-274), re-armed by EVERY refusal.
   *
   * Keyed on `t`, never on the code: a second refusal of the same code differs
   * from the first only by `t`. On a navigation that remounts this screen the
   * effect runs because the component is new; on one that does not, it runs
   * because `t` changed — and it must also release `leaving`, which would
   * otherwise stay true and block every later decode. Either way each refusal
   * re-arms exactly once.
   */
  const refusedAt = useRef(0);
  useEffect(() => {
    if (refusalMark === null) return;
    leaving.current = false;
    refusedAt.current = Date.now();
  }, [refusalMark]);

  const { videoRef, state, fault, start, stop } = useQrScanner(
    (code) => {
      if (leaving.current) return;
      leaving.current = true;
      // Escaped: a ticket code carrying `/`, `?` or `#` must not become URL
      // syntax and address a different route.
      router.replace(`${destination}/${encodeURIComponent(code.trim())}`);
    },
    {
      /*
       * NO WORKSPACE REOPENS THE CAMERA ON ARRIVAL (FR-146, revised 2026-09-14).
       *
       * The till and the booth decided it on 2026-09-03: their confirmation
       * closes by itself, and landing that on a live camera drops the operator
       * somewhere they did not ask to be. The gate kept an arrival resume — its
       * way home was a press on "SCAN THE NEXT TICKET" — until it gained the
       * same self-closing confirmation. The `resumeOnArrival` prop went with it.
       *
       * A BOUNCE-BACK still reopens, on every workspace: `?refused=` means the
       * operator was mid-scan a moment ago, so the intent is not stale.
       */
      resumeWhenGranted: reason !== null,
      /*
       * The QR that was just refused is usually still in front of the lens —
       * the visitor is still holding it up. Ignored for three seconds from the
       * refusal's arrival, which is at least three from the refusal itself; any
       * OTHER code reads at once. The hook drops it without stopping the camera.
       */
      accept: (text) =>
        !(
          refusedCode !== null &&
          text.trim() === refusedCode &&
          Date.now() < refusedAt.current + IGNORE_REFUSED_MS
        ),
    },
  );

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

  /*
   * The idle view IS the workspace home, not a placeholder behind the camera.
   *
   * Returned early rather than rendered alongside, because the `<video>` must
   * not exist here. zxing is handed the element by a callback ref, and the
   * effect that opens the camera waits for that ref to report one — so an
   * element kept mounted and merely hidden would be a live camera behind a card
   * that says the camera is closed.
   */
  if (state === "idle") {
    return (
      <ScanPrompt title={title} instruction={instruction} onScan={start} />
    );
  }

  // A `<main>`, matching the idle view's. Both are the same route now, and a
  // page whose landmark disappears when the camera opens is one a screen reader
  // loses its place in.
  return (
    <main className="flex flex-1 flex-col bg-background">
      <div className="flex items-center justify-between px-4 py-3">
        <h1 className="text-sm font-semibold text-foreground">
          Scan Visitor QR
        </h1>
        {/*
          Closes the CAMERA, and no longer the page. It was a link to the
          workspace home, which unmounted the screen and released the device as
          a side effect; inline there is nothing to unmount, so `stop()` is what
          releases it — see the note on that function.
        */}
        <button
          type="button"
          onClick={stop}
          className="text-muted-foreground transition-colors hover:text-foreground"
        >
          <X aria-hidden className="size-5" />
          <span className="sr-only">Close the scanner</span>
        </button>
      </div>

      <div className="relative flex flex-1 flex-col items-center justify-center gap-8 px-6">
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

              This press is also a user gesture, which is the other half of what
              it is for: on a browser that gates the camera on one, the retry
              carries the same standing as the first press did.
            */}
            <Button type="button" onClick={start} className="mt-4 w-full">
              Try again
            </Button>
          </div>
        ) : (
          /*
            The glow is the BRAND colour, not a fixed one. It was written as
            `rgba(203,28,79,.45)` — the crimson fallback frozen into the
            markup — so an event with any other primary colour got a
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
        {state === "failed" ? "" : "Scan the visitor's ticket QR code."}
      </p>
    </main>
  );
}
