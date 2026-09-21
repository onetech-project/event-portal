import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubGlobal } from "@/lib/test/globals";

import { API_CODES } from "@/lib/api-client";
import { THROTTLED } from "@/lib/ticket/availability";
import type { RegistrationPrereqs } from "@/types/ticket/registration";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/events/jive-2026/register/tt-1",
  useSearchParams: () => new URLSearchParams(),
}));

const submitRegistration = vi.fn();
vi.mock("@/services/ticket/register", () => ({
  submitRegistration: (...args: unknown[]) => submitRegistration(...args),
}));

const { RegistrationForm } = await import("./registration-form");

/**
 * What the free registration form does with a refused submission
 * (spec 026 FR-016b, FR-019b).
 *
 * The form places what it can on the five holder fields and shows everything
 * else in its own alert. Until 2026-09-17 it read the message alone, so a date
 * of birth the API refused — a field map with no message — reached the guest as
 * "Something went wrong" with nothing marked.
 */

const PREREQS: RegistrationPrereqs = {
  ticket_type_id: "tt-1",
  ticket_type_name: "Invitation",
  event: { id: "ev-1", name: "JIVE 2026", slug: "jive-2026" },
  event_terms_id: "terms-1",
  event_terms_updated_at: "2026-08-01T00:00:00Z",
  genders: [
    { id: 1, name: "FEMALE" },
    { id: 2, name: "MALE" },
  ],
};

function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <RegistrationForm slug="jive-2026" ticketId="tt-1" prereqs={PREREQS} />
    </QueryClientProvider>,
  );
}

/** Fills the holder, accepts the terms, reviews and confirms. */
async function submit() {
  const user = userEvent.setup();
  show();

  await user.type(screen.getByLabelText(/full name/i), "Ayu Lestari");
  await user.type(screen.getByLabelText(/email address/i), "ayu@example.com");
  await user.type(screen.getByLabelText(/phone number/i), "081234567890");
  await user.click(screen.getByRole("combobox", { name: "Gender" }));
  await user.click(await screen.findByRole("option", { name: "Female" }));
  await user.type(screen.getByLabelText(/date of birth/i), "15081995");

  // Ticking the form's box opens the document (FR-014a); ticking the dialog's
  // and agreeing is what records the acceptance.
  await user.click(screen.getByRole("checkbox"));
  const terms = await screen.findByRole("dialog");
  await within(terms).findByText(/all sales are final/i);
  await user.click(within(terms).getByRole("checkbox"));
  await user.click(within(terms).getByRole("button", { name: "Agree" }));

  await user.click(
    await screen.findByRole("button", { name: /confirm registration/i }),
  );
  await user.click(
    await screen.findByRole("button", { name: /confirm & submit/i }),
  );
}

const form = () =>
  screen.getByRole("form", { name: /invitation registration/i });

/** The form's own alert, as distinct from a field's. */
const formAlert = () =>
  within(form())
    .queryAllByRole("alert")
    .find((node) => node.closest("label") === null);

beforeEach(() => {
  push.mockReset();
  submitRegistration.mockReset();
  stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "terms-1",
          content: "<p>All sales are final.</p>",
          updated_at: "2026-08-01T00:00:00Z",
        }),
      ),
    ),
  );
});

afterEach(cleanup);

describe("RegistrationForm — a refused submission", () => {
  it("places a refused date of birth under the date of birth, and adds nothing", async () => {
    submitRegistration.mockResolvedValue({
      status: "error",
      code: API_CODES.validation,
      fieldErrors: { dob: "Date of birth cannot be in the future." },
    });

    await submit();

    const dob = screen.getByText("Date of birth").closest("label")!;
    expect(await within(dob).findByRole("alert")).toHaveTextContent(
      "Date of birth cannot be in the future.",
    );
    expect(formAlert()).toBeUndefined();
    expect(screen.queryByText(/something went wrong/i)).toBeNull();
  });

  it("shows a field error no holder field renders in the form's own alert", async () => {
    submitRegistration.mockResolvedValue({
      status: "error",
      code: API_CODES.validation,
      fieldErrors: {
        ticket_type_id: "This invitation is not open for registration.",
      },
    });

    await submit();

    await screen.findByText("This invitation is not open for registration.");
    expect(formAlert()).toHaveTextContent(
      "This invitation is not open for registration.",
    );
  });

  it("words a throttled submission with the one shared sentence", async () => {
    submitRegistration.mockResolvedValue({
      status: "error",
      code: API_CODES.rateLimited,
      message: "rate limit exceeded",
    });

    await submit();

    expect(await screen.findByText(THROTTLED.body)).toBeInTheDocument();
    expect(formAlert()).toHaveTextContent(THROTTLED.body);
  });
});
