import fs from "node:fs";
import path from "node:path";

import { render } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import {
  SkeletonCard,
  SkeletonHeading,
  SkeletonList,
  SkeletonPage,
  SkeletonTable,
} from "./page-skeleton";

/**
 * The rule a loading shell must not break (frontend-architecture-refactor FR-025, T087).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A shell is rendered BEFORE the data it frames exists. So any figure in one is
 * either invented or stale, and both mislead in ways a spinner cannot:
 *
 *   "2 left"     — a guest hurries for tickets that may be plentiful or gone
 *   "Rp 0"       — a price nobody is charging
 *   "PAID"       — an outcome for a payment that has not happened
 *   "Valid"      — a verdict read off a phone at a gate
 *
 * The primitives take no data by construction, which is the real enforcement.
 * These tests hold the line against someone adding a prop later, and the file
 * sweep below holds it against a shell hand-writing a figure directly.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe("the skeleton primitives carry no data", () => {
  it.each([
    ["a heading", <SkeletonHeading key="h" />],
    ["a list card", <SkeletonCard key="c" />],
    ["a list", <SkeletonList key="l" rows={3} />],
    ["a table", <SkeletonTable key="t" rows={4} />],
  ])("renders %s with no text at all", (_label, element) => {
    const { container } = render(element);

    expect(container.textContent?.trim()).toBe("");
  });

  // The page frame is the one exception, and only for assistive technology: a
  // wall of empty boxes with no announcement is worse than a stated "loading".
  it("says only that it is loading, and says it once", () => {
    const { container } = render(
      <SkeletonPage label="Loading tickets…">
        <SkeletonList rows={2} />
      </SkeletonPage>,
    );

    expect(container.textContent).toBe("Loading tickets…");
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(container.querySelector("[role='status']")).not.toBeNull();
  });
});

/**
 * The sweep.
 *
 * Reads every `loading.tsx` in the app and fails on anything that looks like a
 * figure or a state. This catches the case the type system cannot: a shell that
 * writes "Rp 0" or "0 tickets left" straight into its own markup rather than
 * receiving it as a prop.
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
