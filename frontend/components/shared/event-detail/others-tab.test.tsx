import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The tab forwards no surface any more (spec 030 FR-029): each form reads it
// from the ADDRESS. So the address is what a test sets, and the stubs below
// read it exactly as the real forms do.
let pathname = "/super-admin/events/e-1";
let params: Record<string, string> = { id: "e-1" };
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useParams: () => params,
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));

// Imported HERE rather than at the top: the stubs below call it, and it must
// resolve `next/navigation` to the stub above.
const { useStaffEventSurface } = await import("@/hooks/useStaffEventSurface");

vi.mock("@/components/admin/settings/brand-form", () => ({
  BrandForm: () => (
    <form aria-label="brand form">
      <span>brand:{useStaffEventSurface().workspace}</span>
      <button type="submit">Save colour</button>
    </form>
  ),
}));
vi.mock("@/components/shared/event-detail/prefix-form", () => ({
  PrefixForm: () => (
    <form aria-label="prefix form">
      <span>prefix:{useStaffEventSurface().workspace}</span>
      <button type="submit">Save prefix</button>
    </form>
  ),
}));
vi.mock("@/components/shared/event-detail/logo-upload", () => ({
  LogoUpload: ({ currentUrl }: { currentUrl: string | null }) => (
    <div>
      <span>logo:{currentUrl ?? "none"}</span>
      <button type="button">Save logo</button>
    </div>
  ),
}));

const { OthersTab } = await import("./others-tab");

afterEach(cleanup);

function renderTab(workspace: "admin" | "super-admin" = "super-admin") {
  // An Admin's screens are under `/admin`; a Super Admin's name the event in
  // the URL. That difference IS the surface now.
  pathname = workspace === "admin" ? "/admin/event" : "/super-admin/events/e-1";
  params = workspace === "admin" ? {} : { id: "e-1" };
  return render(
    <OthersTab
      eventId="e-1"
      color="#ff0000"
      logoUrl="https://cdn.example/logo.png"
      prefix="JZZ"
    />,
  );
}

describe("OthersTab", () => {
  /** FR-253: one tab, three sections, each under its own heading. */
  it("carries the colour, the logo and the prefix", () => {
    renderTab();

    expect(screen.getByText("Brand colour")).toBeInTheDocument();
    expect(screen.getByText("Logo")).toBeInTheDocument();
    expect(screen.getByText("Visitor prefix")).toBeInTheDocument();
    expect(
      screen.getByText("logo:https://cdn.example/logo.png"),
    ).toBeInTheDocument();
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * THREE SAVES, NOT ONE (trap 7).
   *
   * Combining three tabs did not combine three writes. If these ever became one
   * form with one submit, an operator changing the colour would silently also
   * write the prefix — so the count of submit controls IS the assertion.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("gives each section its own save", () => {
    renderTab();

    expect(screen.getByRole("button", { name: "Save colour" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Save logo" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Save prefix" })).toBeDefined();
    // And they are not one form wrapping the lot.
    expect(screen.getAllByRole("form").length).toBe(2);
  });

  /**
   * An Admin's surface carries NO event id — the event comes from the session,
   * which is what keeps another event's identity unaddressable from that
   * workspace (FR-245). It is read from the address, not passed down.
   */
  it("passes the Admin's session-scoped surface to both forms", () => {
    renderTab("admin");

    expect(screen.getByText("brand:admin")).toBeInTheDocument();
    expect(screen.getByText("prefix:admin")).toBeInTheDocument();
  });

  it("passes the Super Admin's by-id surface to both forms", () => {
    renderTab("super-admin");

    expect(screen.getByText("brand:super-admin")).toBeInTheDocument();
    expect(screen.getByText("prefix:super-admin")).toBeInTheDocument();
  });
});
