import fs from "node:fs";
import path from "node:path";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import { SkeletonPage } from "./skeleton-page";

describe("SkeletonPage", () => {
  it("says only that it is loading, and says it once", () => {
    render(
      <SkeletonPage>
        <div />
      </SkeletonPage>,
    );

    // One polite announcement, not a wall of empty boxes read aloud.
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Loading…");
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("marks the frame busy for assistive technology", () => {
    const { container } = render(
      <SkeletonPage label="Loading orders…">
        <div />
      </SkeletonPage>,
    );

    const main = container.querySelector("main");
    expect(main).toHaveAttribute("aria-busy", "true");
    expect(main).toHaveAttribute("aria-label", "Loading orders…");
  });
});

/**
 * The audit that construction cannot do.
 *
 * The primitives in this directory take no data, so none of them *can* state a
 * figure. That constrains the primitives — not what a shell writes beside them.
 * This reads every `loading.tsx` in the app and fails on anything that looks
 * like a figure or a state, catching the case the type system cannot: a shell
 * that writes "Rp 0" or "0 tickets left" straight into its own markup
 * (frontend-architecture-refactor FR-025).
 *
 * It lives beside `SkeletonPage` because that is the frame every one of those
 * shells is built from — the nearest thing this audit has to a subject.
 */
describe("no loading shell states a figure", () => {
  const shells = collectShells(path.join(process.cwd(), "app"));

  it("finds the shells to audit", () => {
    // A sweep that silently matched nothing would pass forever.
    expect(shells.length).toBeGreaterThanOrEqual(8);
  });

  it.each(shells)("%s carries no figure or status", (_name, source) => {
    // Comments explain WHY a figure is forbidden and necessarily name some, so
    // they are stripped before the text is judged.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");

    // Currency, bare digits in prose, and the states this app renders.
    expect(code).not.toMatch(/\bRp\b/);
    expect(code).not.toMatch(
      /\b(PAID|PENDING|EXPIRED|CANCELLED|USED|ACTIVE|REVOKED)\b/,
    );
    expect(code).not.toMatch(/\b(left|remaining|sold|quota|available)\b/i);
    expect(code).not.toMatch(/\b(Valid|Invalid|Awaiting payment)\b/);
  });
});

/** Every `loading.tsx` under `app/`, as [displayName, source] pairs. */
function collectShells(root: string): Array<[string, string]> {
  const found: Array<[string, string]> = [];

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name === "loading.tsx") {
        found.push([path.relative(root, full), fs.readFileSync(full, "utf8")]);
      }
    }
  };

  walk(root);
  return found;
}
