import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { stubGlobal } from "@/lib/test/globals";

import { Toaster } from "@/components/ui/sonner";
import {
  apiEnvelope,
  envelope,
  jsonResponse,
  PAID,
  renderDone,
  resetSuccessPage,
} from "@/lib/test/order/success-page-fixtures";

/**
 * Resending the ticket email, split from `page.test.tsx` at the 500-line ceiling
 * (frontend-architecture-refactor FR-033b). Its neighbour covers the rest of the screen.
 *
 * Every answer is a toast now (spec 026 FR-016b, amended 2026-09-24), so a
 * `<Toaster />` is mounted alongside the page — `renderDone()` renders the page
 * alone, and Sonner's queue is module-global and outlives `cleanup`, hence the
 * `toast.dismiss()` below.
 */
beforeEach(() => {
  resetSuccessPage();
  toast.dismiss();
});

/** Mounts the toaster beside whatever `renderDone()` already put on screen. */
function mountToaster() {
  render(<Toaster />);
}

describe("confirmation — resending the email", () => {
  /** Routes the order read one way and the resend the other. */
  function stubResend(resend: Response | (() => Response)) {
    const spy = vi
      .fn()
      .mockImplementation((url: string) =>
        Promise.resolve(
          String(url).includes("/resend-email")
            ? typeof resend === "function"
              ? resend()
              : resend
            : envelope(PAID),
        ),
      );
    stubGlobal("fetch", spy);
    return spy;
  }

  /** An accepted resend, carrying the window it has just started (FR-021j). */
  function accepted(retryAfterSeconds: number) {
    return apiEnvelope({
      message: "If that order exists, its ticket email has been sent again.",
      retry_after_seconds: retryAfterSeconds,
    });
  }

  /** A refusal, carrying what is left of the window already running. */
  function refused(retryAfterSeconds: number) {
    return jsonResponse(
      {
        code: 429001,
        message: "That email was just sent. Please wait before asking again.",
        data: { retry_after_seconds: retryAfterSeconds },
      },
      429,
    );
  }

  async function pressResend() {
    await userEvent.click(
      await screen.findByRole("button", { name: /resend email/i }),
    );
  }

  it("reports success once the resend goes through", async () => {
    stubResend(accepted(60));

    await renderDone();
    mountToaster();
    await pressResend();

    expect(await screen.findByText(/sent again/i)).toBeInTheDocument();
  });

  it("sends only the order number — never an address", async () => {
    const fetchSpy = stubResend(accepted(60));

    await renderDone();
    mountToaster();
    await pressResend();

    await waitFor(() => {
      const call = fetchSpy.mock.calls.find((args) =>
        String(args[0]).includes("/resend-email"),
      );
      expect(call).toBeDefined();
      // The order number travels in the body's order_id field, not the URL.
      expect(String(call?.[1]?.body)).toContain(PAID.order_id);
      // No address travels at all — delivery is per holder (spec 011), and the
      // server reads every recipient from the order itself.
      expect(JSON.stringify(call?.[1] ?? {})).not.toContain("@");
    });
  });

  // The defect this whole increment started from: the body was serialised twice,
  // so the wire carried a JSON string and the server bound nothing — answering
  // "accepted" while sending no mail at all.
  it("sends the order number as a JSON object, not a JSON string", async () => {
    const fetchSpy = stubResend(accepted(60));

    await renderDone();
    mountToaster();
    await pressResend();

    await waitFor(() => {
      const call = fetchSpy.mock.calls.find((args) =>
        String(args[0]).includes("/resend-email"),
      );
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        order_id: PAID.order_id,
      });
    });
  });

  // FR-021j: the countdown is seeded by the server on the *acceptance*, so it
  // starts from a send rather than waiting for a refusal to reveal it. The
  // ticking seconds now live in the disabled BUTTON's own label rather than a
  // line beside it (spec 026 FR-016b, amended 2026-09-24).
  it("counts down from the seconds the accepted response carries", async () => {
    stubResend(accepted(45));

    await renderDone();
    mountToaster();
    await pressResend();

    const button = await screen.findByRole("button", { name: /resend/i });
    expect(button).toHaveTextContent(/resend in 4[45]s/i);
    expect(button).toBeDisabled();
  });

  // A 429 is "too soon", not "broken" — opposite remedies, so they must not read
  // alike (FR-021q). And the wait comes from the server's number, never from a
  // window compiled into the page.
  it("shows a cooldown rather than an error when asked too often", async () => {
    stubResend(refused(37));

    await renderDone();
    mountToaster();
    await pressResend();

    expect(await screen.findByText(/just sent/i)).toBeInTheDocument();
    expect(await screen.findByText(/ask again in 3[67]s/i)).toBeInTheDocument();
    expect(screen.queryByText(/could not send/i)).not.toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: /resend/i }),
    ).toHaveTextContent(/resend in 3[67]s/i);
  });

  // FR-021o: the button comes back on its own. Before this, a single 429
  // disabled it for the life of the page — the guest whose email never arrived
  // had no way left to ask.
  it("re-arms the button by itself when the countdown ends", async () => {
    stubResend(refused(1));

    await renderDone();
    mountToaster();
    await pressResend();

    const button = await screen.findByRole("button", { name: /resend/i });
    await waitFor(() => expect(button).toBeDisabled());

    // Waited out directly, NOT inside `waitFor` — while `waitFor` polls, this
    // runner starves the timer queue (research R44). FR-021o unchanged.
    await act(async () => new Promise((r) => setTimeout(r, 2500)));

    expect(button).toBeEnabled();
    // The cooldown toast is Sonner's own timer now, not a line tied to
    // `secondsLeft` — it is the BUTTON that re-arms itself here (FR-021o).
    expect(button).toHaveTextContent(/resend email/i);
  }, 20000);

  // A server that names no wait must still not leave the button live. Without a
  // floor, a held key turns into a burst of refusals — which is how this was
  // caught: a frontend carrying the countdown was pointed at an API that predated
  // it, and fired twelve 429s in two seconds.
  it("holds the button briefly when a refusal names no wait", async () => {
    stubResend(
      jsonResponse(
        { code: 429001, message: "Too many requests.", data: null },
        429,
      ),
    );

    await renderDone();
    mountToaster();
    await pressResend();

    const button = await screen.findByRole("button", { name: /resend/i });
    await waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveTextContent(/resend in [1-5]s/i);
  });

  // The same floor applies to an acceptance that omits the field, so an older
  // server degrades to one press every few seconds rather than to no limit.
  it("holds the button briefly when an acceptance names no wait", async () => {
    stubResend(
      envelope({
        message: "If that order exists, its ticket email has been sent again.",
      }),
    );

    await renderDone();
    mountToaster();
    await pressResend();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /resend/i })).toBeDisabled(),
    );
  });

  // FR-021p: the cooldown lives in the server's memory and does not survive a
  // restart, so a deadline the browser remembered could outlast the limit it
  // describes. A fresh load arms the button; the first press resolves the truth.
  it("keeps the cooldown out of browser storage", async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    stubResend(accepted(60));

    await renderDone();
    mountToaster();
    await pressResend();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /resend/i })).toHaveTextContent(
        /resend in \d+s/i,
      ),
    );
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });
});

// FR-020: the journey ends here even when it did not end in a purchase.
