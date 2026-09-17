import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import { FormErrorAlert } from "./form-error-alert";

describe("FormErrorAlert", () => {
  it("renders nothing when there is nothing to say", () => {
    const { container } = render(<FormErrorAlert errors={[]} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("renders one sentence as the alert's whole text", () => {
    render(<FormErrorAlert errors={["A name is required."]} />);

    expect(screen.getByRole("alert")).toHaveTextContent("A name is required.");
  });

  it("renders several sentences, each on its own line", () => {
    render(
      <FormErrorAlert
        errors={[
          "Some fields are missing or invalid.",
          "Must fall within the event's own dates.",
        ]}
      />,
    );

    const items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Some fields are missing or invalid.",
      "Must fall within the event's own dates.",
    ]);
  });
});
