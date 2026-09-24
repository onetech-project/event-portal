import { beforeEach, describe, expect, it, vi } from "vitest";

const error = vi.hoisted(() =>
  vi.fn<(...args: unknown[]) => string>(() => "toast-id"),
);

vi.mock("sonner", () => ({ toast: { error } }));

const { toastRefusal } = await import("./toast-refusal");

describe("toastRefusal", () => {
  beforeEach(() => error.mockClear());

  it("says nothing when there is nothing to say", () => {
    expect(toastRefusal([])).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it("makes one sentence the whole toast", () => {
    expect(toastRefusal(["A name is required."])).toBe("toast-id");

    expect(error).toHaveBeenCalledWith("A name is required.", {
      id: undefined,
      description: undefined,
    });
  });

  // The order `splitFormErrors` returns: the refusal's message is the heading,
  // and the sentences no input showed explain it.
  it("titles the first sentence and describes the rest", () => {
    toastRefusal(
      [
        "Some fields are missing or invalid.",
        "Must fall within the event's own dates.",
        "The code is taken.",
      ],
      { id: "form-1" },
    );

    expect(error).toHaveBeenCalledWith("Some fields are missing or invalid.", {
      id: "form-1",
      description: "Must fall within the event's own dates. The code is taken.",
    });
  });

  // Naming what failed is the caller's to do; the refusal's sentences explain it.
  it("puts every sentence under a title the caller names", () => {
    toastRefusal(["The amount is too large.", "Try a smaller one."], {
      title: "Sale not recorded",
    });

    expect(error).toHaveBeenCalledWith("Sale not recorded", {
      id: undefined,
      description: "The amount is too large. Try a smaller one.",
    });
  });

  it("raises no titled toast with nothing to explain it", () => {
    expect(toastRefusal([], { title: "Sale not recorded" })).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });
});
