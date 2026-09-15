"use client";

import { Activity } from "lucide-react";
import { type ReactNode } from "react";

import { UnitInput } from "@/components/admin/settings/unit-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { AWARD_PERIODS, PERIOD_LABELS } from "@/schema/points/settings";
import type { AwardPeriod } from "@/types/points/admin";

import { SettingsSection } from "@/components/admin/settings/settings-section";

/**
 * The first of Point Management's three cards (FR-217, FR-069, FR-071).
 *
 * Split out of `point-settings-form.tsx` when that file crossed the 500-line
 * rule. The seam is a whole CARD — the form owns the configuration, the dirty
 * tracking and the save; this owns how the event's booth defaults are entered.
 *
 * ## The limit switch reads "a limit APPLIES"
 *
 * Inverted on 2026-09-10 against design nodes 2350-2095 (on) and 2187-7107
 * (off), which draw both states. ON shows the number and the period on a second
 * line; OFF hides them and stores `null`. The stored mapping inverts with it, so
 * a switch wired the old way round renders plausibly while giving every
 * non-overriding booth the wrong allowance.
 */
export function ActivityBasePointsCard({
  form,
  patch,
  problem,
}: Readonly<{
  form: {
    defaultBoothAward: string;
    defaultAwardLimit: string;
    unlimited: boolean;
    defaultAwardPeriod: AwardPeriod;
  };
  patch: (next: {
    defaultBoothAward?: string;
    defaultAwardLimit?: string;
    unlimited?: boolean;
    defaultAwardPeriod?: AwardPeriod;
  }) => void;
  problem: (field: string) => string | undefined;
}>) {
  return (
    <SettingsSection
      icon={<Activity aria-hidden className="size-5" />}
      title="Activity Base Points"
      description="Define points for standard event interactions."
    >
      <SettingRow
        title="Standard Check-in (Global)"
        description="Default points awarded for scanning QR at standard booths."
        error={problem("default_booth_award")}
      >
        <UnitInput
          label="Standard check-in points"
          value={form.defaultBoothAward}
          onChange={(next) => patch({ defaultBoothAward: next })}
          unit="PTS"
          className="w-44"
        />
      </SettingRow>

      {/*
      TWO LINES WHEN THE SWITCH IS ON (nodes 2350-2095, 2187-7107): heading
      and description with the switch at the row's right edge, then the
      number and period beneath. All three used to share one cramped flex
      row, with the switch between the label it governs and what it reveals.
    */}
      <div className="rounded-lg border border-border p-4 bg-background">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-sm font-medium">
              Global Visit Limit &amp; Reset
            </h3>
            <p className="text-sm text-muted-foreground">
              Default maximum scans allowed per visitor before reset.
            </p>
          </div>

          {/*
          ON MEANS A LIMIT APPLIES (inverted 2026-09-10; it used to read "No
          limit" and hide the number while on). The stored mapping inverts
          with it: ON is a NUMBER, OFF is `null`. Wired the old way round it
          still renders plausibly while silently giving every non-overriding
          booth the wrong allowance — so the tests assert the mapping, not
          just the rendering.
        */}
          <Switch
            aria-label="Limit scans per visitor"
            checked={!form.unlimited}
            onCheckedChange={(next) => patch({ unlimited: !next })}
          />
        </div>

        {/*
        HIDDEN when the switch is off, not disabled. A greyed number reads as
        "in force but locked"; an absent one cannot be misread.
      */}
        {form.unlimited ? null : (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <UnitInput
              label="Visit limit"
              value={form.defaultAwardLimit}
              onChange={(next) => patch({ defaultAwardLimit: next })}
              unit="Visit"
              className="w-36"
            />
            <PeriodSelect
              value={form.defaultAwardPeriod}
              onChange={(next) => patch({ defaultAwardPeriod: next })}
            />
          </div>
        )}

        {problem("default_award_limit") ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {problem("default_award_limit")}
          </p>
        ) : null}
      </div>
    </SettingsSection>
  );
}

/**
 * One settings row: heading and description left, control right.
 *
 * The design draws every figure this way. The stacked label-over-input shape
 * this screen used to have put the explanation BELOW the box, which is after the
 * decision it was meant to inform.
 */
function SettingRow({
  title,
  description,
  error,
  children,
}: Readonly<{
  title: string;
  description: string;
  error?: string;
  children: ReactNode;
}>) {
  return (
    <div className="rounded-lg border border-border p-4 bg-background">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 max-w-md">
          <h3 className="text-sm font-medium">{title}</h3>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        <div>{children}</div>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The reset period, in the design system's Select (node 2082-4517). */
function PeriodSelect({
  value,
  onChange,
}: Readonly<{ value: AwardPeriod; onChange: (next: AwardPeriod) => void }>) {
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange((next ?? "LIFETIME") as AwardPeriod)}
    >
      <SelectTrigger
        aria-label="Resets"
        className="h-fit! py-3 w-52 bg-muted/40!"
      >
        {/*
          A RENDER CHILD, not a bare `<SelectValue />`. Base UI renders the raw
          VALUE by default, so without this the trigger would read "LIFETIME"
          rather than "Unlimited (no reset)".
        */}
        <SelectValue>{PERIOD_LABELS[value]}</SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {AWARD_PERIODS.map((period) => (
          <SelectItem key={period} value={period}>
            {PERIOD_LABELS[period]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
