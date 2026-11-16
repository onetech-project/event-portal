import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { stubGlobal } from "@/lib/test/globals";

import { Toaster } from "@/components/ui/sonner";
import { TermsDialog } from "./terms-dialog";
import { API_CODES } from "@/lib/api-client";
import {
  GENERAL_REFUSAL,
  THROTTLED,
  type RefusalMessage,
} from "@/lib/ticket/availability";
import type { SelectionLine } from "@/types/ticket/selection";

const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
}));

const EVENT_ID = "11111111-1111-1111-1111-111111111111";
const TERMS_ID = "22222222-2222-2222-2222-222222222222";
const TICKET_ID = "33333333-3333-3333-3333-333333333333";
const ORDER_ID = "ORD-20260805-A1B2C3D4";

const LINES: SelectionLine[] = [
  {
    kind: "ticket",
    id: TICKET_ID,
    name: "Day 1",
    unitPrice: "35000.00",
    quantity: 2,
  },
];

const TERMS_UPDATED_AT = "2026-08-01T00:00:00Z";

const TERMS = {
  id: TERMS_ID,
  content: "<ol><li>All ticket sales are final.</li></ol>",
  updated_at: TERMS_UPDATED_AT,
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * The API's own shape — still what a server action sees, since the server
 * wrapper is what unwraps it. Booking and the agreement are actions.
 */
function envelope(data: unknown, status = 200) {
  return jsonResponse({ code: 200000, message: "Success", data }, status);
}

/**
 * What the BROWSER sees from this application's own endpoints (frontend-architecture-refactor
 * FR-001). The terms are read through `/api/events/[slug]/terms`, whose handler
 * already unwrapped the envelope on the server.
 */
function unwrapped(data: unknown, status = 200) {
  return jsonResponse(data, status);
}

/**
 * The dialog's three calls, routed by URL. Overrides let a test fail one leg.
 */
function stubApi(overrides: { book?: Response; agreement?: Response } = {}) {
  const spy = vi.fn().mockImplementation((rawUrl: string | URL) => {
    const url = String(rawUrl);
    if (url.includes("/ticket/book")) {
      return Promise.resolve(
        overrides.book ??
          envelope(
            {
              order_id: ORDER_ID,
              status: "PENDING",
              total_amount: "70000.00",
              expires_at: "2026-08-05T11:00:00Z",
            },
            201,
          ),
      );
    }
    if (url.includes(`/ticket/terms-condition/${ORDER_ID}`)) {
      return Promise.resolve(overrides.agreement ?? envelope(null));
    }
    // GET /api/events/:slug/terms — this application's own endpoint.
    return Promise.resolve(unwrapped(TERMS));
  });
  stubGlobal("fetch", spy);
  return spy;
}

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = "TestQueryWrapper";
  return Wrapper;
}

/**
 * The dialog is controlled since spec 013 — it no longer owns a Buy Ticket
 * trigger, because the press now runs a server availability check first and
 * only a clean answer opens the gate.
 *
 * This harness stands in for that parent with the smallest thing that still
 * makes these tests mean what they meant: a button that opens it. The check
 * itself is SelectionSummary's job and is covered there; what is under test
 * here is everything the dialog does once open.
 */
function Harness({
  onAvailabilityRefusal = () => {},
}: {
  onAvailabilityRefusal?: (message: RefusalMessage) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Buy Ticket
      </button>
      <TermsDialog
        eventId={EVENT_ID}
        eventSlug="manjo-2026"
        eventName="Manjo Indonesia 2026"
        lines={LINES}
        open={open}
        onOpenChange={setOpen}
        onAvailabilityRefusal={onAvailabilityRefusal}
      />
      <Toaster />
    </>
  );
}

function setup(
  props: { onAvailabilityRefusal?: (message: RefusalMessage) => void } = {},
) {
  return render(<Harness {...props} />, { wrapper: wrapper() });
}

/** An error envelope as the API emits it: {code, message, data}, never a string code. */
function apiError(status: number, code: number, message: string) {
  return jsonResponse({ code, message, data: null }, status);
}

/**
 * Opens the dialog, ticks the agreement box, and presses Agree.
 *
 * It MUST tick the box. It used not to, and did not need to: under happy-dom
 * every element reports zero height, so the old FR-014d — "a document that
 * cannot scroll counts as already read" — fired the automatic tick the instant
 * the terms rendered. That was always a happy-dom artefact rather than a
 * behaviour, and these tests were quietly resting on it.
 *
 * FR-014d was REVERSED on 2026-08-26, and the artefact now points the other way:
 * the overflow precondition evaluates `0 > 0 + TOLERANCE` as false, so the
 * automatic tick never fires at this tier for ANY document, short or long. The
 * eleven tests using this helper failed the moment the guard landed — which is
 * the artefact finally being paid for rather than a regression.
 *
 * Ticking the box is what a guest does on a short document anyway (FR-045), so
 * the helper is now honest as well as working: no layout is involved and nothing
 * here depends on a measurement happy-dom cannot make.
 */
async function agree(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /buy ticket/i }));
  await screen.findByText(/all ticket sales are final/i);
  await user.click(screen.getByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: /^agree$/i }));
}

beforeEach(() => {
  vi.restoreAllMocks();
  push.mockClear();
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
});

/**
 * Spec 013 FR-013a, added by the 2026-08-19 amendment.
 *
 * Until then this file never failed the `book` leg at all — the only failure it
 * injected was the agreement call — so nothing anywhere observed what a guest
 * sees when booking refuses at Agree.
 */
describe("TermsDialog — booking refuses at Agree", () => {
  const AVAILABILITY: Array<[string, number, string]> = [
    [
      "a quota shortfall",
      API_CODES.insufficientQuota,
      "Only fewer than 2 ticket(s) remain.",
    ],
    [
      "a closed sale window",
      API_CODES.validation,
      'Ticket type "Day 1" is not currently on sale.',
    ],
    [
      "a ticket type that is gone",
      API_CODES.notFound,
      "Ticket type 33333 does not exist.",
    ],
  ];

  it.each(AVAILABILITY)(
    "closes and reports the general message upward for %s",
    async (_label, code, serverSentence) => {
      stubApi({ book: apiError(400, code, serverSentence) });
      const onAvailabilityRefusal = vi.fn();
      const user = userEvent.setup();
      setup({ onAvailabilityRefusal });

      await agree(user);

      await waitFor(() =>
        expect(onAvailabilityRefusal).toHaveBeenCalledWith(GENERAL_REFUSAL),
      );
      // FR-013a: out of the way, so the message lands on a page the guest can act on.
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      // FR-013: the server's sentence is a record, not copy.
      expect(document.body.textContent).not.toContain(serverSentence);
    },
  );

  it("leaves no ticked box, no Retry and no stale sentence for the next opening", async () => {
    // research.md D9: the reset only runs if the dialog closes through its OWN
    // handleOpenChange. A parent flipping `open` would skip it and leave all
    // three behind.
    stubApi({
      book: apiError(
        400,
        API_CODES.insufficientQuota,
        "Only fewer than 2 ticket(s) remain.",
      ),
    });
    const user = userEvent.setup();
    setup();

    await agree(user);
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    stubApi();
    await user.click(screen.getByRole("button", { name: /buy ticket/i }));
    await screen.findByText(/all ticket sales are final/i);

    // The ticked-box half of this assertion moved to the hook test: under
    // happy-dom the gate re-satisfies on reopen, so the box legitimately reads
    // checked here and asserting otherwise would be asserting the artefact.
    expect(
      screen.queryByRole("button", { name: /retry/i }),
    ).not.toBeInTheDocument();
    expect(
      document.querySelectorAll(
        '[data-sonner-toast]:not([data-removed="true"])',
      ),
    ).toHaveLength(0);
  });

  // The server sentence matters here: these codes carry no inventory figure, so
  // the dialog is free to show the server's own words, and does for anything it
  // has nothing better to say about.
  const NON_AVAILABILITY: Array<[string, number, number, string, RegExp]> = [
    [
      "absent terms",
      409,
      API_CODES.termsMissing,
      "This event has no Terms & Conditions to agree to yet.",
      /terms & conditions/i,
    ],
    [
      "a throttled booking",
      429,
      API_CODES.rateLimited,
      "rate limit exceeded",
      /too many attempts/i,
    ],
    ["an internal fault", 500, API_CODES.internal, "", /went wrong/i],
  ];

  it.each(NON_AVAILABILITY)(
    "keeps the dialog open and toasts the refusal for %s",
    async (_label, status, code, serverSentence, expected) => {
      stubApi({ book: apiError(status, code, serverSentence) });
      const onAvailabilityRefusal = vi.fn();
      const user = userEvent.setup();
      setup({ onAvailabilityRefusal });

      await agree(user);

      // FR-013a's converse: these are not an availability race, so the dialog
      // stays open and the refusal is toasted rather than reported upward
      // (spec 026 FR-016b, amended 2026-09-24).
      await waitFor(() => expect(document.body).toHaveTextContent(expected));
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(onAvailabilityRefusal).not.toHaveBeenCalled();
    },
  );

  it("words a throttled booking with the sentence the check also uses", async () => {
    // One condition, one story at both points (FR-012a).
    stubApi({
      book: apiError(429, API_CODES.rateLimited, "rate limit exceeded"),
    });
    const user = userEvent.setup();
    setup();

    await agree(user);

    expect(await screen.findByText(THROTTLED.body)).toBeInTheDocument();
    expect(screen.queryByText(/rate limit exceeded/i)).not.toBeInTheDocument();
  });
});

/**
 * Spec 026 FR-016b. A refusal whose sentences arrive as FIELD errors — which the
 * action carries without a message — used to leave the dialog offering Retry
 * and saying nothing, because it read the message alone. Nothing in this dialog
 * has an input to place them on, so they are its alert.
 */
describe("TermsDialog — the agreement refused with field errors", () => {
  it("toasts the field sentence", async () => {
    stubApi({
      agreement: jsonResponse(
        {
          code: API_CODES.validation,
          message: "Some fields are missing or invalid.",
          data: { event_terms_updated_at: "The terms version is required." },
        },
        400,
      ),
    });
    const user = userEvent.setup();
    setup();

    await agree(user);

    await waitFor(() =>
      expect(document.body).toHaveTextContent("The terms version is required."),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: /retry/i }),
    ).toBeInTheDocument();
  });
});
