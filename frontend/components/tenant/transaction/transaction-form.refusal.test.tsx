import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import type { TicketScan } from "@/types/points/tenant";

/*
  THE TILL'S REFUSALS, split from `transaction-form.test.tsx` at the 500-line
  ceiling. The arrangement is that file's, repeated rather than shared: a test
  helper module imported by both would be a subject with no test of its own.
*/

const recordSale = vi.hoisted(() => vi.fn());
const mintProofUpload = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/services/points/record-sale", () => ({
  recordSale: (...args: unknown[]) => recordSale(...args),
}));

vi.mock("@/services/points/mint-upload", () => ({
  mintProofUpload: (...args: unknown[]) => mintProofUpload(...args),
}));

// Happy-dom has no canvas; see the same stub in transaction-form.test.tsx.
vi.mock("@/lib/upload/compress-image", () => ({
  compressForUpload: async (file: File) => file,
  ImageEncodeError: class ImageEncodeError extends Error {},
}));

const { TransactionForm } = await import("./transaction-form");

const SCAN: TicketScan = {
  ticket_id: "6d1f0f0e-0000-4000-8000-000000000001",
  ticket_code: "ABC234DEFG",
  visitor_name: "Budi Santoso",
  email: "budi@example.com",
  email_is_placeholder: false,
};

beforeEach(() => {
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
  mintProofUpload.mockReset().mockResolvedValue({
    status: "success",
    credential: {
      upload_id: "upload-1",
      url: "https://store.example/proofs",
      fields: { key: "proofs/abc.jpg" },
      expires_at: "2026-09-01T10:00:00Z",
      max_bytes: 5 * 1024 * 1024,
    },
  });
  globalThis.fetch = vi.fn(() =>
    Promise.resolve({ ok: true } as Response),
  ) as unknown as typeof fetch;
});

afterEach(cleanup);

/** Prices a sale, attaches a proof and confirms it. */
async function recordOne() {
  const user = userEvent.setup();
  render(
    <>
      <TransactionForm scan={SCAN} />
      <Toaster />
    </>,
  );
  fireEvent.change(screen.getByLabelText(/Amount/), {
    target: { value: "2000000" },
  });
  const proof = new File(["x"], "proof.jpg", { type: "image/jpeg" });
  await user.upload(screen.getByLabelText("Select Document"), proof);
  await waitFor(() =>
    expect(screen.getByText(/^Attached:/)).toBeInTheDocument(),
  );
  await user.click(screen.getByRole("button", { name: "SEND & GIVE POINTS" }));
  await user.click(
    await screen.findByRole("button", { name: "Sure, let's go!" }),
  );
}

describe("TransactionForm refusals (FR-016b)", () => {
  /*
    THE REGRESSION THIS FILE ARRIVED WITH.

    No message, and a name the till renders no box for. The form read the
    amount's error, else the message, else a fallback, so this refusal reached
    the operator as "The sale was not recorded. Please try again." — a retry
    that would be refused for the same unstated reason.
  */
  it("toasts a field error the till has no box for", async () => {
    recordSale.mockResolvedValue({
      status: "error",
      fieldErrors: { proof_uploads: "That proof has already been used." },
    });

    await recordOne();

    expect(
      await screen.findByText("That proof has already been used."),
    ).toBeInTheDocument();
    expect(screen.getByText("Sale not recorded")).toBeInTheDocument();
  });

  // A refusal about the SALE is not filed under the amount: that pointed the
  // operator at a figure that was never the problem.
  it("toasts the API's message, and leaves the amount box clear", async () => {
    recordSale.mockResolvedValue({
      status: "error",
      message: "That ticket has not been through the gate.",
    });

    await recordOne();

    expect(
      await screen.findByText("That ticket has not been through the gate."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("splits a refusal between the amount box and the toast", async () => {
    recordSale.mockResolvedValue({
      status: "error",
      message: "Some fields are missing or invalid.",
      fieldErrors: {
        amount: "Enter an amount above zero.",
        proof_uploads: "That proof has already been used.",
      },
    });

    await recordOne();

    // The amount's own sentence, on the amount…
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter an amount above zero.",
    );
    // …and the rest in the toast, the message heading what it explains.
    expect(
      await screen.findByText(
        "Some fields are missing or invalid. That proof has already been used.",
      ),
    ).toBeInTheDocument();
  });
});
