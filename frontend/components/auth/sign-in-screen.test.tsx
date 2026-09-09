import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("next/navigation", () => ({
  useRouter: () => ({ replace: mock() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/tenant/login",
}));

const { SignInScreen } = await import("./sign-in-screen");

afterEach(cleanup);

describe("SignInScreen", () => {
  /**
   * The one thing that differs between the five sign-in routes. Each names the
   * role it admits, which is the whole reason there are five rather than one
   * generic page — a page that does not know which role is about to sign in
   * cannot say "your game master".
   */
  it("carries the subtitle its route supplies", async () => {
    render(
      <SignInScreen subtitle="Please log in to access your game master" />,
    );

    expect(
      await screen.findByText("Please log in to access your game master"),
    ).toBeInTheDocument();
    expect(screen.getByText("Welcome Back!")).toBeInTheDocument();
  });

  it("owns the main landmark, since it renders outside every workspace shell", () => {
    render(
      <SignInScreen subtitle="Please log in to access the administrative dashboard" />,
    );

    expect(screen.getByRole("main")).toBeInTheDocument();
  });
});
