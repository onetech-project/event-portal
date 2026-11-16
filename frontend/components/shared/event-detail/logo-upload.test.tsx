import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";

// The address the control is rendered at: which workspace's upload endpoint it
// calls comes from there now rather than from a prop. Super Admin is the
// default here; the one test that wants the Admin's says so itself.
let pathname = "/super-admin/events/e-1";
let params: Record<string, string> = { id: "e-1" };
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => pathname,
  useParams: () => params,
}));
const uploadBrandImage = vi.fn(async (...args: unknown[]) => {
  void args;
  return { ok: true } as never;
});
vi.mock("@/lib/event/upload-brand-asset", () => ({
  uploadBrandImage: (...args: unknown[]) => uploadBrandImage(...args),
  BRAND_UPLOAD_FAILED: "The image did not upload.",
}));

const { LogoUpload } = await import("./logo-upload");

const realCreate = URL.createObjectURL;
const realRevoke = URL.revokeObjectURL;
beforeEach(() => {
  pathname = "/super-admin/events/e-1";
  params = { id: "e-1" };
  URL.createObjectURL = vi.fn(() => "blob:chosen") as never;
  URL.revokeObjectURL = vi.fn(() => {}) as never;
  uploadBrandImage.mockClear().mockResolvedValue({ ok: true } as never);
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
});
afterEach(() => {
  URL.createObjectURL = realCreate;
  URL.revokeObjectURL = realRevoke;
  cleanup();
});

function choose() {
  fireEvent.change(screen.getByLabelText("Logo"), {
    target: { files: [new File(["x"], "logo.png", { type: "image/png" })] },
  });
}

describe("LogoUpload", () => {
  /**
   * The upload runs on SUBMIT, not on pick: choosing an image and navigating
   * away must leave nothing behind — no object in the store, and no unclaimed
   * `uploads` row for the sweeper.
   */
  it("does not upload until the save is pressed", () => {
    render(<LogoUpload eventId="e-1" currentUrl={null} />);

    choose();

    expect(uploadBrandImage).not.toHaveBeenCalled();
  });

  it("uploads with a kind of logo, not banner", async () => {
    // An Admin's address, so an Admin's endpoint is the one asked.
    pathname = "/admin/event";
    params = {};
    render(<LogoUpload eventId="e-1" currentUrl={null} />);

    choose();
    fireEvent.click(screen.getByRole("button", { name: "Save logo" }));

    await waitFor(() => expect(uploadBrandImage).toHaveBeenCalled());
    const [, id, workspace, kind] = uploadBrandImage.mock.calls[0] as unknown[];
    expect(id).toBe("e-1");
    expect(workspace).toBe("admin");
    expect(kind).toBe("logo");
  });

  /** Nothing chosen is nothing to upload. */
  it("cannot be saved with no image chosen", () => {
    render(<LogoUpload eventId="e-1" currentUrl={null} />);

    const save = screen.getByRole("button", {
      name: "Save logo",
    }) as HTMLButtonElement;

    expect(save.disabled).toBe(true);
  });

  // Both outcomes are toasts (FR-016b, amended 2026-09-24): a failure toasts
  // "Logo not saved" with the API's own sentence as its description, and a
  // success toasts "Logo updated."
  it("reports a failed upload rather than claiming success", async () => {
    uploadBrandImage.mockResolvedValue({
      ok: false,
      error: "The image did not upload.",
    } as never);
    render(
      <>
        <LogoUpload eventId="e-1" currentUrl={null} />
        <Toaster />
      </>,
    );

    choose();
    fireEvent.click(screen.getByRole("button", { name: "Save logo" }));

    expect(await screen.findByText("Logo not saved")).toBeInTheDocument();
    expect(screen.getByText("The image did not upload.")).toBeInTheDocument();
    expect(screen.queryAllByText("Logo updated.").length).toBe(0);
  });

  it("shows the logo already set", () => {
    render(
      <LogoUpload eventId="e-1" currentUrl="https://cdn.example/logo.png" />,
    );

    expect((screen.getByRole("img") as HTMLImageElement).src).toContain(
      "https://cdn.example/logo.png",
    );
  });

  // Spec 033 FR-018: leaving it empty is a choice the organiser makes knowing
  // what shows instead — the platform's Manjo mark, on every surface the
  // guidance already lists.
  it("says what an event without a logo shows", () => {
    render(<LogoUpload eventId="e-1" currentUrl={null} />);

    expect(screen.getByText(/without a logo.*Manjo/i)).toBeInTheDocument();
  });
});
