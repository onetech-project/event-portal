import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal } from "@/lib/test/globals";

import RegistrationPage from "./page";
import { RegistrationForm } from "@/components/visitor/order/registration-form";
import type { RegistrationPrereqs } from "@/types/ticket/registration";

const push = mock();
const refresh = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({ push, refresh, replace: mock() }),
}));

// Submitting is a server action now (spec 018 FR-014). These tests assert what
// the form SENDS and what it does with the answer; what the action does with the
// payload is its own test's business.
const submitRegistration = mock<
  typeof import("@/services/ticket/register").submitRegistration
>(async () => ({ status: "success" as const }));

mock.module("@/services/ticket/register", () => ({ submitRegistration }));

const SLUG = "jazz-night-2026";
const TICKET_ID = "33333333-3333-3333-3333-333333333333";
const TERMS_UPDATED_AT = "2026-08-01T00:00:00Z";

const PREREQS: RegistrationPrereqs = {
  ticket_type_id: TICKET_ID,
  ticket_type_name: "Invitation Access",
  event: {
    id: "11111111-1111-1111-1111-111111111111",
    name: "Jazz Night 2026",
    slug: SLUG,
  },
  event_terms_id: "22222222-2222-2222-2222-222222222222",
  event_terms_updated_at: TERMS_UPDATED_AT,
  genders: [
    { id: 2, name: "MALE" },
    { id: 1, name: "FEMALE" },
  ],
};

const TERMS = {
  id: "22222222-2222-2222-2222-222222222222",
  content: "<ol><li>Wristbands are non-transferable.</li></ol>",
  updated_at: TERMS_UPDATED_AT,
};

function envelope(data: unknown, status = 200) {
  return new Response(
    JSON.stringify({ code: 200000, message: "Success", data }),
    {
      status,
      headers: { "Content-Type": "application/json" },
    },
  );
}

function failure(
  code: number,
  message: string,
  data: unknown = null,
  status = 400,
) {
  return new Response(JSON.stringify({ code, message, data }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * The only read the browser still makes: the Terms & Conditions document behind
 * the dialog. The prerequisites arrive as a prop and the submission is an action,
 * so neither is a request any more.
 */
function stubApi() {
  const spy = mock().mockImplementation((rawUrl: string | URL) => {
    const url = String(rawUrl);
    // This application's own endpoint, never the API's (spec 018 FR-001).
    if (url.includes("/api/events/") && url.includes("/terms")) {
      return Promise.resolve(envelope(TERMS));
    }
    throw new Error(`unstubbed fetch: ${url}`);
  });
  stubGlobal("fetch", spy);
  return spy;
}

function renderView(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

/**
 * Opens the Terms modal from the form's control, agrees inside it, and returns.
 *
 * The modal's checkbox MUST be ticked. It used not to be: under happy-dom every
 * element reports zero height, so the old FR-014d ("a document that cannot
 * scroll counts as already read") fired the automatic tick as the modal opened
 * and Agree was simply there. That was a happy-dom artefact rather than a
 * behaviour, and four tests here were resting on it.
 *
 * FR-014d was REVERSED on 2026-08-26 and the artefact inverted: the overflow
 * precondition reads `0 > 0 + TOLERANCE` = false, so nothing ticks itself at
 * this tier for any document. Ticking is what a guest does on a short document
 * anyway (FR-045), so this is now honest as well as working.
 *
 * Note the two checkboxes. The FORM's control opens the document and never
 * ticks (FR-014a, unchanged); the MODAL's is the agreement. Once the modal is
 * open a bare `getByRole("checkbox")` matches both and throws, so the second
 * click is scoped to the dialog.
 */
async function acceptTerms(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("checkbox"));
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("checkbox"));
  await user.click(
    await within(dialog).findByRole("button", { name: /^agree$/i }),
  );
}

async function fillValidForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/full name/i), "Halo Registrant");
  await user.type(screen.getByLabelText(/email address/i), "halo@example.com");
  await user.type(screen.getByLabelText(/phone number/i), "628125567820");
  await user.type(screen.getByLabelText(/date of birth/i), "12/04/1996");

  // Gender is the design-system Select: choosing means opening it and clicking
  // an option. The exact label matters — /male/i also matches "Female".
  await user.click(screen.getAllByRole("combobox")[0]);
  await user.click(await screen.findByRole("option", { name: "Male" }));
}

describe("RegistrationForm", () => {
  beforeEach(() => {
    mock.clearAllMocks();
  });

  // Anti-drift (clarified 2026-08-20). The holder fields are SHARED with the
  // booking flow; asserting the shared placeholder here means re-inlining a
  // field on this page fails rather than quietly diverging from the other
  // surface, which is what happened before they were extracted.
  it("renders the shared holder fields, not a copy of them", async () => {
    stubApi();
    renderView(
      <RegistrationForm slug={SLUG} ticketId={TICKET_ID} prereqs={PREREQS} />,
    );

    await screen.findByRole("form", { name: /invitation registration/i });

    expect(screen.getByLabelText(/phone number/i)).toHaveAttribute(
      "placeholder",
      "081234567890",
    );
    expect(screen.getByLabelText(/full name/i)).toHaveAttribute(
      "placeholder",
      "As written on ID card",
    );
  });

  it("shows no price, payment step or receipt anywhere (FR-015)", async () => {
    stubApi();
    renderView(
      <RegistrationForm slug={SLUG} ticketId={TICKET_ID} prereqs={PREREQS} />,
    );

    await screen.findByRole("form", { name: /invitation registration/i });

    expect(
      screen.queryByText(/\bRp\b|IDR|receipt|payment|total/i),
    ).not.toBeInTheDocument();
  });

  // The submit is gated on BOTH conditions, and the second is the one a guest can
  // satisfy by accident if the checkbox is an ordinary checkbox.
  it("keeps the submit disabled until the form is valid AND the terms are accepted", async () => {
    const user = userEvent.setup();
    stubApi();
    renderView(
      <RegistrationForm slug={SLUG} ticketId={TICKET_ID} prereqs={PREREQS} />,
    );

    await screen.findByRole("form", { name: /invitation registration/i });
    const submit = screen.getByRole("button", {
      name: /confirm registration/i,
    });
    expect(submit).toBeDisabled();

    await fillValidForm(user);
    await waitFor(() => expect(submit).toBeDisabled());

    await acceptTerms(user);

    await waitFor(() => expect(submit).toBeEnabled());
  });

  // FR-014a. Consent is the act of reading, so the control does not toggle — it
  // opens the document. If this regresses, a guest can agree to terms they were
  // never shown and the whole gate is decorative.
  it("opens the terms instead of ticking the box when the box is clicked", async () => {
    const user = userEvent.setup();
    stubApi();
    renderView(
      <RegistrationForm slug={SLUG} ticketId={TICKET_ID} prereqs={PREREQS} />,
    );

    await screen.findByRole("form", { name: /invitation registration/i });
    const box = screen.getByRole("checkbox");

    await user.click(box);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(box).not.toBeChecked();
  });

  // FR-043a. Reported from a screenshot: this dialog rendered a single small
  // right-aligned "Accept" where the booking dialog has an agreement checkbox and
  // two full-width actions — visibly a different dialog on the same product.
  //
  // The footer now lives in the shared shell, so it cannot diverge again. This
  // asserts the three things that were missing, which is what a reader comparing
  // the two screens would notice first.
  it("renders the same footer as the booking dialog", async () => {
    const user = userEvent.setup();
    stubApi();
    renderView(
      <RegistrationForm slug={SLUG} ticketId={TICKET_ID} prereqs={PREREQS} />,
    );

    await screen.findByRole("form", { name: /invitation registration/i });
    await user.click(screen.getByRole("checkbox"));

    const dialog = await screen.findByRole("dialog");

    expect(
      within(dialog).getByText(/i agree to terms & conditions/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/^cancel$/i)).toBeInTheDocument();

    // Agree is an aria-disabled <span> until the box is ticked, so it carries no
    // button role yet. Tick first: the subject here is that the footer HAS the
    // three controls, not when the third becomes actionable.
    await user.click(within(dialog).getByRole("checkbox"));
    expect(
      await within(dialog).findByRole("button", { name: /^agree$/i }),
    ).toBeInTheDocument();
    // And the old bare Accept is gone, not merely joined by the rest.
    expect(
      within(dialog).queryByRole("button", { name: /^accept$/i }),
    ).toBeNull();
  });

  it("shows back exactly what was typed before anything is recorded (FR-017)", async () => {
    const user = userEvent.setup();
    stubApi();
    renderView(
      <RegistrationForm slug={SLUG} ticketId={TICKET_ID} prereqs={PREREQS} />,
    );

    await screen.findByRole("form", { name: /invitation registration/i });
    await fillValidForm(user);
    await acceptTerms(user);
    await user.click(
      screen.getByRole("button", { name: /confirm registration/i }),
    );

    const review = await screen.findByRole("dialog");
    expect(review).toHaveTextContent("Halo Registrant");
    expect(review).toHaveTextContent("halo@example.com");
    expect(review).toHaveTextContent("628125567820");
    expect(review).toHaveTextContent("12/04/1996");

    // The review shows the ENTRIES and nothing else. The "Registration Info"
    // section that named the event and the ticket type was removed 2026-08-21
    // (Figma 764:659) and FR-017 amended to match, so asserting their absence is
    // what stops it being reinstated by accident.
    expect(review).not.toHaveTextContent("Jazz Night 2026");
    expect(review).not.toHaveTextContent("Invitation Access");

    expect(submitRegistration).not.toHaveBeenCalled();
  });

  it("surfaces a server refusal without claiming the registration succeeded", async () => {
    const user = userEvent.setup();
    stubApi();
    submitRegistration.mockResolvedValueOnce({
      status: "error",
      code: 400002,
      message: "There are no places left for this registration.",
    });
    renderView(
      <RegistrationForm slug={SLUG} ticketId={TICKET_ID} prereqs={PREREQS} />,
    );

    await screen.findByRole("form", { name: /invitation registration/i });
    await fillValidForm(user);
    await acceptTerms(user);
    await user.click(
      screen.getByRole("button", { name: /confirm registration/i }),
    );
    await user.click(
      await screen.findByRole("button", { name: /confirm & submit/i }),
    );

    expect(await screen.findByText(/no places left/i)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  // FR-011/FR-012: every reason the registration is unavailable arrives as ONE
  // refusal and renders as one sentence. A per-condition branch here would rebuild
  // the enumeration oracle the server deliberately collapsed.
  // FR-011/FR-012: every reason the registration is unavailable arrives as ONE
  // refusal and renders as one sentence. A per-condition branch here would rebuild
  // the enumeration oracle the server deliberately collapsed.
  //
  // Asserted against the PAGE rather than the form, because the read moved to the
  // server (spec 018 FR-023): there is no longer a form to render into an error
  // state — the form is never produced at all.
  it("renders one refusal panel for an unavailable registration", async () => {
    stubGlobal(
      "fetch",
      mock().mockResolvedValue(
        failure(404001, "This registration is not available.", null, 404),
      ),
    );

    renderView(
      await RegistrationPage({
        params: Promise.resolve({ slug: SLUG, ticketId: TICKET_ID }),
      }),
    );

    expect(screen.getByText(/registration unavailable/i)).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });
});
