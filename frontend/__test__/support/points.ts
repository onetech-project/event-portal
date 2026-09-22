/**
 * Arranging points and visitor state for spec 029's scenarios.
 *
 * Everything here goes through the REAL API, as `api.ts` and `staff.ts` do: a
 * visitor token is signed by the server, a story submission claims uploads the
 * server minted, and a points movement is what refreshes the ranking cache and
 * the live stream. Writing any of it with SQL would make the setup lie.
 */

import { expect, type Page } from "@playwright/test";

import { request } from "./api";
import { JPEG_64 } from "./images";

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
