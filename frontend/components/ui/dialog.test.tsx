import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Dialog, DialogContent, DialogTitle } from "./dialog";

afterEach(cleanup);

describe("DialogContent", () => {
  /**
   * A CLASS ASSERTION, deliberately, because jsdom does no layout and the thing
   * being guarded is a layout rule.
   *
   * The popup is a grid, and a grid item's automatic minimum is its MIN-CONTENT
   * size — so one unbreakable string inside widens the single column and every
   * row spills past the popup's rounded edge. Measured in Chrome at 390px: a
   * long event name in the user dialog took the column to 507px inside a 358px
   * popup, and `min-w-0`, `max-w-full` and `overflow-hidden` on the control or
   * any wrapper between it and here each changed NOTHING. The column is the only
   * place the floor can be lowered, which is why its loss cannot be caught
   * anywhere nearer the control that appears to be at fault.
   */
  it("bounds its column so long content truncates instead of widening the popup", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Edit user details</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    const popup = screen.getByRole("dialog");
    expect(popup.className).toContain("grid-cols-[minmax(0,1fr)]");
  });

  /** The caller's own width still wins — `cn` merges, it does not prepend. */
  it("keeps a caller's width override", () => {
    render(
      <Dialog open>
        <DialogContent className="sm:max-w-2xl">
          <DialogTitle>Edit user details</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    expect(screen.getByRole("dialog").className).toContain("sm:max-w-2xl");
  });
});
