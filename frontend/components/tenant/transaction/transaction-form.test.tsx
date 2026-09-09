import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

import type { TicketScan } from "@/types/points/tenant";

const replace = mock();
const recordSale = mock();
const mintProofUpload = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({ replace, push: mock(), refresh: mock() }),
}));

mock.module("@/services/points/record-sale", () => ({
  recordSale: (...args: unknown[]) => recordSale(...args),
}));

mock.module("@/services/points/mint-upload", () => ({
  mintProofUpload: (...args: unknown[]) => mintProofUpload(...args),
}));

const { TransactionForm } = await import("./transaction-form");

const SCAN: TicketScan = {
  ticket_id: "6d1f0f0e-0000-4000-8000-000000000001",
  ticket_code: "ABC234DEFG",
  visitor_name: "Budi Santoso",
  email: "budi@example.com",
  email_is_placeholder: false,
  min_transaction_amount: "10000",
};

function fileOf(size = 2048): File {
  const file = new File(["x"], "proof.jpg", { type: "image/jpeg" });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

beforeEach(() => {
  replace.mockReset();
  recordSale.mockReset().mockResolvedValue({
    status: "success",
    sale: {
      transaction_id: "t-1",
      visitor_name: "Budi Santoso",
      points_awarded: "50",
      balance_after: "180",
    },
  });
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
  globalThis.fetch = mock(() =>
    Promise.resolve({ ok: true } as Response),
  ) as unknown as typeof fetch;
});

afterEach(cleanup);

/** Types an amount and attaches an acceptable proof. */
async function fillIn(
  user: ReturnType<typeof userEvent.setup>,
  amount: string,
) {
  // One change event carrying every digit, rather than `user.type`.
  //
  // The field is CONTROLLED and reformats on each keystroke, so typing
  // character by character means each event lands against a value React has
  // just rewritten and re-positioned the cursor in. That is worth exercising
  // somewhere — and it is, in amount-field.test.tsx, one keystroke at a time
  // against a known value — but here it only makes the setup fragile.
  fireEvent.change(screen.getByLabelText(/Amount/), {
    target: { value: amount },
  });
  await user.upload(screen.getByLabelText("Select Document"), fileOf());
  await waitFor(() =>
    expect(screen.getByText(/^Attached:/)).toBeInTheDocument(),
  );
}

describe("TransactionForm", () => {
  it("holds the sale until the amount clears the floor, and says why", async () => {
    const user = userEvent.setup();
    render(<TransactionForm scan={SCAN} />);

    await user.type(screen.getByLabelText(/Amount/), "5000");
    await user.upload(screen.getByLabelText("Select Document"), fileOf());

    expect(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    ).toBeDisabled();
    // FR-079: disabled AND explained. A dead button with no reason reads as a
    // broken till.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The minimum sale is Rp10.000.",
    );
  });

  // FR-081: the proof is required, and the operator is told which of the two
  // fields is holding them up.
  /*
   * "holds the sale until a proof is attached, and says why" was HERE.
   *
   * The notice it asserted — "Attach the payment proof to record this sale" —
   * was removed as off-design. The RULE it guarded is still tested: the submit
   * stays disabled without a proof, asserted below. What is no longer true is
   * that the screen explains why, which is a deliberate trade recorded in
   * transaction-form.tsx rather than a gap in coverage.
   */

  it("submits the parsed amount and the landed upload", async () => {
    const user = userEvent.setup();
    render(<TransactionForm scan={SCAN} />);

    await fillIn(user, "5000000");
    await user.click(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Sure, let's go!" }),
    );

    await waitFor(() =>
      expect(recordSale).toHaveBeenCalledWith({
        ticketCode: "ABC234DEFG",
        // The dot grouping an operator types is normalised to the API's
        // decimal form, never sent as a JavaScript number.
        amount: "50000.00",
        proofUploads: ["upload-1"],
        proofSizeBytes: 2048,
      }),
    );
  });

  /**
   * The confirmation has no control of its own (design node 1777-2410), so the
   * three-second timer is the only exit — and it has to land somewhere the
   * operator can work. Home, not the scanner: `/tenant/scan` opens a live
   * camera, and a sale that ends by itself would drop the operator into a
   * viewfinder they never asked for.
   */
  it("confirms the sale and returns to the workspace on its own", async () => {
    const user = userEvent.setup();
    render(<TransactionForm scan={SCAN} />);

    await fillIn(user, "5000000");
    await user.click(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Sure, let's go!" }),
    );

    expect(
      await screen.findByText(
        "The transaction has been saved and the points have been credited to the visitor's account.",
      ),
    ).toBeInTheDocument();
    // Nothing to press, so nothing is pressed.
    expect(screen.queryByRole("button", { name: /Scan the next/ })).toBeNull();

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/tenant"), {
      timeout: 5000,
    });
  });

  /**
   * FR-090, at the last place it could leak.
   *
   * The figure is in this component's own state and could be written into the
   * confirmation with a single line. The whole screen is swept for it once the
   * sale is done.
   */
  it("shows no trace of the amount once the sale is recorded", async () => {
    const user = userEvent.setup();
    render(<TransactionForm scan={SCAN} />);

    await fillIn(user, "12345600");
    await user.click(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Sure, let's go!" }),
    );
    await screen.findByText(/has been saved/);

    expect(document.body.textContent).not.toContain("123456");
    expect(document.body.textContent).not.toContain("123.456,00");
  });

  // The server saw the submission; this browser only saw a scan. If an admin
  // raises the floor in between, the API's refusal is the one that is true.
  it("reports the API's refusal against the amount", async () => {
    const user = userEvent.setup();
    recordSale.mockResolvedValue({
      status: "error",
      message: "The minimum transaction is Rp 25000.",
    });
    render(<TransactionForm scan={SCAN} />);

    await fillIn(user, "2000000");
    await user.click(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Sure, let's go!" }),
    );

    expect(
      await screen.findByText("The minimum transaction is Rp 25000."),
    ).toBeInTheDocument();
    // And no success modal — a refused sale must not look like a recorded one.
    expect(screen.queryByText(/has been saved/)).toBeNull();
  });

  it("clears the server's objection once the amount changes", async () => {
    const user = userEvent.setup();
    recordSale.mockResolvedValue({
      status: "error",
      message: "The minimum transaction is Rp 25000.",
    });
    render(<TransactionForm scan={SCAN} />);

    await fillIn(user, "2000000");
    await user.click(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Sure, let's go!" }),
    );
    await screen.findByText("The minimum transaction is Rp 25000.");

    /*
      Wait for the field to be USABLE before typing into it.
      
      This is where the scenario was intermittently failing, and the earlier
      diagnosis — that React had not re-rendered yet — was wrong. The amount
      field is `disabled={pending}`, and the server's objection renders as soon
      as the action's state lands, which can be a moment before the transition
      finishes. Under `bun test --parallel` that gap widened enough that
      `user.type` was typing into a DISABLED input: the keystroke went nowhere,
      `onChange` never fired, and the objection was still on screen — which
      reads exactly like a failure to clear it.
    */
    await waitFor(() => expect(screen.getByLabelText(/Amount/)).toBeEnabled());
    await user.type(screen.getByLabelText(/Amount/), "0");

    await waitFor(() =>
      expect(
        screen.queryByText("The minimum transaction is Rp 25000."),
      ).toBeNull(),
    );
  });

  // FR-084: cancelling preserves what was entered. An operator who checks
  // should not be punished for checking.
  it("keeps the entry when the confirmation is declined", async () => {
    const user = userEvent.setup();
    render(<TransactionForm scan={SCAN} />);

    await fillIn(user, "5000000");
    await user.click(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Not anymore" }),
    );

    expect(recordSale).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Amount/)).toHaveValue("50.000,00");
    expect(screen.getByText(/^Attached:/)).toBeInTheDocument();
  });

  /**
   * The order the sale depends on, and the reason the upload moved here.
   *
   * Picking a file used to upload it immediately, so every till session an
   * operator started and abandoned left an `uploads` intent row and an object
   * in the store for a sale that never happened — the orphan the sweeper exists
   * to clean up, manufactured on purpose.
   *
   * The order cannot be flipped: the sale cites an upload id, so the object has
   * to exist before `recordSale` is called with it.
   */
  it("uploads the proof only once the sale is confirmed, and before recording it", async () => {
    const order: string[] = [];
    mintProofUpload.mockImplementation(() => {
      order.push("mint");
      return Promise.resolve({
        status: "success",
        credential: {
          upload_id: "upload-1",
          url: "https://store.example/proofs",
          fields: { key: "proofs/abc.jpg" },
          expires_at: "2026-09-01T10:00:00Z",
          max_bytes: 5 * 1024 * 1024,
        },
      });
    });
    recordSale.mockImplementation(() => {
      order.push("record");
      return Promise.resolve({ status: "success", sale: null });
    });

    const user = userEvent.setup();
    render(<TransactionForm scan={SCAN} />);
    await fillIn(user, "2000000");

    // Attaching alone must not have touched the store.
    expect(mintProofUpload).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Sure, let's go!" }),
    );

    await waitFor(() => expect(order).toEqual(["mint", "record"]));
    expect(recordSale.mock.calls[0][0].proofUploads).toEqual(["upload-1"]);
    expect(recordSale.mock.calls[0][0].proofSizeBytes).toBe(2048);
  });

  /**
   * An upload that fails must not become a sale. The proof is required
   * (FR-081), so recording one that cites nothing would be a sale with no
   * evidence behind it.
   */
  it("does not record a sale whose proof did not upload", async () => {
    globalThis.fetch = mock(() =>
      Promise.resolve({ ok: false } as Response),
    ) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<TransactionForm scan={SCAN} />);
    await fillIn(user, "2000000");
    await user.click(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Sure, let's go!" }),
    );

    expect(await screen.findByText(/did not upload/i)).toBeInTheDocument();
    expect(recordSale).not.toHaveBeenCalled();
    expect(screen.queryByText(/has been saved/)).toBeNull();
  });
});
