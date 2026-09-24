import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";

const resendTicketEmail = vi.hoisted(() => vi.fn());

// The module's whole surface is this one action, so nothing else a
// neighbouring file imports from it goes missing.
vi.mock("@/services/order/resend-email", () => ({
  resendTicketEmail: (...args: unknown[]) => resendTicketEmail(...args),
}));

const { OrderRowActions } = await import("./order-row-actions");

const realFetch = globalThis.fetch;
afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});
beforeEach(() => {
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
  resendTicketEmail.mockReset().mockResolvedValue({
    status: "success",
    message: "Tickets sent to ada@example.com.",
  });
});

/** One PAID order's menu, opened — the only state with anything to press. */
async function openMenu() {
  render(
    <>
      <OrderRowActions
        orderId="o-1"
        orderNumber="ORD-0001"
        orderStatus="PAID"
        isRegistration={false}
      />
      <Toaster />
    </>,
  );
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: "Actions for ORD-0001" }),
  );
  return user;
}

describe("OrderRowActions", () => {
  it("says who the tickets went to once a resend lands", async () => {
    const user = await openMenu();

    await user.click(screen.getByRole("menuitem", { name: /Resend email/ }));

    expect(
      await screen.findByText("Tickets sent to ada@example.com."),
    ).toBeInTheDocument();
    expect(resendTicketEmail).toHaveBeenCalledWith("o-1");
  });

  it("shows the API's refusal of a resend", async () => {
    resendTicketEmail.mockResolvedValue({
      status: "error",
      message: "That order has not been paid.",
    });
    const user = await openMenu();

    await user.click(screen.getByRole("menuitem", { name: /Resend email/ }));

    expect(
      await screen.findByText("That order has not been paid."),
    ).toBeInTheDocument();
  });

  /*
    THE REGRESSION THIS FILE ARRIVED WITH (FR-016b).

    The resend showed the message, else "The tickets were sent again.", for
    either outcome, so a refusal with no message was announced as a
    confirmation that the tickets had gone — the one thing it had not done.
  */
  it("shows a refusal that carries only a field error, and claims no resend", async () => {
    resendTicketEmail.mockResolvedValue({
      status: "error",
      fieldErrors: { order_id: "That order belongs to another event." },
    });
    const user = await openMenu();

    await user.click(screen.getByRole("menuitem", { name: /Resend email/ }));

    expect(
      await screen.findByText("That order belongs to another event."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/sent again/i)).toBeNull();
  });

  it("shows a refused download's reason in the same alert", async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            code: 400011,
            message: "That order has not been paid.",
          }),
          { status: 400 },
        ),
      ),
    ) as unknown as typeof fetch;
    const user = await openMenu();

    await user.click(
      screen.getByRole("menuitem", { name: /Download e-ticket/ }),
    );

    expect(
      await screen.findByText("That order has not been paid."),
    ).toBeInTheDocument();
  });
});
