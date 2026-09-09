import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const captured: Record<string, unknown> = {};
mock.module("next-themes", () => ({
  ThemeProvider: (props: Record<string, unknown>) => {
    Object.assign(captured, props);
    return <>{props.children as React.ReactNode}</>;
  },
}));

const { ThemeProvider } = await import("./theme-provider");

afterEach(cleanup);

describe("ThemeProvider", () => {
  /**
   * DARK is the default and the OS is not consulted.
   *
   * Every operator screen was designed dark and the acceptance suite asserts
   * that ground colour. Following the system setting would make the shipped
   * appearance depend on the machine it is opened on — the same run passing or
   * failing on a CI image's preference.
   */
  it("defaults to dark and ignores the operating system", () => {
    render(
      <ThemeProvider>
        <p>workspace</p>
      </ThemeProvider>,
    );

    expect(captured.defaultTheme).toBe("dark");
    expect(captured.enableSystem).toBe(false);
  });

  /**
   * `class`, because the design system's dark palette is `.dark` and the
   * Tailwind variant is `@custom-variant dark (&:is(.dark *))`. A `data-*`
   * attribute would set something no rule reads, and the switch would appear
   * to work while changing nothing.
   */
  it("drives the palette through the class the stylesheet actually reads", () => {
    render(
      <ThemeProvider>
        <p>workspace</p>
      </ThemeProvider>,
    );

    expect(captured.attribute).toBe("class");
  });

  it("renders the workspace beneath it", () => {
    render(
      <ThemeProvider>
        <p>workspace</p>
      </ThemeProvider>,
    );

    expect(screen.getByText("workspace")).toBeInTheDocument();
  });
});
