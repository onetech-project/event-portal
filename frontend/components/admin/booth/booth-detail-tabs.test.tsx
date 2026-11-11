import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Page } from "@/types/common/paging";
import type { BoothAward, StaffRow } from "@/types/points/admin";

const replace = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace, push }),
  // Both tables below page on the SERVER, so the pager and the Activity search
  // box read the address (FR-174, FR-183). Mocking only `useRouter` throws
  // "Export named 'usePathname' not found" as an UNHANDLED error between test
  // files rather than a failure in this one, which is why it does not show up
  // in a `(fail)` grep.
  usePathname: () => "/admin/booths/b1",
  useSearchParams: () => new URLSearchParams(),
}));

const { BoothDetailTabs } = await import("./booth-detail-tabs");

afterEach(cleanup);

/** One page as the API serves it — the shape both tables take (FR-174). */
function page<T>(items: T[]): Page<T> {
  return {
    items,
    page: 1,
    limit: 20,
    total: items.length,
    total_pages: items.length > 0 ? 1 : 0,
  };
}

const awards = page<BoothAward>([
  {
    id: "l1",
    created_at: "2026-09-06T09:30:00Z",
    points: "25",
    email: "ada@example.com",
    username: "manjo_04812345",
  },
]);

const staff = page<StaffRow>([
  {
    id: "u1",
    username: "sari_771204",
    email: "sari@example.com",
    // FR-191 added these to the roster row. This table renders none of them,
    // but the type is shared with the user-management list.
    assignment: "Ring Toss",
    last_login_at: null,
    event_id: null,
    event_name: "",
    can_edit: true,
    can_delete: true,
    phone: "+60 12-345 6789",
    display_name: "Sari Wulandari",
    role_id: 2,
    role_name: "GAME_MASTER",
    is_active: true,
    tenant_id: null,
    booth_id: "b1",
  },
]);

function renderTabs() {
  return render(
    <BoothDetailTabs boothID="b1" query="" awards={awards} staff={staff} />,
  );
}

describe("BoothDetailTabs", () => {
  it("offers exactly two tabs, named Activity and Team & Access", async () => {
    /*
      THE NAMES ARE ASSERTED EXACTLY, and that is the point of this test.

      FR-188 strikes three pieces of the design's copy for naming the wrong
      organisation, and the tab strip is where a fourth would arrive most
      quietly — "Overview" copied over from the tenant page reads as plausible
      until someone notices this tab lists awards, not a summary. A substring
      match would accept it.
    */
    renderTabs();

    const tabs = await screen.findAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Activity",
      "Team & Access",
    ]);
    expect(screen.getByRole("tab", { name: "Activity" })).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "Team & Access" }),
    ).toBeInTheDocument();
  });

  it("opens on Activity", async () => {
    /*
      Activity is the tab an admin came for: the roster answers "who works
      here", which is stable, and the award list answers "what just happened",
      which is not. Asserted through the fixture's own row rather than through
      the trigger's state, because a tab marked selected over an empty panel is
      the failure this is guarding against.
    */
    renderTabs();

    expect(await screen.findByText("manjo_04812345")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Activity" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "Team & Access" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  it("switches to the team roster", async () => {
    renderTabs();

    await userEvent.click(screen.getByRole("tab", { name: "Team & Access" }));

    expect(await screen.findByText("Sari Wulandari")).toBeInTheDocument();
  });

  it("offers no staff control and no link to one on the roster (FR-182, FR-188)", async () => {
    /*
      VIEW ONLY, and every half of that is pinned here.

      No create, no password reset, no deactivate: those belong to the one
      screen that administers accounts. `StaffManager` carried all three and was
      deleted on 2026-09-07, so a change that swaps it back in has to fail here.

      And NO LINK — asserted as "no link that leaves this page", not as the
      absence of one particular href. The tenant page's earlier test checked
      that `/admin/tenants/:id/users` was still linked and went on passing after
      the route was deleted, because an href attribute is not a promise that
      anything answers it. `/admin/booths/[id]/users` is gone the same way
      (FR-188); the guarantee that survives is that this roster reaches nothing.

      The pager is the exception, and it has to be carved out by NAME rather
      than by counting: `DataTablePagination` draws real anchors — Previous,
      each page number, Next — because a page of a roster is an address (FR-174)
      and a middle-click on page two should open page two. Those three live
      inside its `Pagination` landmark, so anything OUTSIDE that landmark is a
      link this tab grew, which is the thing being refused.
    */
    renderTabs();
    await userEvent.click(screen.getByRole("tab", { name: "Team & Access" }));

    const panel = await screen.findByRole("tabpanel");
    expect(within(panel).getByText("Sari Wulandari")).toBeInTheDocument();

    for (const control of [
      /add/i,
      /create/i,
      /reset/i,
      /deactivate/i,
      /password/i,
    ]) {
      expect(within(panel).queryByRole("button", { name: control })).toBeNull();
    }
    const pager = within(panel).getByRole("navigation", { name: "Pagination" });
    const links = within(panel)
      .queryAllByRole("link")
      .filter((link) => !pager.contains(link));
    expect(links).toHaveLength(0);
  });

  it("keeps the open tab out of the address, deliberately", async () => {
    /*
      A RECORD OF AN ACCEPTED LIMITATION, not a wish.

      Which tab is open is `defaultValue` state, so the choice is neither
      shareable nor reload-stable — the component's own comment says so. This
      pins the shape that limitation has today: switching tabs navigates
      NOWHERE, which also means switching cannot disturb the `q`, `page` and
      `limit` parameters the two tables share. Move the tab into the URL and
      this fails, which is correct: that change has to be made deliberately,
      with the shared-parameter namespace above thought about again.
    */
    replace.mockClear();
    push.mockClear();
    renderTabs();

    await userEvent.click(screen.getByRole("tab", { name: "Team & Access" }));

    expect(replace).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});
