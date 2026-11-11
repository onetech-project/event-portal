import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { EventMark } from "./event-mark";

afterEach(cleanup);

/**
 * Makes every <img> whose src is not `spared` report what a browser reports for
 * an image that FAILED: finished loading, zero natural width. Returns the undo.
 *
 * The descriptors are put back exactly as found — a stubbed prototype that
 * leaked would make every later image test in the run see broken images.
 */
function brokenImagesExcept(spared: string): () => void {
  const proto = HTMLImageElement.prototype;
  const saved = {
    complete: Object.getOwnPropertyDescriptor(proto, "complete"),
    naturalWidth: Object.getOwnPropertyDescriptor(proto, "naturalWidth"),
  };
  Object.defineProperty(proto, "complete", {
    configurable: true,
    get(this: HTMLImageElement) {
      return this.getAttribute("src") !== spared;
    },
  });
  Object.defineProperty(proto, "naturalWidth", {
    configurable: true,
    get() {
      return 0;
    },
  });
  return () => {
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(proto, key, descriptor);
      else delete (proto as unknown as Record<string, unknown>)[key];
    }
  };
}

/*
  THE PLATFORM MARK'S FINGERPRINT (spec 033 FR-004, research R3).

  The same literal is pinned in the backend, in
  backend/internal/notification/assets_internal_test.go, against the copy the API
  embeds for the ticket email and the e-ticket. The pair is the only thing holding
  the two copies of the artwork together: the frontend and the API are built from
  separate Docker contexts, so neither can read the other's file, and a test that
  compared them directly would fail inside either build.

  Replacing the artwork therefore means changing BOTH literals. The master is
  assets/brand-source/manjo.png.
*/
const MANJO_MARK_SHA256 =
  "b324df49b15769869b47ada1fb9946590afdda0e91415826e12f86f6e164b4a6";

describe("the platform mark asset", () => {
  it("is the Manjo master the documents also embed", () => {
    const bytes = fs.readFileSync(
      path.join(process.cwd(), "public", "brand", "manjo.png"),
    );

    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      MANJO_MARK_SHA256,
    );
  });
});

describe("EventMark", () => {
  it("shows the event's logo, named for the event", () => {
    render(<EventMark name="MANJO 2026" logoUrl="https://cdn.example/l.png" />);

    expect(screen.getByRole("img", { name: "MANJO 2026" })).toHaveAttribute(
      "src",
      "https://cdn.example/l.png",
    );
  });

  /*
    THE FALLBACK IS THE MANJO MARK, ALONE (spec 033 FR-006, FR-011).

    It was a ticket glyph beside the event's name (spec 031 FR-007) until the
    2026-11-11 clarification withdrew the name: every surface without a logo now
    wears the platform's own mark, the same one the event listing wears. The
    event's name must NOT appear — that is the half of 031's rule that was taken
    back, so its absence is asserted rather than merely not checked.
  */
  it("falls back to the Manjo mark alone", () => {
    render(<EventMark name="MANJO 2026" logoUrl={null} />);

    expect(screen.getByRole("img", { name: "Manjo" })).toHaveAttribute(
      "src",
      "/brand/manjo.png",
    );
    expect(screen.queryByText("MANJO 2026")).toBeNull();
  });

  /*
    An empty string, not just null. `EventRef.LogoURL` is a Go string that
    serialises as "" when the event has none, so the leaderboard's payload
    already delivers this shape — treating only null as absent would render an
    <img src=""> that resolves to the current page.
  */
  it("treats an empty logo address as no logo", () => {
    render(<EventMark name="MANJO 2026" logoUrl="" />);

    expect(screen.getByRole("img", { name: "Manjo" })).toHaveAttribute(
      "src",
      "/brand/manjo.png",
    );
    expect(screen.queryByText("MANJO 2026")).toBeNull();
  });

  // FR-012: the surface's height cap governs the fallback exactly as it governs
  // an event's logo, so neither can grow a bar.
  it("applies the caller's sizing to the Manjo mark too", () => {
    render(<EventMark name="MANJO 2026" logoUrl={null} className="h-12" />);

    expect(screen.getByRole("img", { name: "Manjo" })).toHaveClass("h-12");
  });

  /*
    ═══════════════════════════════════════════════════════════════════════════
    THE LADDER (spec 033 FR-008, FR-009; contracts/brand-mark-ui.md).

    An event's logo that will not load falls back to the Manjo mark; a Manjo
    mark that will not load falls back to the word "Manjo"; and that is the
    end. It only ever steps DOWN, which is what makes "no retry loop" a property
    of the structure rather than of anyone's care.
    ═══════════════════════════════════════════════════════════════════════════
  */
  it("falls back to Manjo when the event's logo errors", () => {
    render(<EventMark name="MANJO 2026" logoUrl="https://cdn.example/l.png" />);

    fireEvent.error(screen.getByRole("img", { name: "MANJO 2026" }));

    expect(screen.getByRole("img", { name: "Manjo" })).toHaveAttribute(
      "src",
      "/brand/manjo.png",
    );
    expect(screen.queryByRole("img", { name: "MANJO 2026" })).toBeNull();
  });

  /*
    THE CASE AN `onError` ALONE MISSES (research R4).

    A server-rendered page puts the logo's link in its HTML, so the browser can
    request — and fail — the image before React hydrates. React attaches the
    image's `error` listener at hydration and does not replay an error that
    already happened, so the handler never runs and a broken image stays on
    screen. The leaderboard board hits exactly this when its signed link has
    expired. What remains observable is the element's own state: a finished
    image with no pixels.

    Simulated by making every image but the Manjo mark report itself complete
    and empty — which is what a browser reports for one that failed.
  */
  it("falls back to Manjo when the logo had already failed before hydration", () => {
    const restore = brokenImagesExcept("/brand/manjo.png");
    try {
      render(
        <EventMark name="MANJO 2026" logoUrl="https://cdn.example/l.png" />,
      );

      expect(screen.getByRole("img", { name: "Manjo" })).toBeInTheDocument();
      expect(screen.queryByRole("img", { name: "MANJO 2026" })).toBeNull();
    } finally {
      restore();
    }
  });

  it("ends at the word Manjo when the Manjo mark also fails, and stays there", () => {
    render(<EventMark name="MANJO 2026" logoUrl="https://cdn.example/l.png" />);

    fireEvent.error(screen.getByRole("img", { name: "MANJO 2026" }));
    fireEvent.error(screen.getByRole("img", { name: "Manjo" }));

    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("Manjo")).toBeInTheDocument();
  });

  // The same failure reported twice — once by the mount-time check, once by the
  // late error event — must step down ONCE. Otherwise a single broken logo would
  // skip the Manjo mark and land on text.
  it("steps down once for one failure, however many times it is reported", () => {
    render(<EventMark name="MANJO 2026" logoUrl="https://cdn.example/l.png" />);

    const logo = screen.getByRole("img", { name: "MANJO 2026" });
    fireEvent.error(logo);
    fireEvent.error(logo);

    expect(screen.getByRole("img", { name: "Manjo" })).toBeInTheDocument();
  });

  // A new upload is a new address, and deserves a fresh attempt.
  it("starts again from the event's logo when the address changes", () => {
    const { rerender } = render(
      <EventMark name="MANJO 2026" logoUrl="https://cdn.example/old.png" />,
    );
    fireEvent.error(screen.getByRole("img", { name: "MANJO 2026" }));
    expect(screen.getByRole("img", { name: "Manjo" })).toBeInTheDocument();

    rerender(
      <EventMark name="MANJO 2026" logoUrl="https://cdn.example/new.png" />,
    );

    expect(screen.getByRole("img", { name: "MANJO 2026" })).toHaveAttribute(
      "src",
      "https://cdn.example/new.png",
    );
  });

  it("applies the caller's sizing to the logo", () => {
    render(
      <EventMark
        name="MANJO 2026"
        logoUrl="https://cdn.example/l.png"
        className="h-12"
      />,
    );

    expect(screen.getByRole("img", { name: "MANJO 2026" })).toHaveClass("h-12");
  });
});
