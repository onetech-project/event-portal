/**
 * Arranging the staff, organisations and rules a spec-027 scenario needs.
 *
 * Everything here goes through the REAL API, for the reason `api.ts` gives and
 * one more that is specific to this feature: an account's password is issued by
 * the server and disclosed exactly once (FR-045). There is no way to write a
 * usable staff account with SQL — you would be inserting a hash you invented —
 * so arranging through the API is not a preference here, it is the only way to
 * end up with a credential that can actually sign in.
 */

import { config } from "./env";
import {
  createRegistrationEvent,
  currentTermsUpdatedAt,
  request,
  type SeededEvent,
} from "./api";
import { ticketCodesForEmail, waitFor } from "./db";

/** A staff account and the one-time password the server issued for it. */
export type StaffAccount = {
  id: string;
  username: string;
  password: string;
  roleName: string;
  /**
   * The name a ledger entry shows for this account.
   *
   * Distinct per account on purpose. The ledger attributes a movement by
   * DISPLAY NAME, so a fixture that gave every cashier the same one would let
   * an attribution assertion pass without proving anything.
   */
  displayName: string;
};

export type Organisation = {
  id: string;
  name: string;
  code: string;
};

/** Suffix that keeps usernames and codes unique across a parallel run. */
function unique(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

async function expect201<T>(
  what: string,
  result: Promise<{ status: number; data: unknown }>,
): Promise<T> {
  const { status, data } = await result;
  if (status !== 200 && status !== 201) {
    throw new Error(`${what} failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data as T;
}

type CreatedUser = {
  id: string;
  username: string;
  display_name: string;
  role_name: string;
  initial_password: string;
};

function asAccount(created: CreatedUser): StaffAccount {
  return {
    id: created.id,
    username: created.username,
    password: created.initial_password,
    roleName: created.role_name,
    displayName: created.display_name,
  };
}

/**
 * Signs a staff account in by USERNAME.
 *
 * Deliberately separate from `adminLogin`, which signs in the Super Admin by
 * email. `users` carries a CHECK enforcing exactly one identifier, so the two
 * are genuinely different credentials rather than two spellings of one — and a
 * helper that accepted either would hide the case where a role is given the
 * wrong kind.
 */
export async function staffLogin(
  username: string,
  password: string,
): Promise<string> {
  const { status, data } = await request<{ session_token: string }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  if (status !== 200) {
    throw new Error(
      `staff login for ${username} failed with ${status}: ${JSON.stringify(data)}`,
    );
  }
  return data.session_token;
}

/** Attempts a sign-in and reports the status rather than throwing. */
export async function staffLoginAttempt(
  username: string,
  password: string,
): Promise<number> {
  const { status } = await request("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  return status;
}

/** Creates an event Admin. Super Admin only (FR-042). */
export async function createEventAdmin(
  superAdminToken: string,
  eventID: string,
): Promise<StaffAccount> {
  const created = await expect201<CreatedUser>(
    "create admin",
    request("/super-admin/admins", {
      method: "POST",
      token: superAdminToken,
      body: JSON.stringify({
        username: unique("admin"),
        display_name: `Event Admin ${unique("").slice(1)}`,
        email: `${unique("admin")}@example.com`,
        event_id: eventID,
      }),
    }),
  );
  return asAccount(created);
}

/**
 * Creates a tenant on the acting Admin's own event.
 *
 * No event parameter, and that is the API's shape rather than an omission: the
 * event comes from the credential, which is what makes another event's
 * organisations unaddressable.
 */
export async function createTenant(
  adminToken: string,
  name = "Kopi Kita",
): Promise<Organisation> {
  return expect201<Organisation>(
    "create tenant",
    request("/admin/tenants", {
      method: "POST",
      token: adminToken,
      body: JSON.stringify({ name, code: unique("kopi"), is_active: true }),
    }),
  );
}

export async function createBooth(
  adminToken: string,
  options: {
    name?: string;
    awardOverride?: string;
    awardLimitMode?: "INHERIT" | "UNLIMITED" | "FIXED";
    awardLimit?: number;
    awardPeriod?: "LIFETIME" | "DAY" | "WEEK" | "MONTH";
  } = {},
): Promise<Organisation> {
  return expect201<Organisation>(
    "create booth",
    request("/admin/booths", {
      method: "POST",
      token: adminToken,
      body: JSON.stringify({
        name: options.name ?? "Ring Toss",
        code: unique("booth"),
        is_active: true,
        award_override: options.awardOverride ?? null,
        award_limit_mode: options.awardLimitMode ?? null,
        award_limit: options.awardLimit ?? null,
        award_period: options.awardPeriod ?? null,
      }),
    }),
  );
}

/*
  ─────────────────────────────────────────────────────────────────────────────
  THE THREE CREATES ARE NOW ONE (spec 027 FR-190, 2026-09-08).

  `POST /admin/users` takes the role and the scope together, which is the shape
  the create wizard has — a screen that picked a role and then chose between
  three URLs would put the routing in the browser, and the two event-scoped
  roles would have no scope segment to fill.

  THE OLD ROUTES ARE STILL LIVE, deliberately, and are retired in a LATER change
  (research decision 9). This helper arranges every operator in `booth-awards`,
  `tenant-pos`, `staff-rbac`, `event-admin` and `operator-scan`; AGENTS.md
  records what a broken staff fixture looks like from outside — ~18 failures
  across specs sharing nothing but a sign-in, each `401 Those sign-in details are
  incorrect` in ~250 ms, reading like a component regression rather than a
  missing account. With the old routes still answering you can bisect; without
  them you cannot.
  ─────────────────────────────────────────────────────────────────────────────
*/

/** Seeded role ids are a schema contract (SCHEMA.md section 16). */
const ROLE_TENANT = 1;
const ROLE_GAME_MASTER = 2;
const ROLE_GATE_KEEPER = 4;

async function createStaff(
  adminToken: string,
  label: string,
  roleID: number,
  scope: { tenant_id?: string; booth_id?: string } = {},
): Promise<StaffAccount> {
  const query = new URLSearchParams(scope as Record<string, string>).toString();
  const created = await expect201<CreatedUser>(
    `create ${label}`,
    request(`/admin/users${query ? `?${query}` : ""}`, {
      method: "POST",
      token: adminToken,
      body: JSON.stringify({
        username: unique(label),
        display_name: `${label} ${unique("").slice(1)}`,
        // `email`, not `contact_email`: migration 000033 merged the two address
        // columns into one, since only one of them was ever a credential.
        email: `${unique(label)}@example.com`,
        role_id: roleID,
      }),
    }),
  );
  return asAccount(created);
}

export async function createTenantUser(
  adminToken: string,
  tenantID: string,
): Promise<StaffAccount> {
  return createStaff(adminToken, "cashier", ROLE_TENANT, { tenant_id: tenantID });
}

export async function createBoothUser(
  adminToken: string,
  boothID: string,
): Promise<StaffAccount> {
  return createStaff(adminToken, "gm", ROLE_GAME_MASTER, { booth_id: boothID });
}

export async function createGateKeeper(
  adminToken: string,
): Promise<StaffAccount> {
  return createStaff(adminToken, "gate", ROLE_GATE_KEEPER);
}

/**
 * The event's point rules, as an Admin sets them.
 *
 * `stepAmount` and `pointsPerStep` are the MULTIPLY branch, and they are ALWAYS
 * sent — the API refuses a partial rule rather than merging it into what is
 * stored (FR-211), and the branch a scenario is not using is what a mode switch
 * would return to.
 *
 * `minTransactionAmount` WAS an option and is gone with the rule (FR-068,
 * withdrawn). It was removed rather than accepted and ignored: a helper that
 * takes a minimum and silently discards it is exactly how the next reader
 * concludes the floor still exists.
 */
export async function setPointSettings(
  adminToken: string,
  settings: {
    stepAmount: string;
    pointsPerStep: string;
    defaultBoothAward: string;
    defaultAwardLimit?: number | null;
    defaultAwardPeriod?: "LIFETIME" | "DAY" | "WEEK" | "MONTH";
    /** Which branch prices a sale. Defaults to MULTIPLY. */
    mode?: "MULTIPLY" | "CONDITIONS";
    /** The CONDITIONS rules. Operators are ASCII: `>`, `<`, `>=`, `<=`, `=`. */
    conditions?: { operator: string; amount: string; point: string }[];
    socialPointsPerUpload?: string;
    socialUploadLimit?: number;
  },
): Promise<void> {
  await expect201(
    "save point settings",
    request("/admin/point-settings", {
      method: "PUT",
      token: adminToken,
      body: JSON.stringify({
        tenant_rule: {
          mode: settings.mode ?? "MULTIPLY",
          multiply: {
            amount: settings.stepAmount,
            point: settings.pointsPerStep,
          },
          conditions: settings.conditions ?? [],
        },
        default_booth_award: settings.defaultBoothAward,
        default_award_limit: settings.defaultAwardLimit ?? null,
        default_award_period: settings.defaultAwardPeriod ?? "LIFETIME",
        social_points_per_upload: settings.socialPointsPerUpload ?? "10",
        social_upload_limit: settings.socialUploadLimit ?? 1,
      }),
    }),
  );
}

/** Records a sale as the signed-in cashier. Returns the raw result. */
export async function recordSale(
  cashierToken: string,
  ticketCode: string,
  amount: string,
): Promise<{ status: number; data: Record<string, unknown> }> {
  return request("/tenant/transaction", {
    method: "POST",
    token: cashierToken,
    body: JSON.stringify({ ticket_code: ticketCode, amount, proof_uploads: [] }),
  });
}

/** Resolves a ticket at the tenant scan surface. */
export async function tenantScan(
  cashierToken: string,
  ticketCode: string,
): Promise<{ status: number; data: Record<string, unknown> }> {
  return request(`/tenant/scan/${encodeURIComponent(ticketCode)}`, {
    token: cashierToken,
  });
}

/** Resolves a ticket at the booth scan surface. */
export async function boothScan(
  gmToken: string,
  ticketCode: string,
): Promise<{ status: number; data: Record<string, unknown> }> {
  return request(`/game-master/scan/${encodeURIComponent(ticketCode)}`, {
    token: gmToken,
  });
}

/** Grants the booth's award for a resolved ticket. */
export async function awardAtBooth(
  gmToken: string,
  ticketID: string,
): Promise<{ status: number; data: Record<string, unknown> }> {
  return request("/game-master/award", {
    method: "POST",
    token: gmToken,
    body: JSON.stringify({ ticket_id: ticketID }),
  });
}

/** Admits a ticket at the gate. */
export async function admitAtGate(
  gateToken: string,
  ticketCode: string,
): Promise<{ status: number; data: Record<string, unknown> }> {
  return request(`/gate-keeper/tickets/${encodeURIComponent(ticketCode)}/use`, {
    method: "POST",
    token: gateToken,
  });
}

/**
 * Walks a ticket through the gate, so the holder is INSIDE.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ARRANGED THROUGH THE REAL GATE, NEVER BY WRITING `tickets.status_id`.
 *
 * Spec 027 makes admission the precondition for earning anything, so nearly
 * every till and booth scenario now needs an admitted holder. A test that set
 * the column directly would be asserting against a state the product cannot
 * actually produce — and would keep passing after the gate stopped producing
 * it. It costs one gate keeper and one call to do it honestly.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function admitHolder(
  adminToken: string,
  ticketCode: string,
): Promise<void> {
  const keeper = await createGateKeeper(adminToken);
  const keeperToken = await staffLogin(keeper.username, keeper.password);
  const admitted = await admitAtGate(keeperToken, ticketCode);
  if (admitted.status !== 200) {
    throw new Error(
      `admitting ${ticketCode} failed with ${admitted.status}: ${JSON.stringify(admitted.data)}`,
    );
  }
}

/** The event's ledger, as the Admin reads it. */
export async function ledger(
  adminToken: string,
  query = "",
): Promise<{ status: number; data: Record<string, unknown> }> {
  return request(`/admin/ledger${query}`, { token: adminToken });
}

/**
 * Everyone on the board, podium and table together.
 *
 * The response splits them (FR-172): the top three are on the podium and the
 * table starts at #4. Most scenarios below care whether somebody is RANKED, not
 * which half of the screen shows them — and a test reading only `standings`
 * would report "not ranked" for the leader, which is the opposite of true.
 *
 * Scenarios that are specifically about the split read the two fields directly.
 */
export function boardRows(
  response: { data: Record<string, unknown> },
): Array<Record<string, unknown>> {
  const podium = (response.data.podium ?? []) as Array<Record<string, unknown>>;
  const table = (response.data.standings ?? []) as Array<Record<string, unknown>>;
  return [...podium, ...table];
}

/**
 * Sets the event's leaderboard window, as the Admin's "Set Event Time" does.
 *
 * `null` leaves that side unbounded. Since spec 028 FR-275 the window decides
 * whether a till or a booth may credit anything at all, not only what the
 * ranking counts — so a scenario that closes it is arranging a refusal.
 */
export async function setLeaderboardWindow(
  adminToken: string,
  from: string | null,
  to: string | null,
): Promise<void> {
  /*
    THE EVENT IS WIDENED TO SPAN THE WINDOW FIRST (clarified 2026-09-16).

    A duration must fall inside its event's own dates, and `createEvent`
    defaults to 30–31 days out while every window these specs set is relative to
    NOW. Without this the fixture asks for something that cannot exist — an
    event next month awarding points today — and the API refuses it.

    Through the real API, never the database: the same rule the suite follows
    everywhere else, and `PUT /admin/event` is the route an organiser would use.
    Widening only ever grows the span, so a ticket type already inside it stays
    inside it.
  */
  await widenEventToSpan(adminToken, from, to);

  const { status, data } = await request("/admin/leaderboard", {
    method: "PUT",
    token: adminToken,
    body: JSON.stringify({ from, to }),
  });
  if (status !== 200) {
    throw new Error(`setting the leaderboard window failed with ${status}: ${JSON.stringify(data)}`);
  }
}

/** Grows the admin's own event so a window falls inside it. A no-op if it does. */
async function widenEventToSpan(
  adminToken: string,
  from: string | null,
  to: string | null,
): Promise<void> {
  if (from === null && to === null) return;

  const current = await request("/admin/event", { token: adminToken });
  if (current.status !== 200) {
    throw new Error(`reading the event failed with ${current.status}: ${JSON.stringify(current.data)}`);
  }
  const event = current.data as Record<string, unknown> & {
    start_date: string;
    end_date: string;
  };

  /*
    EVERY BOUND THAT EXISTS HAS TO LAND INSIDE, which is why this works from the
    span of both rather than widening each side independently. `{from: +24h, to:
    null}` widened only the start under the first version — and a start after
    the event's END is outside it just as surely as one before its beginning, so
    the API refused a window this helper had just "fixed".

    A day of margin on each side, so a bound set to the same instant as an edge
    is comfortably inside rather than exactly on it.
  */
  const day = 24 * 60 * 60 * 1000;
  const start = new Date(event.start_date).getTime();
  const end = new Date(event.end_date).getTime();
  const asked = [from, to]
    .filter((value): value is string => value !== null)
    .map((value) => new Date(value).getTime());
  const wanted = {
    start: Math.min(start, Math.min(...asked) - day),
    end: Math.max(end, Math.max(...asked) + day),
  };
  if (wanted.start === start && wanted.end === end) return;

  const { status, data } = await request("/admin/event", {
    method: "PUT",
    token: adminToken,
    body: JSON.stringify({
      name: event.name,
      slug: event.slug,
      description: event.description ?? null,
      venue: event.venue,
      address: event.address,
      start_date: new Date(wanted.start).toISOString(),
      end_date: new Date(wanted.end).toISOString(),
      banner_url: event.banner_url ?? null,
      status: event.status,
      scale: event.scale ?? null,
    }),
  });
  if (status !== 200) {
    throw new Error(`widening the event failed with ${status}: ${JSON.stringify(data)}`);
  }
}

/** The event's leaderboard. `query` accepts a search or paging string. */
export async function leaderboard(
  adminToken: string,
  query = "",
): Promise<{ status: number; data: Record<string, unknown> }> {
  return request(`/admin/leaderboard${query}`, { token: adminToken });
}

/**
 * One event's leaderboard, NAMED IN THE PATH — the Super Admin's read.
 *
 * Not a variant of `leaderboard` above, and the difference is the point: an
 * Admin's event comes from their credential, a Super Admin's credential carries
 * none. A scenario checking that the path decides must not arrange or read
 * through the route whose event the credential decides.
 */
export async function eventLeaderboard(
  token: string,
  eventID: string,
  query = "",
): Promise<{ status: number; data: Record<string, unknown> }> {
  return request(
    `/super-admin/events/${encodeURIComponent(eventID)}/leaderboard${query}`,
    { token },
  );
}

/**
 * One booth's Activity tab: the awards it granted (spec 027 FR-188).
 *
 * These are ledger entries, one row per award, and an award that has been
 * reversed is ABSENT rather than flagged.
 */
export async function boothAwards(
  adminToken: string,
  boothID: string,
  query = "",
): Promise<{ status: number; data: Record<string, unknown> }> {
  return request(`/admin/booths/${boothID}/awards${query}`, {
    token: adminToken,
  });
}

/**
 * Removes one booth award (spec 027 FR-186).
 *
 * POST, not DELETE: the API appends a compensating adjustment naming the entry
 * it cancels. `entryID` is a LEDGER ENTRY id — a booth award has no row of its
 * own — and a second call is refused by a unique index, not by a prior read.
 */
export async function reverseBoothAward(
  adminToken: string,
  boothID: string,
  entryID: string,
): Promise<{ status: number; data: Record<string, unknown> }> {
  return request(`/admin/booths/${boothID}/awards/${entryID}/reverse`, {
    method: "POST",
    token: adminToken,
  });
}

/** Reactivates an organisation, the constructive half of the pair below. */
export async function reactivateOrganisation(
  adminToken: string,
  kind: "tenants" | "booths",
  id: string,
): Promise<{ status: number; data: unknown }> {
  return request(`/admin/${kind}/${id}`, {
    method: "PATCH",
    token: adminToken,
    body: JSON.stringify({ is_active: true }),
  });
}

/** Deactivates a user, as an Admin on their own event. */
export async function deactivateUser(
  adminToken: string,
  userID: string,
): Promise<{ status: number; data: unknown }> {
  return request(`/admin/users/${userID}/deactivate`, {
    method: "PATCH",
    token: adminToken,
    body: JSON.stringify({ is_active: false }),
  });
}

/**
 * Deactivates a user as a SUPER ADMIN, from anywhere (FR-043).
 *
 * A different route from the one above, and deliberately: an event Admin is
 * deactivated by a Super Admin and nobody else, so `/admin/users/:id/deactivate`
 * answers 403 for one. Both exist because the two are different capabilities
 * rather than the same one behind two paths.
 */
export async function deactivateUserAnywhere(
  superToken: string,
  userID: string,
): Promise<{ status: number; data: unknown }> {
  return request(`/super-admin/users/${userID}/deactivate`, {
    method: "PATCH",
    token: superToken,
    body: JSON.stringify({ is_active: false }),
  });
}

/** Deactivates an organisation. */
export async function deactivateOrganisation(
  adminToken: string,
  kind: "tenants" | "booths",
  id: string,
): Promise<{ status: number; data: unknown }> {
  return request(`/admin/${kind}/${id}`, {
    method: "PATCH",
    token: adminToken,
    body: JSON.stringify({ is_active: false }),
  });
}

/** A workspace's sign-in screen. One per workspace, each naming the role. */
export function loginPath(workspace: string): string {
  return `${config.frontendURL}${workspace}/login`;
}

/**
 * Signs a staff account in through the browser and waits for its workspace.
 *
 * `at` is the login screen to use. Which one barely matters — the path grants
 * nothing and the API decides where they land — but using the matching one is
 * what a real operator does, and a scenario that signed a cashier in at the
 * Super Admin's screen would be testing something nobody does.
 *
 * The sign-in screen itself never counts as landing. `/\/gate-keeper/` matches
 * `/gate-keeper/login` too — the page this starts on — so the wait used to
 * resolve before the credentials had even been answered, and every gate
 * scenario went on to race a sign-in still in flight (measured 2026-09-15: back
 * from here ~100 ms before the sign-in POST returned).
 */
export async function signInAs(
  page: import("@playwright/test").Page,
  account: StaffAccount,
  at: string,
  landsOn: RegExp,
): Promise<void> {
  const signInScreen = `${at}/login`;
  await page.goto(signInScreen);
  const form = page.getByRole("form", { name: /sign in/i });
  await form.getByLabel(/username/i).fill(account.username);
  // EXACT, not /password/i: the eye button beside the field is named "Show
  // password", and Playwright's getByLabel matches aria-label too — a pattern
  // would find both and fail every sign-in (spec 028 FR-276, research Decision 38).
  await form.getByLabel("Password", { exact: true }).fill(account.password);
  await form.getByRole("button", { name: /get started/i }).click();
  await page.waitForURL(
    (url) => url.pathname !== signInScreen && landsOn.test(url.href),
    { timeout: 30_000 },
  );
}


/**
 * An event that is admitting NOW, plus one issued ticket on it.
 *
 * Free registration rather than the guest purchase journey, and the difference
 * is minutes per scenario: registration is one API call, while a purchase means
 * driving a browser through selection, holder forms, QRIS and a settlement
 * webhook. Every scenario in the points and gate specs needs a ticket and none
 * of them is testing how it was bought.
 *
 * `admittingNow` matters for the gate: a ticket outside its admission window is
 * refused for THAT reason, and a scenario about a second scan would then be
 * passing for the wrong one.
 *
 * `admittingNow: false` is the exception, for the one scenario whose SUBJECT is
 * that refusal (spec 028 FR-151, 2026-09-14): the event takes the standard
 * +30d/+31d span, so the issued ticket's admission window has not opened yet.
 * Arranged this way rather than by moving an issued ticket's window, because a
 * window must sit inside its event's dates (spec 015 FR-005) and the admitting
 * event ends in eight hours — there is no "tomorrow" inside it to move to.
 */
export async function eventWithIssuedTicket(
  superAdminToken: string,
  slug: string,
  holderEmail = `holder-${Math.random().toString(36).slice(2, 8)}@example.com`,
  { admittingNow = true }: { admittingNow?: boolean } = {},
): Promise<{ event: SeededEvent; ticketCode: string; holderEmail: string }> {
  const { event, registration } = await createRegistrationEvent(superAdminToken, {
    slug,
    admittingNow,
  });

  const { status, data } = await request(`/ticket/register/${registration.id}`, {
    method: "POST",
    body: JSON.stringify({
      slug: event.slug,
      name: "Budi Santoso",
      email: holderEmail,
      phone: "081234567890",
      dob: "1996-04-12",
      gender_id: 1,
      agreed: true,
      // The event's OWN token, not `new Date()`: see currentTermsUpdatedAt.
      event_terms_updated_at: await currentTermsUpdatedAt(event.slug),
    }),
  });
  if (status !== 200 && status !== 201) {
    throw new Error(`register failed with ${status}: ${JSON.stringify(data)}`);
  }

  // Issuance runs OFF the request path — the registration handler answers as
  // soon as the order commits and generates tickets in a goroutine, mirroring
  // the webhook's fulfilment. So this waits rather than reading immediately.
  const [ticketCode] = await waitFor(
    () => ticketCodesForEmail(holderEmail),
    (codes) => codes.length >= 1,
    { what: `a ticket to be issued to ${holderEmail}` },
  );

  return { event, ticketCode, holderEmail };
}
