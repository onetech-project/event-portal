import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";

const refresh = vi.hoisted(() => vi.fn());
const saveBrandColor = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  // EVERY hook, always. `mock.module` replaces the module for the whole test
  // PROCESS, and Bun shares one across files — so a mock exporting only what
  // its own file needs breaks every neighbour that imports the others. The
  // failure surfaces as "Export named 'useRouter' not found", far from the
  // file that caused it. `useParams` joined the list when the staff workspace
  // hooks started reading the route.
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/admin",
  useParams: () => ({}),
}));

vi.mock("@/services/admin/brand", () => ({
  saveBrandColor: (...args: unknown[]) => saveBrandColor(...args),
}));

const { BrandForm } = await import("./brand-form");

beforeEach(() => {
  refresh.mockReset();
  saveBrandColor.mockReset().mockResolvedValue({ status: "success" });
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

afterEach(cleanup);

describe("BrandForm", () => {
  it("stores a valid colour", async () => {
    const user = userEvent.setup();
    render(<BrandForm color={null} />);

    await user.type(screen.getByLabelText(/Primary colour/), "#1E88E5");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // The SURFACE is asserted alongside the colour (spec 027 FR-230). Without
    // it this passes whichever event the form happened to write — and the Super
    // Admin's copy of this form writes a different one.
    await waitFor(() =>
      expect(saveBrandColor).toHaveBeenCalledWith("#1E88E5", {
        workspace: "admin",
      }),
    );
  });

  /**
   * Clearing is an OPERATION, not an omission: empty means the design system's
   * own palette, the same path an unbranded workspace takes. So the form must
   * submit `null` rather than refuse, and the button has to say what it will do.
   */
  it("clears the colour rather than refusing an empty value", async () => {
    const user = userEvent.setup();
    render(<BrandForm color="#1E88E5" />);

    await user.clear(screen.getByLabelText(/Primary colour/));
    const button = screen.getByRole("button", {
      name: "Use the default palette",
    });
    await user.click(button);

    await waitFor(() =>
      expect(saveBrandColor).toHaveBeenCalledWith(null, {
        workspace: "admin",
      }),
    );
  });

  it("refuses a malformed colour before submitting", async () => {
    const user = userEvent.setup();
    render(<BrandForm color={null} />);

    await user.type(screen.getByLabelText(/Primary colour/), "red");

    expect(screen.getByText(/#RRGGBB/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(saveBrandColor).not.toHaveBeenCalled();
  });

  it("accepts the eight-digit form", async () => {
    const user = userEvent.setup();
    render(<BrandForm color={null} />);

    await user.type(screen.getByLabelText(/Primary colour/), "#1E88E5CC");

    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  /**
   * The workspace wears the colour from a cookie written at sign-in, so an
   * admin who saves and sees nothing change would otherwise save again. The
   * screen names the bound instead of leaving them to discover it.
   */
  it("explains that their own workspace updates at next sign-in", async () => {
    const user = userEvent.setup();
    render(
      <>
        <BrandForm color={null} />
        <Toaster />
      </>,
    );

    await user.type(screen.getByLabelText(/Primary colour/), "#1E88E5");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // Success now toasts: `toast.success("Brand colour saved", { description })`.
    expect(await screen.findByText("Brand colour saved")).toBeInTheDocument();
    expect(
      await screen.findByText(/next time you sign in/),
    ).toBeInTheDocument();
  });

  it("reports the API's refusal against the field", async () => {
    const user = userEvent.setup();
    saveBrandColor.mockResolvedValue({
      status: "error",
      fieldErrors: {
        brandPrimaryColor: "Enter a colour as #RRGGBB or #RRGGBBAA.",
      },
    });
    render(<BrandForm color={null} />);

    await user.type(screen.getByLabelText(/Primary colour/), "#1E88E5");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Enter a colour as #RRGGBB or #RRGGBBAA."),
    ).toBeInTheDocument();
  });

  /**
   * FR-016b, amended 2026-09-24: a refusal under a name this form has no input
   * for is toasted rather than shown inline. No message on purpose — a field
   * map still arrives without one, and the sentence has to stand on its own.
   */
  it("toasts a field error under a name it does not render", async () => {
    const user = userEvent.setup();
    saveBrandColor.mockResolvedValue({
      status: "error",
      fieldErrors: { event_id: "That event no longer exists." },
    });
    render(
      <>
        <BrandForm color={null} />
        <Toaster />
      </>,
    );

    await user.type(screen.getByLabelText(/Primary colour/), "#1E88E5");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("That event no longer exists."),
    ).toBeInTheDocument();
  });
});
