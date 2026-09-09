"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { AwardPeriod, PointSettings } from "@/types/points/admin";

/**
 * The event's point configuration (FR-065 to FR-074).
 *
 * It applies FORWARD ONLY. Nothing here re-evaluates an award already granted,
 * and nothing could: every ledger entry records the rule that produced it
 * (FR-104), precisely so a change to this configuration cannot retroactively
 * alter what a past figure meant.
 *
 * Since FR-070 made the event setting an inherited GLOBAL rather than a copied
 * default, a change here DOES move what every non-overriding booth grants next.
 * That is forward application, not retroaction — and it is the point of the
 * screen.
 */
export type SettingsInput = {
  stepAmount: string;
  pointsPerStep: string;
  minTransactionAmount: string;
  defaultBoothAward: string;
  /** null is UNLIMITED — a real setting, not a missing one. */
  defaultAwardLimit: number | null;
  defaultAwardPeriod: AwardPeriod;
  /** Empty is valid and means the default, `user`. */
  usernamePrefix: string;
};

export type SettingsResult = ActionResult<SettingsInput> & {
  settings?: PointSettings;
};

export async function savePointSettings(
  input: SettingsInput,
): Promise<SettingsResult> {
  try {
    await requireAdminSession();
    const settings = await adminFetch<PointSettings>("/admin/point-settings", {
      method: "PUT",
      body: {
        step_amount: input.stepAmount,
        points_per_step: input.pointsPerStep,
        min_transaction_amount: input.minTransactionAmount,
        default_booth_award: input.defaultBoothAward,
        default_award_limit: input.defaultAwardLimit,
        default_award_period: input.defaultAwardPeriod,
        username_prefix: input.usernamePrefix,
      },
    });
    return { status: "success", settings };
  } catch (error) {
    // NO field-name mapping, deliberately — and this was a real bug before it
    // was removed. `actionFailure`'s map exists for forms whose inputs are named
    // in the interface's vocabulary; this screen keys everything by the API's
    // names, because its own client-side validator (`settingsProblems`) does
    // too. Mapping here filed the message under `stepAmount` while the form
    // looked up `step_amount`, so a named refusal rendered nowhere and the
    // submission looked like it had silently failed.
    return actionFailure<SettingsInput>(error);
  }
}
