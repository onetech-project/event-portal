"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Lock, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { HolderFields } from "@/components/visitor/order/holder-fields";
import { TermsDialogShell } from "@/components/terms/terms-dialog-shell";
import { useEventTerms } from "@/hooks/event/useEventTerms";
import { useTermsAgreement } from "@/hooks/useTermsAgreement";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { type ActionResult } from "@/lib/action-state";
import { API_CODES } from "@/lib/api-client";
import { THROTTLED } from "@/lib/ticket/availability";
import { useAction } from "@/hooks/useAction";
import { useFormErrors } from "@/hooks/useFormErrors";
import { hasFieldErrors } from "@/lib/form-errors";
import {
  dobSchema,
  dobToIso,
  genderLabel,
  genderSchema,
  holderEmailSchema,
  holderNameSchema,
  phoneSchema,
} from "@/lib/holder-fields";
import type { RegistrationPrereqs } from "@/types/ticket/registration";
import { submitRegistration } from "@/services/ticket/register";

/**
 * The free ticket registration form (spec 022).
 *
 * One holder, one ticket, no payment and no price anywhere on the surface
 * (FR-015). The guest fills the form, reads the event's Terms & Conditions
 * THROUGH TO THE END and accepts them, reviews exactly what they typed, and
 * confirms.
 *
 * A client island rather than a page (spec 018 FR-023): four pieces of state
 * drive it — the two dialogs, the agreement and the version accepted — and none
 * of them survive a navigation. What it does NOT do any more is fetch: the page
 * above reads the prerequisites on the server and hands them in, so the browser
 * never addresses the API (FR-001).
 *
 * Every gate this form applies is re-applied by the server. Hiding a form is not
 * enforcement: the submit endpoint refuses a caller who never loaded this page
 * (FR-024, US3 scenario 2), and the two must not disagree.
 */
const registrationSchema = z.object({
  name: holderNameSchema,
  email: holderEmailSchema,
  phone: phoneSchema,
  dob: dobSchema,
  gender: genderSchema,
});

type RegistrationValues = z.infer<typeof registrationSchema>;

/*
  The names this form has an error SLOT for (FR-016b): the five holder fields,
  under the same flat names the API files them by. Anything else a refusal
  carries goes to the form's own alert.

  Until 2026-09-17 a refusal was read for its message alone, and a date of birth
  the API refused arrived as a field map with no message — so the guest was told
  "Something went wrong" and nothing marked the field they had to fix.
*/
const RENDERED = ["name", "email", "phone", "dob", "gender"] as const;

export function RegistrationForm({
  slug,
  ticketId,
  prereqs,
}: {
  slug: string;
  ticketId: string;
  /** Read on the server and handed in — the browser no longer calls the API. */
  prereqs: RegistrationPrereqs;
}) {
  const router = useRouter();

  const submit = useAction(submitRegistration);

  const [termsOpen, setTermsOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  // The VERSION the guest actually read, captured at Accept. Not the id: an
  // admin edit overwrites the terms row in place and preserves its id, so an id
  // could never report that the document changed underneath them.
  const [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);

  // The same read the dialog renders from — TanStack serves both from one cache
  // entry, so there is one document and one version, not two that can drift.
  const terms = useEventTerms(slug, termsOpen);

  // The MODAL's agreement, which is not the form's. `agreed` above is the form
  // checkbox — the outcome of a completed acceptance, governed by FR-014a. This
  // one is the box inside the dialog, which the guest may tick at any moment
  // (FR-045) and which resets every time the dialog closes.
  const {
    agreed: modalAgreed,
    setAgreed: setModalAgreed,
    onReachedEnd,
  } = useTermsAgreement(termsOpen);

  const form = useForm<RegistrationValues>({
    resolver: zodResolver(registrationSchema),
    mode: "onTouched",
    defaultValues: { name: "", email: "", phone: "", dob: "", gender: "" },
  });

  const data = prereqs;

  const refusal = useFormErrors({
    rendered: RENDERED,
    place: (name, sentence) =>
      form.setError(name as keyof RegistrationValues, {
        type: "server",
        message: sentence,
      }),
  });

  /**
   * The review dialog's values are read REACTIVELY, and that is load-bearing.
   *
   * `form.getValues()` reads react-hook-form's mutable store directly. It is not
   * a tracked dependency, so reading it during render breaks the Rules of React:
   * nothing tells React the output is stale when the guest types. Under plain
   * React it appeared to work, because the component re-rendered for other
   * reasons and happened to re-read the store on the way past.
   *
   * The React Compiler removed that accident. Memoising on the dependencies it
   * can see, it reused output computed while the fields were still empty, and
   * the review dialog rendered every LABEL with no value — a guest confirming a
   * registration without seeing what they had typed. Six acceptance scenarios,
   * deterministic in both cache modes.
   *
   * `useWatch` subscribes, so the value is a real dependency and the component
   * is correct with or without the compiler. The other three forms in this
   * codebase already read this way; this one was the outlier.
   *
   * Note the split: RENDER reads reactively, the SUBMIT handler reads
   * `getValues()`. That is not an inconsistency — inside an event handler the
   * synchronous read of the authoritative store is exactly right, and there is
   * no render to invalidate.
   */
  const values = useWatch({
    control: form.control,
    defaultValue: form.getValues(),
  });

  /**
   * The version recorded is the one the DIALOG showed, not the one the page was
   * rendered with.
   *
   * They are the same until an admin republishes mid-flow, and then they are
   * not: the dialog re-reads the document (that is what puts the new text on
   * screen), while the server-rendered prereqs only catch up whenever the router
   * gets around to it. Accepting the prop's version would submit consent to a
   * document the guest was never shown — and be refused for it, forever, because
   * every retry would send the same stale value.
   */
  function handleAccept() {
    if (!terms.data) return;
    setAgreed(true);
    setAcceptedVersion(terms.data.updated_at);
    setTermsOpen(false);
  }

  // FR-014a: interacting with the UNCHECKED control opens the document rather
  // than ticking the box. Consent is the act of reading, not of clicking.
  function handleAgreementToggle(next: boolean) {
    if (next) {
      setTermsOpen(true);
      return;
    }
    // FR-014f: clearing withdraws consent. Re-consenting requires the document
    // to be OPENED again — the `next` branch above does that — but not read.
    setAgreed(false);
    setAcceptedVersion(null);
  }

  async function handleConfirm() {
    if (acceptedVersion === null) return;
    refusal.clear();

    // The authoritative synchronous read, at the moment of submission.
    const entered = form.getValues();

    const outcome = await submit.run(ticketId, {
      slug,
      name: entered.name.trim(),
      email: entered.email.trim(),
      phone: entered.phone.trim(),
      dob: dobToIso(entered.dob) ?? entered.dob,
      // The field holds the id as a string because the Select exchanges
      // strings; the wire takes the number (spec 022 FR-022).
      gender_id: Number(entered.gender),
      agreed: true,
      event_terms_updated_at: acceptedVersion,
    });

    // Null means a second click arrived while the first was in flight.
    if (!outcome) return;

    if (outcome.status === "success") {
      router.push(
        `/events/${encodeURIComponent(slug)}/register/${encodeURIComponent(ticketId)}/success`,
      );
      return;
    }

    setReviewOpen(false);
    // FR-051: the document moved under them. Clear the agreement so a
    // superseded acceptance cannot be resubmitted by retrying, and RE-PRESENT
    // the current document without waiting to be asked.
    //
    // Opening it ourselves is deliberate and is the one place this feature
    // drives the dialog rather than the guest (clarified 2026-08-21): they did
    // not choose to lose their consent — an admin edit voided it — so they are
    // shown what changed rather than left to work out why the box emptied.
    // They still need not read it; ticking and accepting again is enough.
    //
    // Re-reading the document is what re-presents the CURRENT one rather than
    // the version just refused — and it is the same read the accepted version is
    // taken from, so the two cannot disagree.
    if (outcome.code === API_CODES.termsChanged) {
      setAgreed(false);
      setAcceptedVersion(null);
      void terms.refetch();
      setTermsOpen(true);
    }
    // What lands on a holder field goes there; everything else — the message,
    // and a field error under a name this form has no slot for — goes to the
    // alert at the top of the form (FR-016b).
    refusal.apply(worded(outcome));
  }

  const canReview = form.formState.isValid && agreed && !submit.isPending;

  return (
    <main className="flex flex-col justify-center items-center mx-auto w-full max-w-2xl flex-1 px-6 py-10">
      <Card>
        <CardContent className="space-y-6 py-8">
          <header className="space-y-2 text-center">
            <h1 className="text-xl font-bold">
              Exclusive Invitation Registration
            </h1>
            <p className="text-sm text-muted-foreground">
              For invited guests of {data.event.name} only. Please fill in your
              details to register your invitation. Your complimentary invitation
              e-ticket will be sent via email.
            </p>
          </header>

          <form
            aria-label="Invitation registration"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (canReview) setReviewOpen(true);
            }}
          >
            {/* INSIDE the form (FR-016b). The review dialog closes on a refusal,
                so this is where the guest is looking when it lands. */}
            <FormErrorAlert errors={refusal.unplaced} />

            {/*
              The SAME holder fields the booking flow renders (spec 022,
              clarified 2026-08-20). Sharing the markup — not just the validators
              in lib/holder-fields.ts — is what stops the two surfaces drifting:
              a label, placeholder or field order corrected on one used to stay
              wrong on the other, silently.

              The registration form is one holder, so the paths are flat where
              booking's are `attendees.N.*`.
            */}
            <div className="grid gap-4 sm:grid-cols-2">
              <HolderFields
                control={form.control}
                fields={{
                  name: "name",
                  email: "email",
                  phone: "phone",
                  gender: "gender",
                  dob: "dob",
                }}
                errors={{
                  name: form.formState.errors.name?.message,
                  email: form.formState.errors.email?.message,
                  phone: form.formState.errors.phone?.message,
                  gender: form.formState.errors.gender?.message,
                  dob: form.formState.errors.dob?.message,
                }}
                genders={data.genders}
              />
            </div>

            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <Checkbox
                checked={agreed}
                onCheckedChange={handleAgreementToggle}
              />
              <span>
                I agree to the{" "}
                <button
                  type="button"
                  className="font-medium text-brand underline"
                  onClick={() => setTermsOpen(true)}
                >
                  Terms &amp; Conditions
                </button>
                .
              </span>
            </label>

            <Button
              size="lg"
              type="submit"
              disabled={!canReview}
              className="w-full h-10 bg-brand hover:bg-brand/90 text-brand-foreground transition-all disabled:pointer-events-none"
            >
              Confirm Registration
            </Button>

            <p className="flex items-center justify-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              <Lock aria-hidden className="size-3.5" /> Secure checkout
            </p>
          </form>
        </CardContent>
      </Card>

      {/*
        The Terms & Conditions, gated on reading them through (FR-014b-e).

        The SAME dialog shell the booking flow renders (clarified 2026-08-20), so
        the two surfaces cannot differ in width, padding, header spacing or the
        rule above the actions. What is still this page's own is the footer: a
        single Accept, because a registration has no order to hold at this moment.
      */}
      <TermsDialogShell
        open={termsOpen}
        onOpenChange={setTermsOpen}
        eventSlug={slug}
        eventName={data.event.name}
        agreed={modalAgreed}
        onAgreedChange={setModalAgreed}
        onReachedEnd={onReachedEnd}
        action={{
          // Identical footer to the booking dialog by construction — checkbox,
          // Cancel, Agree. Only the handler differs: this records the acceptance
          // and closes, where booking also places the order.
          label: "Agree",
          onClick: handleAccept,
        }}
      />

      {/*
        FR-017: show back exactly what was typed, before anything is recorded.

        Laid out against Figma node 764:488 (2026-08-21). The dialog's own close
        button is suppressed and re-rendered inside the header row, because the
        design puts the title and the dismiss on one ruled line — the default
        `absolute top-2 right-2` cannot sit on that line and clears the rule
        instead of centring against it.
      */}
      <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent
          showCloseButton={false}
          className="gap-0 rounded-xl p-0 sm:max-w-md max-h-[calc(100dvh-6rem)]"
        >
          <div className="flex items-center justify-between border-b px-6 py-4">
            <DialogTitle className="leading-normal font-bold">
              Registration Details
            </DialogTitle>
            <DialogClose
              aria-label="Close"
              className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
            >
              <XIcon aria-hidden className="size-3.5" />
            </DialogClose>
          </div>

          <div className="p-8 flex flex-col gap-3">
            <SectionHeading>Guest Details</SectionHeading>
            <dl className="flex flex-col gap-3">
              <Row label="Full Name" value={values.name ?? ""} />
              <Row label="Email" value={values.email ?? ""} />
              <Row label="Phone Number" value={values.phone ?? ""} />
              {/* The review shows the NAME. The field holds the id, so the
                  label is looked up — a guest is never shown an identifier
                  (spec 011 FR-036). This form is always rendered fresh, so its
                  value is always in the active list and the lookup cannot miss
                  the way a restored holder card's could. */}
              <Row
                label="Gender"
                value={genderLabel(
                  data.genders.find((g) => String(g.id) === values.gender)
                    ?.name ?? "",
                )}
              />
              <Row label="Date of Birth" value={values.dob ?? ""} />
            </dl>

            <div className="flex flex-col gap-2.5 pt-6">
              <Button
                type="button"
                className="h-11 w-full rounded-lg bg-brand text-sm font-semibold text-brand-foreground transition-all hover:bg-brand/90"
                onClick={handleConfirm}
                disabled={submit.isPending}
              >
                {submit.isPending ? "Submitting…" : "Confirm & Submit"}
              </Button>
              {/*
                A caption, NOT a control. It was previously a `DialogClose`, which
                made this sentence the dismiss affordance and gave the close
                action an accessible name describing email delivery. The design
                shows plain text under the button, and the × in the header is the
                only way out other than Cancel.
              */}
              <p className="text-center text-xs leading-4 text-muted-foreground">
                The information will be sent via email
              </p>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}

/** A section label inside the review dialog — 10px, uppercase, widely tracked. */
function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-[10px] font-bold tracking-[1px] text-muted-foreground/80 uppercase">
      {children}
    </h3>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="font-medium text-muted-foreground">{label}</dt>
      <dd className="text-right font-semibold">{value}</dd>
    </div>
  );
}

/**
 * Words a submission failure before it is split.
 *
 * Two codes are worded here because the client knows something the server's
 * sentence does not: that the document must be read again, and that the thing
 * to do about a throttle is wait. Everything else keeps the action's own words
 * and field errors, which the split places or shows.
 *
 * A failure carrying neither a message nor a field error still says something,
 * or the form re-renders unchanged and looks like the click did nothing.
 */
function worded(result: ActionResult): ActionResult {
  if (result.code === API_CODES.termsChanged) {
    return {
      ...result,
      message:
        "The Terms & Conditions were updated. Please review the new version and agree again.",
    };
  }
  // One sentence for a throttled request wherever it appears (spec 013
  // FR-012a), which is only achievable if it is written once.
  if (result.code === API_CODES.rateLimited) {
    return { ...result, message: THROTTLED.body };
  }
  if (result.message?.trim() || hasFieldErrors(result)) {
    return result;
  }
  return { ...result, message: "Something went wrong. Please try again." };
}
