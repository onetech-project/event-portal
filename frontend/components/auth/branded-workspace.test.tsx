import { cleanup, render } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";

let brand: string | null = null;
mock.module("@/lib/server/session", () => ({
  readBrandColor: () => Promise.resolve(brand),
}));

const { BrandedWorkspace } = await import("./branded-workspace");

/** Awaits the async server component and renders what it returned. */
async function renderAt(color: string | null) {
  // Testing Library appends each render to one container and queries the whole
  // document, so a test rendering in a loop would find every previous copy too.
  cleanup();
  brand = color;
  const element = await BrandedWorkspace({ children: <p>workspace</p> });
  return render(element);
}

describe("BrandedWorkspace", () => {
  it("renders the event's colour as a rule on body", async () => {
    // On `body`, not a wrapper: Base UI portals dialogs and sheets out of the
    // tree, and a wrapper's custom properties would never reach them.
    const { container } = await renderAt("#3b82f6");

    const style = container.querySelector("style");
    expect(style?.textContent).toStartWith("body{");
    expect(style?.textContent).toContain("--primary:#3b82f6");
  });

  it("renders NO style element when there is no colour", async () => {
    // The Super Admin case and the unbranded-event case are the same case, and
    // both mean the design system's own palette.
    const { container } = await renderAt(null);
    expect(container.querySelector("style")).toBeNull();
  });

  it("renders NO style element for a tampered value", async () => {
    // The cookie is not a credential, but it is interpolated into a stylesheet.
    // A value that could close the declaration must produce nothing at all.
    const { container } = await renderAt("#3b82f6}body{display:none");
    expect(container.querySelector("style")).toBeNull();
  });

  it("always renders what it wraps", async () => {
    for (const color of ["#3b82f6", null, "nonsense"]) {
      const { getByText } = await renderAt(color);
      expect(getByText("workspace")).toBeInTheDocument();
    }
  });
});
