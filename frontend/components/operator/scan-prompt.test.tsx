import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { ScanPrompt } from "./scan-prompt";

afterEach(cleanup);

describe("ScanPrompt", () => {
  it("states the precondition ABOVE the control it gates", () => {
    const { container } = render(
      <ScanPrompt
        title="QRIS Manjo Required"
        instruction="Please ensure the visitor completes their payment first."
        onScan={mock()}
      />,
    );

    const text = container.textContent ?? "";
    // A precondition rendered below its button is read after the press, which
    // for a cashier means after they have already scanned.
    expect(text.indexOf("QRIS Manjo Required")).toBeLessThan(
      text.indexOf("SCAN TICKET NOW"),
    );
  });

  /**
   * A BUTTON, not a link, and the assertion is on the role because that is the
   * whole difference.
   *
   * This used to be a `<Link>` to `/tenant/scan`: the press navigated, and the
   * arriving page opened the camera. So the browser was asked for the device on
   * a screen the operator had not looked at yet — and Chrome remembers a camera
   * refusal per origin PERMANENTLY, which is how an Android handset ends up
   * silently unable to scan with no prompt ever shown again.
   *
   * A link here would restore that. The role test is what refuses it.
   */
  it("opens the camera from the press rather than navigating away", async () => {
    const onScan = mock();
    render(
      <ScanPrompt
        title="Game Completion Required"
        instruction="…"
        onScan={onScan}
      />,
    );

    expect(screen.queryByRole("link", { name: /scan ticket now/i })).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: /scan ticket now/i }),
    );

    expect(onScan).toHaveBeenCalled();
  });
});
