"use client";

import { ArrowRight, Plus, Trash2 } from "lucide-react";

import { UnitInput } from "@/components/admin/settings/unit-input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  groupRupiah,
  OPERATOR_LABELS,
  TENANT_RULE_OPERATORS,
  ungroupRupiah,
} from "@/schema/points/settings";
import { cn } from "@/lib/utils";
import type {
  TenantRule,
  TenantRuleCondition,
  TenantRuleOperator,
} from "@/types/points/admin";

/**
 * The tenant rule's editor — whichever mode is in force (FR-212, FR-213).
 *
 * ONE export, two private editors below it. The split from
 * `point-settings-form.tsx` is by SUBJECT: that file owns the three cards, the
 * dirty tracking and the save; this one owns how a pricing rule is entered, and
 * they change for different reasons.
 *
 * ## Only the active mode is drawn, and the other is not lost
 *
 * The branch here decides what to RENDER, never what to keep. Both branches live
 * in one `TenantRule` value and both are sent on every save (FR-211), so
 * switching away and back returns what was there rather than a default.
 */
export function TenantRuleEditor({
  rule,
  problem,
  onChange,
}: Readonly<{
  rule: TenantRule;
  problem: (field: string) => string | undefined;
  onChange: (next: Partial<TenantRule>) => void;
}>) {
  return rule.mode === "MULTIPLY" ? (
    <MultiplyEditor rule={rule} problem={problem} onChange={onChange} />
  ) : (
    <ConditionsEditor rule={rule} problem={problem} onChange={onChange} />
  );
}

/**
 * `MULTIPLY`: ONE inline row (FR-212, node 2157-3818).
 *
 * `Rp [amount] → + [points] PTS` — the arrow between the two halves reads as
 * "buys", which is the whole rule in one line. It replaced two stacked fields
 * labelled "Every" and "Earns", which said the same thing in two places a
 * reader had to join up themselves.
 *
 * NO ROUNDING SENTENCE (2026-09-10). One briefly sat below this row, on the
 * reasoning that rounding down is the most surprising thing about the mode —
 * Rp19.999 against a Rp10.000 step earns one step's points, not one and a bit.
 * The design does not carry it and the design is the authority here, so it went.
 *
 * The RULE is unchanged and covered where it belongs: `PointsFor`'s Go table
 * test pins 15000/19999/20000, and the acceptance suite drives the same trio
 * through a real sale. What was dropped is an on-screen explanation, not a
 * behaviour.
 */
function MultiplyEditor({
  rule,
  problem,
  onChange,
}: Readonly<{
  rule: TenantRule;
  problem: (field: string) => string | undefined;
  onChange: (next: Partial<TenantRule>) => void;
}>) {
  const set = (next: Partial<TenantRule["multiply"]>) =>
    onChange({ multiply: { ...rule.multiply, ...next } });

  const amountProblem = problem("tenant_rule.multiply.amount");
  const pointProblem = problem("tenant_rule.multiply.point");

  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-3">
        <UnitInput
          label="Multiply amount"
          value={rule.multiply.amount}
          onChange={(next) => set({ amount: next })}
          prefix="Rp"
          className="w-full"
        />

        <ArrowRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground mx-auto"
        />

        <UnitInput
          label="Multiply points"
          value={rule.multiply.point}
          onChange={(next) => set({ point: next })}
          prefix="+"
          unit="PTS"
          className="w-full"
        />
      </div>

      {[amountProblem, pointProblem].filter(Boolean).map((error) => (
        <p key={error} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ))}
    </div>
  );
}

/**
 * `CONDITIONS`: a rule table, add and per-row delete (FR-213, FR-220).
 *
 * Presented as node `2157-3121` draws it — five columns, each rule its own
 * bordered card, the header standing above them whatever the rule set holds.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ## THE HEADER IS ALWAYS THERE, INCLUDING WHEN THERE ARE NO RULES
 *
 * It used to be REPLACED by the empty explanation, which read as a table that
 * had failed to load. Now the header stands and the explanation sits beneath
 * it, so an empty rule set reads as what it is: a valid configuration in which
 * every sale earns nothing (FR-214).
 *
 * ## ONE LAYOUT AT EVERY WIDTH, AND IT SCROLLS
 *
 * The fixed columns need ~620px before the value field is given anything, so
 * below that the whole grid scrolls sideways rather than wrapping. Wrapping
 * would leave column headings sitting above the wrong controls — silently,
 * which is worse than a scrollbar, because nothing signals it happened. The
 * header shares the row grid and the same `min-w`, so the two cannot drift.
 *
 * ## The columns are labelled ONCE
 *
 * Each control still carries an `aria-label` naming its row. Repeating a
 * visible label per row would be four words of noise on every line; leaving the
 * controls unlabelled would make the table unusable with a screen reader, where
 * the header is not adjacent.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/**
 * Operator, transaction value, the arrow, reward points, delete.
 *
 * SHARED BY THE HEADER AND EVERY ROW — one constant rather than two matching
 * class strings, because the whole point of the header is that it sits above
 * the controls it names, and two copies of a grid template is exactly how that
 * stops being true.
 */
const RULE_GRID =
  "grid grid-cols-[200px_minmax(9rem,1fr)_32px_140px_40px] items-center gap-4";

/** What the operator trigger SHOWS: the glyph, then the words. */
function operatorTrigger(value: string | null) {
  // The fallback is `>` because the control is never actually unset — every
  // condition carries an operator and Add Rule seeds one. A null only reaches
  // here while the primitive is settling.
  const { glyph, label } =
    OPERATOR_LABELS[(value ?? ">") as TenantRuleOperator];
  return (
    <span className="flex items-center gap-2">
      <span className="w-3 text-center font-mono text-muted-foreground">
        {glyph}
      </span>
      <span>{label}</span>
    </span>
  );
}

function ConditionsEditor({
  rule,
  problem,
  onChange,
}: Readonly<{
  rule: TenantRule;
  problem: (field: string) => string | undefined;
  onChange: (next: Partial<TenantRule>) => void;
}>) {
  const setAt = (index: number, next: Partial<TenantRuleCondition>) =>
    onChange({
      conditions: rule.conditions.map((condition, i) =>
        i === index ? { ...condition, ...next } : condition,
      ),
    });

  return (
    <div className="space-y-3 border-t border-border pt-3">
      <div className="overflow-x-auto">
        <div className="min-w-160 space-y-3">
          <div
            aria-hidden
            className={cn(
              RULE_GRID,
              "border-b border-border px-2 pb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground",
            )}
          >
            <span>Operator</span>
            <span>Transaction value (Rp)</span>
            <span />
            <span>Reward points</span>
            <span />
          </div>

          {rule.conditions.length === 0 ? (
            <p className="flex justify-center items-center rounded-md border border-dashed p-4 text-sm text-center text-muted-foreground h-40">
              No rules available
            </p>
          ) : null}

          {rule.conditions.map((condition, index) => {
            const field = `tenant_rule.conditions[${index}]`;
            const errors = [
              problem(`${field}.operator`),
              problem(`${field}.amount`),
              problem(`${field}.point`),
            ].filter(Boolean);

            return (
              // Index as key: a rule has no id, and none may be invented — the
              // set is replaced whole on save and rules carry no identity
              // across one.
              <div key={index} className="space-y-1">
                {/*
                  THE OUTLINE IS `focus-within`, AND IT MEANS "being edited".

                  It carries no validation meaning: a refusal renders as text
                  beneath this row, prefixed `Rule N:`. The design's outlined
                  row is the one with its dropdown OPEN and its trigger
                  identically outlined, which is what identifies the state as
                  focus rather than as invalid — and a rule at Add Rule's seeded
                  `0`/`0` is perfectly legal, so flagging it would mean the only
                  control that adds a rule produces an error.
                */}
                <div
                  className={cn(
                    RULE_GRID,
                    "rounded-lg border border-border/60 bg-card p-2 transition-colors focus-within:border-primary/50",
                  )}
                >
                  <Select
                    value={condition.operator}
                    onValueChange={(next) =>
                      setAt(index, {
                        // The VALUE is the ASCII symbol. `OPERATOR_LABELS`
                        // holds the `≥`/`≤` glyphs for display only — they must
                        // never be sent.
                        operator: (next ?? ">") as TenantRuleOperator,
                      })
                    }
                  >
                    <SelectTrigger
                      aria-label={`Rule ${index + 1} operator`}
                      className="h-9.5 w-full bg-background"
                    >
                      {/*
                        A RENDER CHILD, not a bare `<SelectValue />`. Base UI
                        renders the raw VALUE by default, so without this the
                        trigger would read `>=` rather than "Greater or Equal".
                      */}
                      <SelectValue>{operatorTrigger}</SelectValue>
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      {TENANT_RULE_OPERATORS.map((operator) => (
                        <SelectItem key={operator} value={operator}>
                          <span className="flex items-center gap-2">
                            <span className="w-3 text-center font-mono text-muted-foreground">
                              {OPERATOR_LABELS[operator].glyph}
                            </span>
                            <span>{OPERATOR_LABELS[operator].label}</span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {/*
                    THE GROUPING LIVES HERE AND NOWHERE ELSE (FR-220).

                    `value` is the grouped form of what state holds; `onChange`
                    strips it straight back. Form state, `settingsProblems`, the
                    dirty comparison and the save payload all go on holding
                    plain digits, so there is no path from this screen to the
                    wire that carries a dot.

                    That matters more than it looks: the stored string is
                    unmarshalled into a Go `decimal.Decimal`, where a dot is a
                    DECIMAL POINT — `"20.000"` prices as twenty rupiah, matches
                    almost every sale, and awards 1000× low without erroring.
                  */}
                  <UnitInput
                    label={`Rule ${index + 1} transaction value`}
                    value={groupRupiah(condition.amount)}
                    onChange={(next) =>
                      setAt(index, { amount: ungroupRupiah(next) })
                    }
                    prefix="Rp"
                    affix="inline"
                    size="compact"
                    className="w-full"
                  />

                  <ArrowRight
                    aria-hidden
                    className="mx-auto size-4 shrink-0 text-muted-foreground"
                  />

                  {/*
                    `tone="primary"` is the EVENT'S BRAND (FR-148), not a fixed
                    pink: `#cb1c4f` in the drawing is the literal default of
                    `--brand`. It is deliberately not `destructive`, which is
                    the vocabulary of the refusal rendered directly below.
                  */}
                  <UnitInput
                    label={`Rule ${index + 1} reward points`}
                    value={condition.point}
                    onChange={(next) => setAt(index, { point: next })}
                    unit="PTS"
                    affix="inline"
                    size="compact"
                    tone="primary"
                    className="w-full"
                  />

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove rule ${index + 1}`}
                    className="mx-auto opacity-40 transition-opacity hover:opacity-100"
                    onClick={() =>
                      onChange({
                        conditions: rule.conditions.filter(
                          (_, i) => i !== index,
                        ),
                      })
                    }
                  >
                    <Trash2 />
                  </Button>
                </div>

                {errors.map((error) => (
                  <p
                    key={error}
                    role="alert"
                    className="text-xs text-destructive"
                  >
                    {`Rule ${index + 1}: ${error}`}
                  </p>
                ))}
              </div>
            );
          })}

          <Button
            type="button"
            variant="outline"
            className="w-full border-dashed"
            onClick={() =>
              onChange({
                conditions: [
                  ...rule.conditions,
                  { operator: ">", amount: "0", point: "0" },
                ],
              })
            }
          >
            <Plus /> Add Rule
          </Button>
        </div>
      </div>
    </div>
  );
}
