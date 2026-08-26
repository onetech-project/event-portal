import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SocialLinksCard } from "./social-links-form";
import { storeToken } from "@/lib/auth";

const EVENT_ID = "11111111-1111-1111-1111-111111111111";

// is_active MUST be present: the endpoint returns retired platforms too so the
// management screen can restore them, and this form filters them out. A fixture
// without the flag is filtered away entirely, and every test here then fails
// looking like the dropdown itself is broken.
const PLATFORMS = [
  { id: 1, name: "WhatsApp", icon: "brand:whatsapp", is_active: true },
  { id: 2, name: "Instagram", icon: "brand:instagram", is_active: true },
  { id: 9, name: "Other", icon: "lucide:link-2", is_active: true },
  // Retired: returned by the API, never offered for a new link (FR-005).
  { id: 8, name: "GitHub", icon: "brand:github", is_active: false },
];

function envelope(data: unknown, status = 200, code = 200000, message = "Success") {
  return new Response(JSON.stringify({ code, message, data }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Routes by path so a test only has to describe the responses it cares about.
 * `postResponse` is what each scenario varies.
 */
function stubApi(options: { links?: unknown[]; postResponse?: () => Response }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") {
        return options.postResponse?.() ?? envelope({}, 201);
      }
      if (url.includes("/admin/social-media")) return envelope(PLATFORMS);
      if (url.includes("/social-media")) return envelope(options.links ?? []);
      return envelope(null);
    }),
  );
}

function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/**
 * Drives the shared Select the way an admin does: open the trigger, click the
 * option. It is NOT a native <select>, so `selectOptions` does not apply.
 */
async function choosePlatform(name: string) {
  await userEvent.click(await screen.findByRole("combobox", { name: "Platform" }));
  await userEvent.click(await screen.findByRole("option", { name }));
}

beforeEach(() => {
  vi.unstubAllGlobals();
  // adminFetch throws a 401 without a stored session, so every request would
  // fail before reaching the fetch stub. Written through the real storeToken so
  // the entry shape stays correct if the storage format ever changes.
  storeToken("test-token", new Date(Date.now() + 3_600_000).toISOString());
});

describe("SocialLinksCard", () => {
  it("offers every platform from the master list", async () => {
    stubApi({});
    render(<SocialLinksCard eventId={EVENT_ID} />, { wrapper: Providers });

    await userEvent.click(await screen.findByRole("combobox", { name: "Platform" }));

    for (const name of ["WhatsApp", "Instagram", "Other"]) {
      expect(await screen.findByRole("option", { name })).toBeInTheDocument();
    }
  });

  // FR-005. The endpoint returns retired platforms so the management screen can
  // restore them; authoring must not offer one for a NEW link, while links
  // already saved against it keep rendering elsewhere.
  it("does not offer a retired platform", async () => {
    stubApi({});
    render(<SocialLinksCard eventId={EVENT_ID} />, { wrapper: Providers });

    await userEvent.click(await screen.findByRole("combobox", { name: "Platform" }));

    await screen.findByRole("option", { name: "Instagram" });
    expect(screen.queryByRole("option", { name: "GitHub" })).not.toBeInTheDocument();
  });

  // FR-016a / SC-008a. THE REGRESSION THIS TEST EXISTS FOR: the value bound to
  // the Select is the platform ID, because that is what the API takes and what
  // the uniqueness rule keys on — and Base UI's Select.Value renders the raw
  // value by default. Without the render function on SelectValue the trigger
  // reads "2" where the admin expects "Instagram", and every other assertion in
  // this file still passes.
  it("shows the platform NAME on the trigger, never the stored id", async () => {
    stubApi({});
    render(<SocialLinksCard eventId={EVENT_ID} />, { wrapper: Providers });

    const trigger = await screen.findByRole("combobox", { name: "Platform" });
    expect(trigger).toHaveTextContent(/choose a platform/i);

    await choosePlatform("Instagram");

    expect(trigger).toHaveTextContent("Instagram");
    expect(trigger).not.toHaveTextContent("2");
  });

  // FR-016a's icon clause. The mark must be DECORATIVE: it renders, but it must
  // not change what assistive technology announces, or every option's
  // accessible name would drift away from the platform name tests match on.
  it("shows each platform's icon without changing the accessible name", async () => {
    stubApi({});
    const { container } = render(<SocialLinksCard eventId={EVENT_ID} />, { wrapper: Providers });

    const trigger = await screen.findByRole("combobox", { name: "Platform" });
    await userEvent.click(trigger);

    // The option is still found by its bare platform name...
    const option = await screen.findByRole("option", { name: "Instagram" });
    // ...and it draws a glyph.
    expect(option.querySelector("svg")).toBeInTheDocument();

    await userEvent.click(option);

    expect(trigger).toHaveAccessibleName("Platform");
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  // FR-014's refusal has to reach the admin as something they can act on. The
  // component branches on the NUMERIC sub-code, not on message text, so this
  // also pins that 409008 is what the API actually sends.
  it("surfaces the duplicate-platform conflict in words the admin can act on", async () => {
    stubApi({
      postResponse: () =>
        envelope(null, 409, 409008, "This event already has a link for that platform."),
    });
    render(<SocialLinksCard eventId={EVENT_ID} />, { wrapper: Providers });

    await choosePlatform("Instagram");
    await userEvent.type(screen.getByLabelText("URL"), "https://instagram.com/dupe");
    await userEvent.click(screen.getByRole("button", { name: /add link/i }));

    expect(await screen.findByText(/already has a link for that platform/i)).toBeInTheDocument();
  });

  it("surfaces a malformed-URL refusal", async () => {
    stubApi({
      postResponse: () => envelope(null, 400, 400005, "The URL could not be parsed."),
    });
    render(<SocialLinksCard eventId={EVENT_ID} />, { wrapper: Providers });

    await choosePlatform("Instagram");
    await userEvent.type(screen.getByLabelText("URL"), "not-a-url");
    await userEvent.click(screen.getByRole("button", { name: /add link/i }));

    expect(await screen.findByText(/full web address/i)).toBeInTheDocument();
  });

  // The host warning is a paste-error catcher, NOT validation: it must never
  // block the save, because the API deliberately accepts a mismatch.
  it("warns about a mismatched host without blocking the save", async () => {
    stubApi({});
    render(<SocialLinksCard eventId={EVENT_ID} />, { wrapper: Providers });

    await choosePlatform("Instagram");
    await userEvent.type(screen.getByLabelText("URL"), "https://youtube.com/@someone");

    expect(await screen.findByText(/not a usual Instagram host/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /add link/i })).toBeEnabled();
  });

  it("shows the event's existing links", async () => {
    stubApi({
      links: [
        {
          id: "aaaa",
          platform_id: 2,
          platform_name: "Instagram",
          icon: "brand:instagram",
          url: "https://instagram.com/existing",
        },
      ],
    });
    render(<SocialLinksCard eventId={EVENT_ID} />, { wrapper: Providers });

    // The URL is the unique marker: "Instagram" also appears as a <option> in
    // the platform select, so a bare text query would match two nodes.
    expect(await screen.findByText("https://instagram.com/existing")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Instagram" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove Instagram" })).toBeInTheDocument();
  });
});
