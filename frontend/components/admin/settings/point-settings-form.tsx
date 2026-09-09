"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import {
  AWARD_PERIODS,
  PERIOD_LABELS,
  settingsProblems,
} from "@/schema/points/settings";
import { savePointSettings } from "@/services/admin/point-settings";
import type { AwardPeriod, PointSettings } from "@/types/points/admin";

/**
 * The event's point configuration (FR-065 to FR-074).
 *
 * ## These are GLOBALS, not defaults
 *
 * Since FR-070, a booth that overrides nothing follows these values and keeps
 * following them: a change here reaches every such booth on its next award. It
 * never re-evaluates an award already granted (FR-072) — every ledger entry
 * records the rule that produced it, precisely so the past cannot move.
 *
 * The screen says so, because "default" and "global" behave differently and an
 * admin editing this needs to know which one they are holding.
 */
export function PointSettingsForm({
  settings,
}: Readonly<{ settings: PointSettings }>) {
  const router = useRouter();
  const [stepAmount, setStepAmount] = useState(settings.step_amount);
  const [pointsPerStep, setPointsPerStep] = useState(settings.points_per_step);
  const [minTransactionAmount, setMin] = useState(
    settings.min_transaction_amount,
  );
  const [defaultBoothAward, setAward] = useState(settings.default_booth_award);
  const [unlimited, setUnlimited] = useState(
    settings.default_award_limit === null,
  );
  const [defaultAwardLimit, setLimit] = useState(
    settings.default_award_limit === null
      ? ""
      : String(settings.default_award_limit),
  );
  const [period, setPeriod] = useState<AwardPeriod>(
    settings.default_award_period,
  );
  const [usernamePrefix, setUsernamePrefix] = useState(
    settings.username_prefix,
  );

  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const local = settingsProblems({
    stepAmount,
    pointsPerStep,
    minTransactionAmount,
    defaultBoothAward,
    defaultAwardLimit,
    unlimited,
    usernamePrefix,
  });
  // The server's objection outranks the local one: it saw the submission, and
  // its message names the figure actually in force.
  const problem = (field: string) => serverErrors[field] ?? local[field];
  const ready = Object.keys(local).length === 0;

  const submit = () => {
    startTransition(async () => {
      setServerErrors({});
      setMessage(null);
      setSaved(false);

      const outcome = await savePointSettings({
        stepAmount,
        pointsPerStep,
        minTransactionAmount,
        defaultBoothAward,
        defaultAwardLimit: unlimited ? null : Number(defaultAwardLimit),
        defaultAwardPeriod: period,
        usernamePrefix,
      });

      if (outcome.status === "success") {
        setSaved(true);
        router.refresh();
        return;
      }
      if (outcome.fieldErrors) {
        setServerErrors(outcome.fieldErrors as Record<string, string>);
      }
      if (outcome.message) setMessage(outcome.message);
    });
  };

  return (
    <Card>
      <CardContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          aria-label="Point settings"
          className="space-y-4"
        >
          {message ? <StatusAlert>{message}</StatusAlert> : null}
          {saved ? (
            <StatusAlert tone="success">
              Saved. New awards follow these values; awards already granted are
              unchanged.
            </StatusAlert>
          ) : null}

          <Field
            label="Step amount"
            required
            error={problem("step_amount")}
            hint="Every this many rupiah earns the points below."
          >
            <Input
              value={stepAmount}
              onChange={(e) => setStepAmount(e.target.value)}
              inputMode="numeric"
            />
          </Field>

          <Field
            label="Points per step"
            required
            error={problem("points_per_step")}
            hint="May be zero, for an event that awards nothing on sales."
          >
            <Input
              value={pointsPerStep}
              onChange={(e) => setPointsPerStep(e.target.value)}
              inputMode="numeric"
            />
          </Field>

          <Field
            label="Minimum transaction"
            required
            error={problem("min_transaction_amount")}
            hint="Zero means no minimum."
          >
            <Input
              value={minTransactionAmount}
              onChange={(e) => setMin(e.target.value)}
              inputMode="numeric"
            />
          </Field>

          <div className="space-y-4 border-t pt-4">
            <p className="text-sm text-muted-foreground">
              Booths follow these unless they set their own.
            </p>

            <Field
              label="Booth award"
              required
              error={problem("default_booth_award")}
            >
              <Input
                value={defaultBoothAward}
                onChange={(e) => setAward(e.target.value)}
                inputMode="numeric"
              />
            </Field>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={unlimited}
                onChange={(e) => setUnlimited(e.target.checked)}
              />
              A ticket may be awarded any number of times
            </label>

            {unlimited ? null : (
              <Field
                label="Times per period"
                required
                error={problem("default_award_limit")}
              >
                <Input
                  value={defaultAwardLimit}
                  onChange={(e) => setLimit(e.target.value)}
                  inputMode="numeric"
                />
              </Field>
            )}

            <Field
              label="Resets"
              error={problem("default_award_period")}
              hint="Periods run to midnight in Jakarta."
            >
              <select
                value={period}
                onChange={(e) => setPeriod(e.target.value as AwardPeriod)}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                {AWARD_PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {PERIOD_LABELS[p]}
                  </option>
                ))}
              </select>
            </Field>

            {/*
              The visitor handle prefix (spec 027).

              A visitor has no name of their own — the ticket carries a holder
              name and an email, and the leaderboard needs something to show
              that is neither. Every attendee is stamped `{prefix}_{8 digits}`
              when their slot is created, so this decides what THIS event's
              visitors are called.

              It applies FORWARD, like every other setting on this screen:
              handles already stamped keep the prefix they were given, because
              a visitor who has seen their own handle should not find it
              renamed.
            */}
            <Field
              label="Visitor handle prefix"
              error={problem("username_prefix")}
              hint="Leave empty for “user”. Applies to visitors registered from now on."
            >
              <Input
                value={usernamePrefix}
                onChange={(e) => setUsernamePrefix(e.target.value)}
                placeholder="user"
                maxLength={20}
              />
            </Field>
          </div>

          <Button type="submit" disabled={pending || !ready}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
