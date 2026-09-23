import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AsyncCombobox } from "./async-combobox";

afterEach(cleanup);

const options = [
  { id: "t1", name: "Kopi Kita" },
  { id: "t2", name: "Ring Toss" },
];

function renderBox(over: Record<string, unknown> = {}) {
  return render(
    <AsyncCombobox
      value=""
      options={options}
      placeholder="Choose a tenant"
      emptyLabel="No tenants match that search."
      onSearch={() => {}}
      onChange={() => {}}
      {...over}
    />,
  );
}

describe("AsyncCombobox", () => {
  it("shows the placeholder until something is chosen", () => {
    renderBox();
    expect(screen.getByText("Choose a tenant")).toBeTruthy();
  });

  it("shows the chosen option's name, not its id", () => {
    renderBox({ value: "t1" });
    expect(screen.getByText("Kopi Kita")).toBeTruthy();
    expect(screen.queryByText("t1")).toBeNull();
  });

  /**
   * The cap belongs to the FILTER BARS. Inside a dialog the same control is a
   * field in a single column, and a 10rem trigger under a full width label both
   * reads as a stray and truncates a name there is room to show.
   */
  it("caps its width by default and fills the container when asked", () => {
    const { unmount } = renderBox();
    expect(screen.getByRole("button").className).toContain("max-w-40");
    unmount();

    renderBox({ fullWidth: true });
    const trigger = screen.getByRole("button");
    expect(trigger.className).not.toContain("max-w-40");
    expect(trigger.className).toContain("w-full");
  });

  it("reports the chosen id", async () => {
    const onChange = vi.fn();
    renderBox({ onChange });

    await userEvent.click(screen.getByRole("button"));
    await userEvent.click(screen.getByText("Ring Toss"));

    expect(onChange).toHaveBeenCalledWith("t2");
  });

  /**
   * Loading and empty are DIFFERENT states. A picker rendering "no matches"
   * while its request is in flight tells the reader their organisation does not
   * exist.
   */
  it("distinguishes searching from finding nothing", async () => {
    const { unmount } = renderBox({ options: [], loading: true });
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByText(/Loading/)).toBeTruthy();
    expect(screen.queryByText(/No tenants match/)).toBeNull();
    unmount();

    renderBox({ options: [], loading: false });
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByText(/No tenants match/)).toBeTruthy();
  });

  /**
   * A chosen id the loaded page does not contain — a filter restored from the
   * address, whose organisation is not in the first twenty by name. Falling back
   * to the placeholder would read as nothing chosen, which over a narrowed list
   * explains an empty table as an unfiltered one.
   */
  it("says what is chosen even when the options do not contain it", () => {
    renderBox({ value: "t9", fallbackLabel: "Warung Sederhana" });

    expect(screen.getByText("Warung Sederhana")).toBeTruthy();
    expect(screen.queryByText("Choose a tenant")).toBeNull();
  });

  /** Without a caller's words, the id is still better than claiming nothing. */
  it("falls back to the raw value when the caller offered no label", () => {
    renderBox({ value: "t9" });

    expect(screen.getByText("t9")).toBeTruthy();
  });

  /**
   * The only signal a caller has that the reader actually asked — which is what
   * lets a filter defer its fetch until then (FR-198). `enabled` on the caller's
   * query cannot see an open it is not told about.
   */
  it("reports when the picker opens and closes", async () => {
    const onOpenChange = vi.fn();
    renderBox({ onOpenChange });

    await userEvent.click(screen.getByRole("button"));
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  /**
   * The popup is as wide as the control that opened it (spec 027 FR-209).
   *
   * Asserted as a CLASS because no test tier below a browser has an opinion
   * about width: happy-dom does no layout and reports every box as zero. What
   * this can hold in place is that the rule is applied at all — measured in a
   * real browser, a 420px trigger gives a 420px popup and a 114px one gives the
   * 224px floor.
   *
   * The floor is not decoration: the roster's tenant and booth filters are about
   * 115px wide, and an organisation list at that width could not show a name and
   * its code. Matching a WIDE trigger was the request; shrinking to a narrow one
   * never was.
   */
  it("sizes its popup to the trigger, with a readable floor", async () => {
    const { container } = renderBox();
    await userEvent.click(screen.getByRole("button"));

    const popup = container.ownerDocument.querySelector(
      '[data-slot="popover-content"]',
    );
    expect(popup?.className).toContain("w-(--anchor-width)");
    expect(popup?.className).toContain("min-w-56");
    // The constant it replaced, which left a full-width field with a visibly
    // narrower list.
    expect(popup?.className).not.toContain("w-72");
  });

  /** Debounced: a request per keystroke is what this exists to prevent. */
  it("reports the search term only once the typist pauses", async () => {
    const onSearch = vi.fn();
    renderBox({ onSearch });

    await userEvent.click(screen.getByRole("button"));
    onSearch.mockClear();
    await userEvent.type(screen.getByLabelText("Choose a tenant"), "kop");

    expect(onSearch).not.toHaveBeenCalledWith("kop");
    await waitFor(() => expect(onSearch).toHaveBeenCalledWith("kop"), {
      timeout: 2000,
    });
  });
});
