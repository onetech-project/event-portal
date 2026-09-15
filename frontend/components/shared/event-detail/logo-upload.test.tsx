import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));
const uploadBrandImage = mock(async (...args: unknown[]) => {
  void args;
  return { ok: true } as never;
});
mock.module("@/lib/event/upload-brand-asset", () => ({
  uploadBrandImage: (...args: unknown[]) => uploadBrandImage(...args),
  BRAND_UPLOAD_FAILED: "The image did not upload.",
}));

const { LogoUpload } = await import("./logo-upload");

const realCreate = URL.createObjectURL;
const realRevoke = URL.revokeObjectURL;
beforeEach(() => {
  URL.createObjectURL = mock(() => "blob:chosen") as never;
  URL.revokeObjectURL = mock(() => {}) as never;
  uploadBrandImage.mockClear().mockResolvedValue({ ok: true } as never);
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
    render(
      <LogoUpload eventId="e-1" workspace="super-admin" currentUrl={null} />,
    );

    choose();

    expect(uploadBrandImage).not.toHaveBeenCalled();
  });

  it("uploads with a kind of logo, not banner", async () => {
    render(<LogoUpload eventId="e-1" workspace="admin" currentUrl={null} />);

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
    render(
      <LogoUpload eventId="e-1" workspace="super-admin" currentUrl={null} />,
    );

    const save = screen.getByRole("button", {
      name: "Save logo",
    }) as HTMLButtonElement;

    expect(save.disabled).toBe(true);
  });

  it("reports a failed upload rather than claiming success", async () => {
    uploadBrandImage.mockResolvedValue({
      ok: false,
      error: "The image did not upload.",
    } as never);
    render(
      <LogoUpload eventId="e-1" workspace="super-admin" currentUrl={null} />,
    );

    choose();
    fireEvent.click(screen.getByRole("button", { name: "Save logo" }));

    await waitFor(() =>
      expect(screen.getByText("The image did not upload.")).toBeDefined(),
    );
    expect(screen.queryAllByText("Logo updated.").length).toBe(0);
  });

  it("shows the logo already set", () => {
    render(
      <LogoUpload
        eventId="e-1"
        workspace="super-admin"
        currentUrl="https://cdn.example/logo.png"
      />,
    );

    expect((screen.getByRole("img") as HTMLImageElement).src).toContain(
      "https://cdn.example/logo.png",
    );
  });
});
