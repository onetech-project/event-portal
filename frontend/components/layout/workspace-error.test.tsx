import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WorkspaceError } from "./workspace-error";

/**
 * The shared body of every route group's `error.tsx`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Five boundaries used to carry this markup a copy each, differing only in the
 * words and the way out. That made them exempt from testing as Next.js shells
 * (`**\/error.tsx` on the untested baseline) while they in fact held logic: a
 * retry handler and a console report.
 *
 * Extracted here, that logic stops being a shell and becomes a subject. These
 * are the guarantees the five wrappers inherit rather than each restate.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe("the workspace error boundary", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Silences the deliberate console.error the component makes on mount. */
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

  it("names the failure in the words its caller chose", () => {
    quiet();
    render(
      <WorkspaceError
        error={new Error("boom")}
        unstable_retry={() => {}}
        title="This ticket could not be checked"
        description="Nothing was recorded."
        homeHref="/game-master"
        homeLabel="Back to scanning"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "This ticket could not be checked" }),
    ).toBeTruthy();
    expect(screen.getByText("Nothing was recorded.")).toBeTruthy();
  });

  it("offers a way out that points where its caller said", () => {
    quiet();
    render(
      <WorkspaceError
        error={new Error("boom")}
        unstable_retry={() => {}}
        title="t"
        description="d"
        homeHref="/tenant"
        homeLabel="Back to the till"
      />,
    );

    const link = screen.getByRole("link", { name: "Back to the till" });
    expect(link.getAttribute("href")).toBe("/tenant");
  });

  it("retries the segment rather than reloading the page", async () => {
    quiet();
    const retry = vi.fn();
    render(
      <WorkspaceError
        error={new Error("boom")}
        unstable_retry={retry}
        title="t"
        description="d"
        homeHref="/"
        homeLabel="Home"
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("shows the digest so a user can quote it to support", () => {
    quiet();
    const error = Object.assign(new Error("boom"), { digest: "a1b2c3d4" });
    render(
      <WorkspaceError
        error={error}
        unstable_retry={() => {}}
        title="t"
        description="d"
        homeHref="/"
        homeLabel="Home"
      />,
    );

    expect(screen.getByText("a1b2c3d4")).toBeTruthy();
  });

  it("reports the error to the console for a developer watching", () => {
    const spy = quiet();
    const error = new Error("boom");
    render(
      <WorkspaceError
        error={error}
        unstable_retry={() => {}}
        title="t"
        description="d"
        homeHref="/"
        homeLabel="Home"
      />,
    );

    expect(spy).toHaveBeenCalledWith(error);
  });
});
