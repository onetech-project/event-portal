import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";

const refresh = vi.hoisted(() => vi.fn());
const changeUsername = vi.hoisted(() => vi.fn());
const onIdentify = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/events/manjo-2026/leaderboard",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/services/points/visitor/change-username", () => ({
  changeUsername: (...args: unknown[]) => changeUsername(...args),
}));

const { ChangeUsernameDialog } = await import("./change-username-dialog");

let client: QueryClient;

function open(onClose = vi.fn()) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ChangeUsernameDialog
        eventId="ev-1"
        currentName="JAVER_04817263"
        open
        onClose={onClose}
        onIdentify={onIdentify}
      />
      <Toaster />
    </QueryClientProvider>,
  );
  return { onClose };
}

beforeEach(() => {
  refresh.mockClear();
  onIdentify.mockClear();
  changeUsername
    .mockReset()
    .mockResolvedValue({ status: "success", username: "Arjuna" });
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
});

afterEach(cleanup);

describe("ChangeUsernameDialog", () => {
  /*
    The box starts EMPTY with the current name as its placeholder: a visitor
    opening this is typing something new, and a pre-filled box makes them clear
    it first.
  */
  it("offers an empty box showing the name the board uses today", async () => {
    open();

    expect(await screen.findByText("Change Username")).toBeInTheDocument();
    const box = screen.getByPlaceholderText("JAVER_04817263");
    expect(box).toHaveValue("");
  });

  it("will not save nothing", async () => {
    open();

    const save = await screen.findByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText("JAVER_04817263"), {
      target: { value: "Arjuna" },
    });
    expect(save).not.toBeDisabled();
  });

  it("saves the name and re-reads the standing the server stored", async () => {
    const { onClose } = open();
    const invalidate = vi.fn();
    client.invalidateQueries =
      invalidate as unknown as QueryClient["invalidateQueries"];

    fireEvent.change(await screen.findByPlaceholderText("JAVER_04817263"), {
      target: { value: "Arjuna" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(changeUsername).toHaveBeenCalledWith("ev-1", "Arjuna");
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["visitor-standing", "ev-1"],
    });
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps the dialog open with the refusal under the box", async () => {
    changeUsername.mockResolvedValue({
      status: "error",
      fieldErrors: { username: "This username is already taken." },
    });
    const { onClose } = open();

    const box = await screen.findByPlaceholderText("JAVER_04817263");
    fireEvent.change(box, { target: { value: "Dotmod" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("This username is already taken."),
    ).toBeInTheDocument();
    expect(box).toHaveValue("Dotmod");
    expect(onClose).not.toHaveBeenCalled();
  });

  /*
    Spec 026 FR-016b. Only the name has a place under the box. A refusal about
    anything else — here a field the dialog does not render, beside the
    message — is the dialog's own alert, and does not mark the name invalid.
  */
  it("toasts what the box cannot carry", async () => {
    changeUsername.mockResolvedValue({
      status: "error",
      code: 400001,
      message: "Some fields are missing or invalid.",
      fieldErrors: { event_id: "This event has no leaderboard." },
    });
    open();

    const box = await screen.findByPlaceholderText("JAVER_04817263");
    fireEvent.change(box, { target: { value: "Arjuna" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(document.body).toHaveTextContent("This event has no leaderboard."),
    );
    expect(document.body).toHaveTextContent(
      "Some fields are missing or invalid.",
    );
    expect(box).toHaveAttribute("aria-invalid", "false");
  });

  /*
    Spec 026 FR-019b. `identify: true` carries no sentence: the visitor cookie is
    gone, and no edit to the box can fix that. The page is told, and nothing is
    written under the name — it used to read "Something went wrong".
  */
  it("hands a visitor this device no longer identifies to the page", async () => {
    changeUsername.mockResolvedValue({ status: "error", identify: true });
    const { onClose } = open();

    fireEvent.change(await screen.findByPlaceholderText("JAVER_04817263"), {
      target: { value: "Arjuna" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onIdentify).toHaveBeenCalledTimes(1));
    expect(
      document.querySelectorAll(
        '[data-sonner-toast]:not([data-removed="true"])',
      ),
    ).toHaveLength(0);
    expect(screen.queryByText(/something went wrong/i)).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
    // Closing is the page's decision, made with opening identification.
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Cancel, changing nothing", async () => {
    const { onClose } = open();

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(changeUsername).not.toHaveBeenCalled();
  });
});
