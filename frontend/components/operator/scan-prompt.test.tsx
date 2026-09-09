import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { ScanPrompt } from "./scan-prompt";

afterEach(cleanup);

describe("ScanPrompt", () => {
  it("states the precondition ABOVE the control it gates", () => {
    const { container } = render(
      <ScanPrompt
        title="QRIS Manjo Required"
        instruction="Please ensure the visitor completes their payment first."
        href="/tenant/scan"
      />,
    );

    const text = container.textContent ?? "";
    // A precondition rendered below its button is read after the press, which
    // for a cashier means after they have already scanned.
    expect(text.indexOf("QRIS Manjo Required")).toBeLessThan(
      text.indexOf("SCAN TICKET NOW"),
    );
  });

  it("sends the operator to the scanner its workspace owns", () => {
    render(
      <ScanPrompt
        title="Game Completion Required"
        instruction="…"
        href="/game-master/scan"
      />,
    );

    expect(
      screen.getByRole("link", { name: /scan ticket now/i }),
    ).toHaveAttribute("href", "/game-master/scan");
  });
});
