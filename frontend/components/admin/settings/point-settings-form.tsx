"use client";

import { Camera, ShoppingCart } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";

import { SaveCard } from "@/components/admin/settings/save-card";
import { ActivityBasePointsCard } from "@/components/admin/settings/activity-base-points-card";
import { SettingsSection } from "@/components/admin/settings/settings-section";
import { TenantRuleEditor } from "@/components/admin/settings/tenant-rule-editor";
import { UnitInput } from "@/components/admin/settings/unit-input";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { StatusAlert } from "@/components/ui/feedback";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useFormErrors } from "@/hooks/useFormErrors";
import { settingsProblems } from "@/schema/points/settings";
import { savePointSettings } from "@/services/admin/point-settings";
import type {
  AwardPeriod,
  PointSettings,
  TenantRule,
} from "@/types/points/admin";

/**
 * Point Management — the event's whole point configuration (FR-217).
 *
 * Three cards, in the order the design draws them (nodes 2144-1396, 2157-3818,
 * 2347-1498): Activity Base Points, Social Media Validation, Tenant Spending
 * Tiers.
 *
 * ## These are GLOBALS, not defaults
 *
 * Since FR-070, a booth that overrides nothing follows these values and keeps
 * following them: a change here reaches every such booth on its next award. It
 * never re-evaluates an award already granted (FR-072) — every ledger entry
 * records the rule that produced it, precisely so the past cannot move.
 *
 * ## Editing COMMITS EXPLICITLY, and the card's ABSENCE is information
 *
 * Nothing reaches the configuration until **Apply Changes**. These values price
 * every sale and award at the event, and a half-entered rule taking effect on
 * keystroke is a mispricing nobody asked for. The save card appears only while
 * the form is dirty, so a reader can always tell whether what they see is in
 * force.
 *
 * ## Nothing on this screen is DERIVED
 *
 * Every number is a stored setting an admin typed. The design once carried a
 * computed "maximum potential yield" footer on the social card; node 2347-1498
 * removed it, and it must not return — a computed preview is a second thing that
 * can disagree with the configuration.
 */
export function PointSettingsForm({
  settings,
}: Readonly<{ settings: PointSettings }>) {
  const router = useRouter();

  // The SAVED configuration, replaced only when a save succeeds. It is what
  // "dirty" and "Discard" are measured against — without it the card could only
  // guess whether anything had changed.
  const [saved, setSaved] = useState(settings);
  const [form, setForm] = useState(() => toForm(settings));

  const [confirmed, setConfirmed] = useState(false);
  const [pending, startTransition] = useTransition();

  /*
    THE NAMES ARE THE API'S DOTTED PATHS, exactly as the cards and editors ask
    `problem()` for them — and only those an editor on screen asks for.

    The rule editor draws ONE mode's inputs, so the other mode's paths are not
    rendered, and a condition row exists per condition. A refusal naming
    anything else — `tenant_rule.mode`, a row that is not there, or no field at
    all — goes to the alert, at the top of the form AND beside Apply. It used to
    be read by name alone, so an unmatched path rendered nowhere (FR-016b,
    2026-09-17).
  */
  const errors = useFormErrors({
    rendered: [
      "default_booth_award",
      "default_award_limit",
      "social_points_per_upload",
      "social_upload_limit",
      ...(form.tenantRule.mode === "MULTIPLY"
        ? ["tenant_rule.multiply.amount", "tenant_rule.multiply.point"]
        : form.tenantRule.conditions.flatMap((_, index) =>
            ["operator", "amount", "point"].map(
              (part) => `tenant_rule.conditions[${index}].${part}`,
            ),
          )),
    ],
  });

  const local = settingsProblems(form);
  // The server's objection outranks the local one: it saw the submission, and
  // its message names the figure actually in force.
  const problem = (field: string) => errors.placed[field] ?? local[field];
  const ready = Object.keys(local).length === 0;
  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(saved));

  const patch = (next: Partial<FormState>) => {
    setForm((current) => ({ ...current, ...next }));
    setConfirmed(false);
  };

  const discard = () => {
    setForm(toForm(saved));
    errors.clear();
    setConfirmed(false);
  };

  const submit = () => {
    startTransition(async () => {
      errors.clear();
      setConfirmed(false);

      const outcome = await savePointSettings({
        // The WHOLE rule, including the branch the mode does not select. The API
        // refuses a partial document rather than merging it (FR-211), and this
        // is what makes a mode switch reversible without retyping.
        tenantRule: form.tenantRule,
        defaultBoothAward: form.defaultBoothAward,
        defaultAwardLimit: form.unlimited
          ? null
          : Number(form.defaultAwardLimit),
        defaultAwardPeriod: form.defaultAwardPeriod,
        socialPointsPerUpload: form.socialPointsPerUpload,
        socialUploadLimit: Number(form.socialUploadLimit),
      });

      if (outcome.status === "success" && outcome.settings) {
        // Re-seed from what the SERVER returned, not from what was sent: the
        // two can differ, and the screen must show what is actually in force.
        setSaved(outcome.settings);
        setForm(toForm(outcome.settings));
        setConfirmed(true);
        router.refresh();
        return;
      }
      errors.apply(outcome);
    });
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      aria-label="Point settings"
      /*
        `pb-28` IS BACK, and for its original reason: the save card is `fixed`
        again, so it is out of flow and would otherwise cover the last control on
        a scrolled-to-bottom form.
      */
      className="space-y-6 pb-28"
    >
      <FormErrorAlert errors={errors.unplaced} />
      {confirmed ? (
        <StatusAlert tone="success">
          Saved. New awards follow these values; awards already granted are
          unchanged.
        </StatusAlert>
      ) : null}

      <ActivityBasePointsCard form={form} patch={patch} problem={problem} />

      {/* ── 2. Social Media Validation ─────────────────────────────────── */}
      <SettingsSection
        icon={<Camera aria-hidden className="size-5" />}
        title="Social Media Validation"
        description="Points for uploading stories/posts mentioning the event."
      >
        {/*
          Two side-by-side panels (node 2347-1498), stacking on a narrow screen.
          No footer: the derived "maximum potential yield" line the earlier
          drawing carried is removed and must not come back.
        */}
        <div className="grid gap-4 sm:grid-cols-2">
          <SubCard
            title="Points per Upload"
            description="Amount of points awarded for each validated story or post."
            error={problem("social_points_per_upload")}
          >
            <UnitInput
              label="Points per upload"
              value={form.socialPointsPerUpload}
              onChange={(next) => patch({ socialPointsPerUpload: next })}
              unit="PTS"
              className="w-44"
            />
          </SubCard>

          <SubCard
            title="Daily Upload Limit"
            description="Maximum times a user can claim social media points per day."
            error={problem("social_upload_limit")}
          >
            <UnitInput
              label="Daily upload limit"
              value={form.socialUploadLimit}
              onChange={(next) => patch({ socialUploadLimit: next })}
              unit="TIMES"
              className="w-44"
            />
          </SubCard>
        </div>
      </SettingsSection>

      {/* ── 3. Tenant Spending Tiers ───────────────────────────────────── */}
      {/*
        THE `Tabs` ROOT WRAPS THE WHOLE CARD, and it has to.

        The tab LIST belongs in the card's header and the PANEL in its body, and
        those reach `SettingsSection` as two separate props — `action` and
        `children`. Only an ancestor of both can put the tab context in reach of
        each, so this cannot be a control dropped into the header alone.

        CONTROLLED, never tab-local state: the mode is saved configuration, not a
        view preference. It travels in `tenant_rule.mode` and takes effect on
        Apply, so tabs holding their own selection could let the visible editor
        and the document being saved disagree.
      */}
      <Tabs
        value={form.tenantRule.mode}
        onValueChange={(mode) =>
          patch({
            tenantRule: {
              ...form.tenantRule,
              mode: (mode ?? "MULTIPLY") as TenantRule["mode"],
            },
          })
        }
      >
        <SettingsSection
          icon={<ShoppingCart aria-hidden className="size-5" />}
          title="Tenant Spending Tiers"
          description="Automate bonus points based on transaction value."
          action={
            <TabsList aria-label="Pricing mode">
              {/*
                "Multiply", NOT the design's "Multiplay". The drawing carries a
                typo, and the word names a mode the API, the column CHECK and
                every stored document spell MULTIPLY.
              */}
              <TabsTrigger value="CONDITIONS">Conditions</TabsTrigger>
              <TabsTrigger value="MULTIPLY">Multiply</TabsTrigger>
            </TabsList>
          }
        >
          {/*
            ONE panel per mode, and both render the SAME editor — it already
            branches on `rule.mode`. Two panels rather than one because that is
            what gives each tab something to be labelled by; the editor inside is
            the same component either way.

            The inactive mode's values are NOT lost when its panel unmounts:
            both branches live in one document in form state, never in the DOM
            (FR-211).
          */}
          {(["CONDITIONS", "MULTIPLY"] as const).map((mode) => (
            <TabsContent key={mode} value={mode}>
              <TenantRuleEditor
                rule={form.tenantRule}
                problem={problem}
                onChange={(next) =>
                  patch({ tenantRule: { ...form.tenantRule, ...next } })
                }
              />
            </TabsContent>
          ))}
        </SettingsSection>
      </Tabs>

      {/*
        RENDERED UNCONDITIONALLY — `dirty` is passed, not used to gate the mount
        (FR-217); unmounting leaves nothing to animate out. It pins itself to the
        viewport bottom inside the content column — see `save-card.tsx`.
      */}
      <SaveCard
        visible={dirty}
        onDiscard={discard}
        pending={pending}
        ready={ready}
        errors={errors.unplaced}
      />
    </form>
  );
}

/** One of the Social card's two side-by-side panels (node 2347-1498). */
function SubCard({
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
    <div className="space-y-3 rounded-lg border border-border p-4 bg-background">
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The form's own state shape.
 *
 * Numbers are STRINGS here because they are what is typed: an empty box is a
 * state the admin passes through, and a `number` cannot hold it without
 * inventing a zero the admin did not mean.
 */
type FormState = {
  tenantRule: TenantRule;
  defaultBoothAward: string;
  defaultAwardLimit: string;
  unlimited: boolean;
  defaultAwardPeriod: AwardPeriod;
  socialPointsPerUpload: string;
  socialUploadLimit: string;
};

function toForm(settings: PointSettings): FormState {
  return {
    // Cloned, not aliased: the saved snapshot is what Discard restores and what
    // "dirty" compares against, so the two must not share a nested object.
    tenantRule: {
      mode: settings.tenant_rule.mode,
      multiply: { ...settings.tenant_rule.multiply },
      conditions: settings.tenant_rule.conditions.map((c) => ({ ...c })),
    },
    defaultBoothAward: settings.default_booth_award,
    unlimited: settings.default_award_limit === null,
    defaultAwardLimit:
      settings.default_award_limit === null
        ? ""
        : String(settings.default_award_limit),
    defaultAwardPeriod: settings.default_award_period,
    socialPointsPerUpload: settings.social_points_per_upload,
    socialUploadLimit: String(settings.social_upload_limit),
  };
}
