import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("@/services/auth/change-password", () => ({
  changePassword: mock().mockResolvedValue({ status: "success" }),
}));

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), push: mock(), replace: mock() }),
  usePathname: () => "/admin/profile",
  useSearchParams: () => new URLSearchParams(),
}));

const { PasswordSecurityCard } = await import("./password-security-card");

afterEach(cleanup);

describe("PasswordSecurityCard", () => {
  /**
   * ───────────────────────────────────────────────────────────────────────────
   * "NEVER CHANGED" IS A FACT, NOT A BLANK (FR-226).
   *
   * NULL means never changed SINCE ISSUE, not unknown: the account still holds
   * the password its creator generated and handed over (FR-043). That is
   * genuinely useful — it says the credential is still one two people know.
   *
   * `formatDate` would render "—" for null, which reads as missing data; and
   * filling it in from `created_at` would erase the signal while looking
   * tidier. Both were considered and both are wrong.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it("says a password has never been changed, rather than showing a dash", () => {
    render(<PasswordSecurityCard passwordChangedAt={null} />);

    expect(screen.getByText("Never changed")).toBeInTheDocument();
    expect(screen.queryByText("—")).toBeNull();
  });

  it("shows the date once there is one", () => {
    render(<PasswordSecurityCard passwordChangedAt="2025-08-16T04:12:00Z" />);

    expect(screen.getByText(/16 Aug 2025/)).toBeInTheDocument();
    expect(screen.queryByText("Never changed")).toBeNull();
  });

  /**
   * FR-225. The design draws "Change Password" as a row with a chevron, which
   * reads like navigation. It is NOT: the form opens in place and the row must
   * never navigate.
   */
  it("opens the form in place rather than linking away", async () => {
    const user = userEvent.setup();
    render(<PasswordSecurityCard passwordChangedAt={null} />);

    expect(screen.queryByRole("link", { name: /change password/i })).toBeNull();
    expect(screen.queryByLabelText(/Current password/)).toBeNull();

    await user.click(screen.getByRole("button", { name: /change password/i }));

    expect(
      await screen.findByLabelText(/Current password/),
    ).toBeInTheDocument();
  });

  // A chevron that stays put makes the row read as a link that failed.
  it("turns the chevron with the open state", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <PasswordSecurityCard passwordChangedAt={null} />,
    );

    const chevron = () => container.querySelector(".size-4.shrink-0.rotate-90");
    expect(chevron()).toBeNull();

    await user.click(screen.getByRole("button", { name: /change password/i }));

    expect(chevron()).not.toBeNull();
  });

  /**
   * There is nothing to reveal: the API stores a bcrypt hash and no surface in
   * this system can recover a password (FR-020). A reveal control here would
   * imply one exists.
   */
  it("offers no way to reveal the current password", () => {
    render(<PasswordSecurityCard passwordChangedAt={null} />);

    expect(screen.getByText("••••••••")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /show|reveal/i })).toBeNull();
  });
});
