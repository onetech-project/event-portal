import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubGlobal } from "@/lib/test/globals";

import {
  DONE_PATH,
  envelope,
  EXPIRED,
  FORMS_PATH,
  HELD,
  PAID,
  PENDING,
  renderCheckout,
} from "@/lib/test/payment/checkout-view-fixtures";

/**
 * The QRIS screen while a payment is live: what it shows, and where it sends a
 * guest whose order has moved on underneath them.
 *
 * Its expiry behaviour — the dialog a guest cannot dismiss, the countdown
 * reaching zero, an unknown order — is `checkout-view.expiry.test.tsx` beside
 * this file. Split at the 500-line ceiling (frontend-architecture-refactor FR-033b).
 */

const replace = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push }),
}));

beforeEach(() => {
  vi.restoreAllMocks();
  replace.mockClear();
  push.mockClear();
});

describe("checkout page — awaiting payment", () => {
  it("shows the order, the QR code, and the amount to pay", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PENDING)));

    renderCheckout();

    expect(await screen.findByText(/scan to pay/i)).toBeInTheDocument();
    // The Complete Purchase countdown banner spans the page (Figma 32-1366).
    expect(screen.getByText(/complete purchase/i)).toBeInTheDocument();
    expect(screen.getByText("Jazz Night 2026")).toBeInTheDocument();
    // The summary lists the ticket line with its quantity badge and line
    // subtotal — and NOT a per-unit price (FR-014 as amended 2026-08-13 to the
    // shipped design, Figma 206-3145).
    expect(screen.getByText("Regular")).toBeInTheDocument();
    expect(screen.getByText("x2")).toBeInTheDocument();
    // The line subtotal and the grand total are both Rp 550.000 here.
    expect(screen.getAllByText(/550[.,]000/).length).toBeGreaterThan(0);
    // The absent unit price is 275.000, a figure that appears nowhere else on
    // this screen — which is what makes its absence mean something. Paired with
    // the rendered positives above so a panel that failed to render cannot
    // satisfy this vacuously (research R30).
    expect(screen.queryByText(/Rp\s?275[.,]000/)).not.toBeInTheDocument();
    // FR-013 as amended: no Booking ID on the card either.
    expect(screen.queryByText(/ORD-/)).not.toBeInTheDocument();
    // How to pay is a collapsible on the summary (Figma 203-1157).
    expect(
      screen.getByRole("button", { name: /how to pay with qris/i }),
    ).toBeInTheDocument();

    // The payment breakdown frozen at booking (spec 011 FR-016): Ticket Total,
    // one row per fee, then the grand total. This screen itemizes; the forms
    // step deliberately does not.
    // The row is labelled "Subtotal (N items)" per the design (Figma 206-5210);
    // matched by shape rather than by the count so a fixture change does not
    // silently turn this into an assertion about nothing.
    expect(
      screen.getByText(/^Subtotal \(\d+ items?\)$/).parentElement,
    ).toHaveTextContent(/500[.,]000/);
    expect(screen.getByText("PPN (10%)").parentElement).toHaveTextContent(
      /50[.,]000/,
    );
    expect(screen.getByText(/total payment/i)).toBeInTheDocument();

    // This step — and only this step — shows the FEE-INCLUSIVE total, with the
    // note that says so (spec 011 FR-016). The forms step shows the pre-fee
    // subtotal instead, so if a later edit made the two screens agree again,
    // one of these two assertions is what fails.
    expect(screen.getByTestId("order-total-figure")).toHaveTextContent(
      "Rp 550.000",
    );
    expect(
      screen.getByText(/includes all taxes and fees/i),
    ).toBeInTheDocument();

    // Rendered by our own API from the stored payload — the browser never talks
    // to the payment provider.
    const qr = screen.getByRole("img", { name: /QRIS code/i });
    expect(qr).toHaveAttribute("src", `/api/order/${PENDING.order_id}/qris`);
  });

  it("collapses the breakdown to the total alone when the order predates fees", async () => {
    stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(envelope({ ...PENDING, subtotal: null, fees: [] })),
    );

    renderCheckout();
    await screen.findByText(/scan to pay/i);

    expect(screen.queryByText(/^Subtotal \(/)).not.toBeInTheDocument();
    expect(screen.getByText(/total payment/i)).toBeInTheDocument();
  });

  it("expands the how-to-pay collapsible to the QRIS steps", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PENDING)));

    renderCheckout();
    const trigger = await screen.findByRole("button", {
      name: /how to pay with qris/i,
    });

    // Collapsed by default (Figma 32-1366); the steps appear on demand.
    expect(screen.queryByText(/scan qr or pay menu/i)).not.toBeInTheDocument();
    await userEvent.setup().click(trigger);
    expect(await screen.findByText(/scan qr or pay menu/i)).toBeInTheDocument();
    expect(
      screen.getByText(/confirm the payment and enter your pin/i),
    ).toBeInTheDocument();
    // Step 4 names both halves of the check a guest can actually make — the
    // merchant and the amount — because "does this match?" is answerable and
    // "is this right?" is not.
    expect(screen.getByText(/do not enter your PIN/i)).toBeInTheDocument();
  });

  // The "check payment status" button is withdrawn along with the provider
  // status query that backed it (FR-022a). There is nothing left for it to ask:
  // the gateway offers no call that reads a transaction's status, and a button
  // that only re-read our own database would be useless in exactly the case it
  // existed for.
  it("offers no status-check button, because nothing can answer it", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PENDING)));

    renderCheckout();
    await screen.findByText(/scan to pay/i);

    expect(
      screen.queryByRole("button", { name: /check payment status/i }),
    ).not.toBeInTheDocument();
  });

  // The primary action is inert while the order is pending: payment happens in
  // the guest's banking app, not on this page.
  it("shows an inert primary action while payment is pending", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PENDING)));

    renderCheckout();

    const action = await screen.findByRole("button", {
      name: /waiting for payment/i,
    });
    expect(action).toBeDisabled();
  });

  it("shows no ticket holder forms — those belong to the previous step", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PENDING)));

    renderCheckout();
    await screen.findByText(/scan to pay/i);

    expect(
      screen.queryByPlaceholderText(/as written on id card/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /continue to payment/i }),
    ).not.toBeInTheDocument();
  });
});

// Spec 011 FR-021: each of the two order screens forwards to the other when the
// order's state does not belong to it — always with replace, so the back button
// never bounces between two screens that forward to each other.
describe("checkout page — state forwards", () => {
  it("sends an order whose payment never started back to the forms", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(HELD)));

    renderCheckout();

    await waitFor(() => expect(replace).toHaveBeenCalledWith(FORMS_PATH));
    expect(push).not.toHaveBeenCalled();
    // Nothing scannable is rendered on the way out.
    expect(
      screen.queryByRole("img", { name: /QRIS code/i }),
    ).not.toBeInTheDocument();
  });

  it("sends a paid order to the confirmation screen", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PAID)));

    renderCheckout();

    await waitFor(() => expect(replace).toHaveBeenCalledWith(DONE_PATH));
    expect(push).not.toHaveBeenCalled();
  });

  it("keeps an order that is genuinely awaiting payment where it is", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PENDING)));

    renderCheckout();

    await screen.findByRole("img", { name: /QRIS code/i });
    expect(replace).not.toHaveBeenCalled();
  });

  // The dead ends outrank the forwards: an expired order has nowhere better to
  // be, and a congratulations screen would misreport it (spec 007 FR-020).
  it("shows the Time's Up dialog for an expired order instead of forwarding", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(EXPIRED)));

    renderCheckout();

    expect(
      await screen.findByRole("heading", { name: /time's up/i }),
    ).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("img", { name: /QRIS code/i }),
    ).not.toBeInTheDocument();
  });

  // FR-022's actual demand: the screen is not replaced. Without this the suite
  // passes for the full-page card too — it also showed a "Time's Up" heading.
  it("keeps the payment screen rendered behind the dialog", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(EXPIRED)));

    renderCheckout();
    await screen.findByRole("heading", { name: /time's up/i });

    expect(screen.getByText("Jazz Night 2026")).toBeInTheDocument();
    expect(screen.getByText("Regular")).toBeInTheDocument();
  });

  // The frame stays, only the code goes. Blanking the whole left column left the
  // page a void beside the dialog, which read as broken rather than as finished
  // — but an expired order still must not present anything scannable
  // (US5 scenario 7), and the server has already stopped issuing the payload.
  it("keeps the QRIS frame but drops the code once the order has expired", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(EXPIRED)));

    renderCheckout();
    await screen.findByRole("heading", { name: /time's up/i });

    // Queried by text and alt rather than by role: the open dialog marks
    // everything behind it aria-hidden, so a role query would find nothing here
    // and every assertion below would pass for the wrong reason.
    expect(screen.getByText(/scan to pay/i)).toBeInTheDocument();
    expect(screen.getByAltText(/QR Code Standar/i)).toBeInTheDocument();
    expect(screen.getByText(/satu qris untuk semua/i)).toBeInTheDocument();

    expect(screen.queryByAltText(/QRIS code for/i)).not.toBeInTheDocument();
    expect(screen.getByText(/payment time ran out/i)).toBeInTheDocument();
    expect(screen.getByText(/can no longer be paid/i)).toBeInTheDocument();
  });

  it("shows a cancelled order the same dialog, worded as cancelled", async () => {
    stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          envelope({ ...PENDING, status: "CANCELLED", payment: null }),
        ),
    );

    renderCheckout();

    expect(
      await screen.findByRole("heading", { name: /order cancelled/i }),
    ).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();

    // The fourth corner of frontend-architecture-refactor's 2x2 — two endings across two screens.
    // Without this, three of the four combinations were pinned and a cancelled
    // order on THIS screen could have kept pointing at the site home unnoticed
    // (FR-006 with FR-008).
    expect(
      screen.getByRole("link", { name: /return to event page/i }),
    ).toHaveAttribute("href", "/events/jazz-night-2026");
  });
});
