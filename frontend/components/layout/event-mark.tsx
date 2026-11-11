"use client";

import { useCallback, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * An event's brand mark: its uploaded logo, or the platform's Manjo mark
 * (spec 031 FR-007, FR-008; spec 033 FR-006, FR-008 to FR-011).
 *
 * ## One rule, one file
 *
 * FR-008 requires the resolve rule to exist ONCE, and spec 033 FR-010 extends
 * that to every web surface that wears a logo: the guest header, the visitor
 * leaderboard's board, the board's mission page and the staff sidebar. Before
 * this component they disagreed — a JIVE mark, a ticket glyph with the event's
 * name, and a store glyph — and that disagreement is what spec 033 removed.
 *
 * ## The fallback is the Manjo mark, alone
 *
 * An event that has not uploaded a logo is ORDINARY, not an error, so it gets
 * the platform's own mark: the green Manjo wordmark, the same artwork on every
 * ground (it reads at 4.6:1 or better on every dark ground in scope, and 3.6:1
 * on the light sidebar). Nothing sits beside it — the 2026-11-11 clarification
 * withdrew spec 031's "icon plus the event's name" — so it is announced as
 * "Manjo" rather than hidden as decoration (FR-011).
 *
 * The asset is a static file of this application's own, never a store address.
 * Its bytes are pinned by SHA-256 in this component's test and, separately, in
 * the API's — the documents embed the same artwork (spec 033 research R3).
 *
 * ## The ladder, and why this is a CLIENT component
 *
 * ```
 *  event's logo ──fails──▶ Manjo mark ──fails──▶ the word "Manjo" (end)
 * ```
 *
 * A logo address can be present and still not load: a signed link expires on a
 * page left open, the store is unreachable from this browser, the object is
 * gone. Without the ladder that is a broken-image icon over the event a guest is
 * buying into (FR-008). Observing a load failure is a browser capability, which
 * is what earns the directive — the boundary is as low as it can go, since this
 * IS the leaf.
 *
 * TWO signals, because one misses a case that matters (research R4):
 *
 *   1. the image's `error` event — any failure after hydration;
 *   2. on attach, `complete && naturalWidth === 0` — a failure BEFORE hydration.
 *      A server-rendered page puts the link in its HTML, so the browser can
 *      fail the image while still parsing; React attaches the `error` listener
 *      at hydration and does not replay what already happened. The leaderboard
 *      board hits exactly this when its signed link has expired overnight.
 *
 * Both report the RUNG they failed on, and a report about a rung the mark has
 * already left is ignored — so one failure seen by both signals steps down
 * once, not twice past the Manjo mark. The ladder only steps down, so it cannot
 * loop (FR-009). A new `logoUrl` is a new upload and starts it again.
 *
 * ## Why a plain <img>
 *
 * `next/image` was specified for this and withdrawn (spec 031, research R8).
 * Four reasons, all verified: Next 16's optimizer refuses to fetch from a
 * loopback address without `dangerouslyAllowLocalIP`, so every logo would 400
 * across local development and the whole acceptance run; `images.remotePatterns`
 * is build-time only, which `frontend/Dockerfile` explicitly refuses ("no
 * NEXT_PUBLIC_* build args… promote the UAT image to prod"); a production build
 * renders a broken image rather than throwing when a host is unconfigured; and
 * the optimizer fetches server-side, where the browser-facing store address is
 * not necessarily reachable. The object store serves these directly instead.
 */
export function EventMark({
  name,
  logoUrl,
  className,
}: Readonly<{
  /** The accessible name of the event's OWN logo — the event's name, or the
   *  workspace's in the staff sidebar. The Manjo mark is always "Manjo". */
  name: string;
  /** The event's signed logo link. Null or "" takes the fallback — the API
   *  answers both, so neither may be treated as a bug. */
  logoUrl: string | null;
  /** Sizes the mark, the event's logo and the fallback alike. Each surface caps
   *  HEIGHT and leaves width free: spec 016 FR-023b, after a 200px mark in a
   *  130px bar was tried on 2026-08-19 and reversed for taking too much of the
   *  viewport before any content showed. */
  className?: string;
}>) {
  const [rung, setRung] = useState<Rung>(() => firstRung(logoUrl));

  // A new address restarts the ladder. Adjusted DURING RENDER, React's
  // documented pattern for state derived from a changed prop — an effect would
  // paint the old rung for a frame first, and this project refuses a
  // synchronous setState inside an effect.
  const [seenUrl, setSeenUrl] = useState(logoUrl);
  if (seenUrl !== logoUrl) {
    setSeenUrl(logoUrl);
    setRung(firstRung(logoUrl));
  }

  // Steps down from `from` only if the mark is still ON `from`, so a failure
  // reported twice — by the attach check and by a late `error` — moves it once.
  const stepDownFrom = useCallback((from: Rung) => {
    setRung((current) => (current === from ? BELOW[from] : current));
  }, []);

  // Signal 2: the image failed before anything was listening. A ref callback
  // rather than an effect: it runs as the element is attached — at hydration for
  // a server-rendered image — and needs no state of its own.
  const failedBeforeHydration = useCallback(
    (from: Rung) => (img: HTMLImageElement | null) => {
      if (img?.complete && img.naturalWidth === 0) stepDownFrom(from);
    },
    [stepDownFrom],
  );

  if (rung === "event" && logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        key="event"
        ref={failedBeforeHydration("event")}
        src={logoUrl}
        alt={name}
        onError={() => stepDownFrom("event")}
        className={cn("w-auto object-contain", className)}
      />
    );
  }

  if (rung === "text") {
    // The end of the ladder. It inherits its colour, because the surfaces this
    // renders on range from the guest header's dark band to the light sidebar.
    return <span className="text-lg font-extrabold">Manjo</span>;
  }

  return (
    /*
      The width/height attributes carry the asset's intrinsic 408×132, so the
      right box is reserved at the mark's own ratio before the image loads —
      FR-012: no bar moves when the mark resolves. The caller's className caps
      the height; `w-auto` lets the width follow.
    */
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key="platform"
      ref={failedBeforeHydration("platform")}
      src="/brand/manjo.png"
      alt="Manjo"
      width={408}
      height={132}
      onError={() => stepDownFrom("platform")}
      className={cn("w-auto object-contain", className)}
    />
  );
}

type Rung = "event" | "platform" | "text";

/** Where a logo address starts the ladder: on the event's logo, if it has one. */
function firstRung(logoUrl: string | null): Rung {
  return logoUrl ? "event" : "platform";
}

/** One rung down. The bottom rung has nowhere further to go. */
const BELOW: Record<Rung, Rung> = {
  event: "platform",
  platform: "text",
  text: "text",
};
