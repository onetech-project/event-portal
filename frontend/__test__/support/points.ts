/**
 * Arranging points and visitor state for spec 029's scenarios.
 *
 * Everything here goes through the REAL API, as `api.ts` and `staff.ts` do: a
 * visitor token is signed by the server, a story submission claims uploads the
 * server minted, and a points movement is what refreshes the ranking cache and
 * the live stream. Writing any of it with SQL would make the setup lie.
 */

import { expect, type Page } from "@playwright/test";

import {
  createRegistrationEvent,
  currentTermsUpdatedAt,
  request,
  type SeededEvent,
} from "./api";
import { ticketCodesForEmail, waitFor } from "./db";
import { JPEG_64 } from "./images";
import { createEventAdmin, leaderboard, staffLogin } from "./staff";

/**
 * Moves a visitor's points through an admin adjustment and fails loudly if the
 * API refuses, so a scenario never proceeds on a board that was not arranged.
 */
export async function adjustPoints(
  adminToken: string,
  email: string,
  delta: string,
  reason = "Arranged by an acceptance scenario",
): Promise<void> {
  const { status, data } = await request("/admin/points/adjust", {
    method: "POST",
    token: adminToken,
    body: JSON.stringify({ email, delta, reason }),
  });
  if (status !== 201) {
    throw new Error(`adjust ${delta} for a visitor failed with ${status}: ${JSON.stringify(data)}`);
  }
}

/** A scored board: one event, `count` ticket holders, distinct descending totals. */
export type ScoredBoard = {
  event: SeededEvent;
  adminToken: string;
  /** Rank order: `emails[0]` holds the most points. */
  emails: string[];
  /** The registration ticket type, for scenarios that add a holder later. */
  registrationId: string;
};

/**
 * Registers `count` holders onto ONE event and gives each a distinct total.
 *
 * One event, because an adjustment is refused for an address holding no ticket
 * HERE (spec 028 FR-114). Adjusted rather than sold or awarded: the scenarios
 * using this are about the board, not the source, and an adjustment needs no
 * tills, booths or gate. Every point still moves through the real ledger —
 * which is what refreshes the ranking and wakes both streams.
 *
 * SHARED since the Super Admin's leaderboard (2026-09-23): it was a local of
 * `visitor-leaderboard.spec.ts`, and a third copy of forty lines is how three
 * fixtures end up arranging three subtly different boards.
 */
export async function scoredBoard(
  superToken: string,
  slug: string,
  count: number,
  totals: (index: number) => number = (index) => (count - index) * 100,
  options: { admittingNow?: boolean; spare?: number; name?: string } = {},
): Promise<ScoredBoard> {
  const { event, registration } = await createRegistrationEvent(superToken, {
    slug,
    name: options.name,
    // Spares beyond the scorers (one by default): a scenario that registers a
    // LATER holder — to see what prefix their handle is stamped with, or to
    // admit them — needs a slot left, and an exhausted quota answers "this
    // registration is not available", which reads as a broken fixture rather
    // than a spent one.
    registrationQuota: Math.max(count, 1) + (options.spare ?? 1),
    admittingNow: options.admittingNow,
  });
  const admin = await createEventAdmin(superToken, event.id);
  const adminToken = await staffLogin(admin.username, admin.password);
  const board = { event, adminToken, emails: [] as string[], registrationId: registration.id };

  for (let index = 0; index < count; index++) {
    const email = `player${index}-${slug}@example.com`;
    await registerHolder(board, `Player ${index}`, email);
    await adjustPoints(adminToken, email, String(totals(index)));
    board.emails.push(email);
  }

  return board;
}

/**
 * Registers one more holder onto a scored board's event and waits for the
 * ticket, returning its code — for a scenario that walks them through the gate,
 * or that needs one visitor holding tickets at TWO events.
 *
 * It waits for a NEW ticket, not for any. An address that already holds one
 * elsewhere would otherwise satisfy the wait before this event's ticket exists,
 * and the adjustment that follows is refused as "no ticket at this event" —
 * issuance runs off the request path.
 */
export async function registerHolder(
  board: Pick<ScoredBoard, "event" | "registrationId">,
  name: string,
  email: string,
): Promise<string> {
  const held = (await ticketCodesForEmail(email)).length;
  const registered = await request(`/ticket/register/${board.registrationId}`, {
    method: "POST",
    body: JSON.stringify({
      slug: board.event.slug,
      name,
      email,
      phone: "081234567890",
      dob: "1996-04-12",
      gender_id: 1,
      agreed: true,
      // The event's OWN token, not `new Date()`: see currentTermsUpdatedAt.
      event_terms_updated_at: await currentTermsUpdatedAt(board.event.slug),
    }),
  });
  expect(registered.status, JSON.stringify(registered.data)).toBe(201);
  // Newest first, so the one just issued leads the list.
  const [code] = await waitFor(
    () => ticketCodesForEmail(email),
    (codes) => codes.length > held,
    { what: `a ticket to be issued to ${email}` },
  );
  return code;
}

/**
 * Every visitor's display name, by email, as STAFF see it.
 *
 * The public board never carries an email, so the only way a scenario can say
 * "this name belongs to the 21st scorer" is to ask the admin board, which does.
 * The EVENT ADMIN's board, deliberately: it takes its event from the credential,
 * so it is an oracle that shares nothing with a Super Admin's path-scoped read.
 */
export async function usernamesByEmail(adminToken: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (let page = 1; ; page++) {
    const { status, data } = await leaderboard(adminToken, `?page=${page}&limit=10`);
    expect(status, JSON.stringify(data)).toBe(200);
    const rows = [
      ...(page === 1 ? ((data.podium ?? []) as Array<Record<string, unknown>>) : []),
      ...((data.standings ?? []) as Array<Record<string, unknown>>),
    ];
    for (const row of rows) names.set(String(row.email), String(row.username));
    if (page >= Number(data.total_pages ?? 1)) break;
  }
  return names;
}

/**
 * A visitor chooses their own display name, through the route the board's
 * rename uses — for a scenario whose subject is what staff DO to that name, not
 * how it was chosen.
 *
 * Unique per EVENT (`visitor_usernames_unique_per_event`), so one visitor may
 * carry the same name at two events, and that is what lets a scenario prove a
 * reset reached one of them and not the other.
 */
export async function chooseUsername(
  eventId: string,
  email: string,
  username: string,
): Promise<void> {
  const visitorToken = await visitorApiToken(eventId, email);
  const { status, data } = await request(
    `/leaderboard/${encodeURIComponent(eventId)}/visitor/username`,
    {
      method: "PUT",
      headers: { "X-Visitor-Token": visitorToken },
      body: JSON.stringify({ username }),
    },
  );
  if (status !== 200) {
    throw new Error(`${email} choosing "${username}" failed with ${status}: ${JSON.stringify(data)}`);
  }
}

/**
 * Identifies a visitor through the API and returns the token it minted.
 *
 * For scenarios that need the visitor's own view WITHOUT driving the dialog —
 * reading `/me`, or checking what a frame carries. The browser half is
 * `identifyVisitor` below, which is what the dialog's own scenarios use.
 */
export async function visitorApiToken(
  eventId: string,
  email: string,
): Promise<string> {
  const { status, data } = await request<{ token: string }>(
    `/leaderboard/${encodeURIComponent(eventId)}/visitor/identify`,
    { method: "POST", body: JSON.stringify({ email }) },
  );
  if (status !== 200) {
    throw new Error(`identifying ${email} failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data.token;
}

/**
 * Identifies a visitor the way a visitor does: "COME JOIN US!", the email, and
 * Continue — then waits for the chip that proves the board recognised them.
 *
 * It is NOT a sign-in and must not be described as one (Constitution Principle
 * XII): nothing here proves the person holds the address.
 */
export async function identifyVisitor(page: Page, email: string): Promise<void> {
  await page.getByRole("button", { name: "COME JOIN US!" }).click();
  await page.getByPlaceholder("name@email.com").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("YOUR TOTAL POINTS")).toBeVisible();
}


/**
 * Claims the story mission through the API: mints the three credentials,
 * uploads the bytes to each presigned POST, and submits.
 *
 * For ARRANGING — a spent daily allowance, a story already claimed — where
 * driving the browser three times over would cost a minute per scenario and
 * prove nothing the browser scenario does not already prove.
 *
 * It uploads for real rather than faking the ids: the submission re-checks that
 * each upload belongs to this visitor at this event, so a shortcut here would
 * arrange a state the product cannot actually reach.
 */
/**
 * Claims the story mission through the real API.
 *
 * The link DEFAULTS TO A FRESH ONE rather than to nothing (FR-045, tightened
 * 2026-09-22). It used to default to `""`, which the API accepted; it is
 * required now, and a shared default would be worse than none — one story may
 * be claimed once (FR-062), so two calls naming the same address would fail as
 * a duplicate in every scenario that arranges two submissions.
 */
export async function submitStoryViaApi(
  visitorToken: string,
  eventId: string,
  options: { link?: string } = {},
): Promise<void> {
  const minted = await request<{
    credentials: Array<{
      role: string;
      upload_id: string;
      url: string;
      fields: Record<string, string>;
    }>;
  }>(`/leaderboard/${eventId}/story/upload-credentials`, {
    method: "POST",
    headers: { "X-Visitor-Token": visitorToken },
    body: JSON.stringify({
      files: ["follow_event", "follow_platform", "story"].map((role) => ({
        role,
        content_type: "image/jpeg",
      })),
    }),
  });
  if (minted.status !== 200) {
    throw new Error(`minting story uploads failed with ${minted.status}: ${JSON.stringify(minted.data)}`);
  }

  for (const credential of minted.data.credentials) {
    const form = new FormData();
    // Every policy field BEFORE the file, exactly as the browser must: S3
    // ignores anything appended after it.
    for (const [field, value] of Object.entries(credential.fields)) {
      form.append(field, value);
    }
    // JPEG bytes, because that is what a browser uploads: it re-encodes before
    // asking for a credential (FR-076), and the credential pins the type.
    form.append(
      "file",
      new Blob([Buffer.from(JPEG_64, "base64")], { type: "image/jpeg" }),
      `${credential.role}.jpg`,
    );
    const uploaded = await fetch(credential.url, { method: "POST", body: form });
    if (!uploaded.ok) {
      throw new Error(`uploading ${credential.role} failed with ${uploaded.status}`);
    }
  }

  const submitted = await request(`/leaderboard/${eventId}/story`, {
    method: "POST",
    headers: { "X-Visitor-Token": visitorToken },
    body: JSON.stringify({
      story_link:
        options.link ?? `https://instagram.com/stories/uat/${crypto.randomUUID()}`,
      proofs: minted.data.credentials.map((credential) => ({
        role: credential.role,
        upload_id: credential.upload_id,
      })),
    }),
  });
  if (submitted.status !== 201) {
    throw new Error(`submitting the story failed with ${submitted.status}: ${JSON.stringify(submitted.data)}`);
  }
}
