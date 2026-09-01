import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./dropdown-menu";

/**
 * The menu the admin console hangs every per-row action off.
 *
 * These assert the two things this wrapper is responsible for — that the parts
 * compose into a working menu, and that a chosen item reports back — rather
 * than re-testing the primitive underneath it. Without the menu opening, the
 * downloads and the resend are unreachable from the orders list.
 */
function renderMenu(onChoose: () => void = () => {}) {
  return render(
    <DropdownMenu>
      <DropdownMenuTrigger>Actions for ORD-1</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onClick={onChoose}>Payment history</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem>Download e-ticket</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  );
}

describe("DropdownMenu", () => {
  // Closed is the resting state: the items must not be reachable, or every row
  // of a list would expose its actions at once.
  it("keeps its items out of the document until it is opened", () => {
    renderMenu();

    expect(screen.queryByText("Payment history")).toBeNull();
  });

  it("reveals its items when the trigger is pressed", async () => {
    renderMenu();

    await userEvent.click(screen.getByText("Actions for ORD-1"));

    expect(await screen.findByText("Payment history")).toBeInTheDocument();
    expect(screen.getByText("Download e-ticket")).toBeInTheDocument();
  });

  it("reports the item the operator chose", async () => {
    let chosen = 0;
    renderMenu(() => {
      chosen += 1;
    });

    await userEvent.click(screen.getByText("Actions for ORD-1"));
    await userEvent.click(await screen.findByText("Payment history"));

    expect(chosen).toBe(1);
  });
});
