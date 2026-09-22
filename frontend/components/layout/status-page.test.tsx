import fs from "node:fs";
import path from "node:path";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StatusPage } from "./status-page";
import Link from "next/link";

/**
 * A dead end has to end somewhere the guest can leave from.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The failure this guards is not a rendering bug, it is a trap: a 404 or an
 * error screen with nothing to click strands whoever reached it, and the ones
 * that reach it are already lost. The sweep at the bottom is the part that
 * matters over time — a screen added later inherits nothing from this file
 * unless something checks.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe("the status page", () => {
  it("names the problem and stays quiet about the rest", () => {
    render(
      <StatusPage
        icon={<svg />}
        eyebrow="404"
        title="This page doesn't exist"
        description="The link may be out of date."
      >
        <Link href="/">Browse events</Link>
      </StatusPage>,
    );

    expect(
      screen.getByRole("heading", { name: "This page doesn't exist" }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Browse events" })).toBeTruthy();
    // No digest passed, so no reference line invented for one.
    expect(screen.queryByText(/Reference/)).toBeNull();
  });

  it("shows the digest when the server produced one", () => {
    render(
      <StatusPage
        icon={<svg />}
        title="Something went wrong"
        description="Try again in a moment."
        reference="a1b2c3d4"
      />,
    );

    expect(screen.getByText("a1b2c3d4")).toBeTruthy();
  });

  it("marks the icon decorative so it is not read out", () => {
    const { container } = render(
      <StatusPage
        icon={<svg data-testid="icon" />}
        title="Not found"
        description="Nothing here."
      />,
    );

    expect(container.querySelector("[aria-hidden]")).not.toBeNull();
  });
});

/**
 * The sweep.
 *
 * Reads every `error.tsx` and `not-found.tsx` under `app/` and fails on one
 * that offers the reader no way onward. Written as a file scan rather than a
 * render because the point is coverage of screens that do not exist yet: a new
 * route group gets its own pair, and this notices.
 */
describe("every dead-end screen offers a way out", () => {
  it.each(deadEnds())("%s", (_name, source) => {
    const reachable = withDelegates(source);

    expect(reachable).toContain("StatusPage");
    // Either a link somewhere else or a retry. A screen with neither is a trap.
    expect(/href=|unstable_retry/.test(reachable)).toBe(true);
  });
});

/**
 * A screen's own source plus that of the local components it delegates to, one
 * hop deep.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The five workspace boundaries share `WorkspaceError` rather than each
 * restating the markup, so the file a route group owns no longer spells
 * `StatusPage` itself. The guarantee worth keeping is that the RENDERED TREE
 * reaches it — not that one particular file mentions it.
 *
 * So the hop is RESOLVED, not waived. A wrapper whose shared component stopped
 * rendering a StatusPage, or stopped offering a way out, still fails here — the
 * delegate's source is read and searched too. Waiving it with a name check
 * (`|| source.includes("WorkspaceError")`) would have turned this sweep into a
 * spelling test and let the real regression through.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function withDelegates(source: string): string {
  const root = path.join(__dirname, "..", "..");
  const parts = [source];

  for (const [, spec] of source.matchAll(/from\s+"(@\/[^"]+)"/g)) {
    const base = path.join(root, spec.slice("@/".length));
    for (const ext of [".tsx", ".ts"]) {
      if (fs.existsSync(base + ext)) {
        parts.push(fs.readFileSync(base + ext, "utf8"));
        break;
      }
    }
  }

  return parts.join("\n");
}

/** Every `error.tsx` and `not-found.tsx` under `app/`, as [name, source]. */
function deadEnds(): [string, string][] {
  const root = path.join(__dirname, "..", "..", "app");
  const found: [string, string][] = [];

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name === "error.tsx" || entry.name === "not-found.tsx") {
        found.push([path.relative(root, full), fs.readFileSync(full, "utf8")]);
      }
    }
  };

  walk(root);
  return found;
}
