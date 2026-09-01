import { RegistrationForm } from "@/components/visitor/order/registration-form";
import { Card, CardContent } from "@/components/ui/card";
import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import type { RegistrationPrereqs } from "@/types/ticket/registration";

/**
 * Free ticket registration (spec 022).
 *
 * A server component (spec 018 FR-023). The prerequisites are read here — the
 * ticket type, the event it belongs to, the terms version on offer and the
 * gender master list — so the form is in the first paint rather than behind a
 * spinner, and the browser never addresses the API (FR-001).
 *
 * Every gate applied here is re-applied by the server on submit. Not rendering a
 * form is not enforcement: the submit endpoint refuses a caller who never loaded
 * this page (FR-024, US3 scenario 2), and the two must not disagree.
 */
export default async function RegistrationPage({
  params,
}: Readonly<{ params: Promise<{ slug: string; ticketId: string }> }>) {
  const { slug, ticketId } = await params;

  let prereqs: RegistrationPrereqs;
  try {
    prereqs = await apiFetch<RegistrationPrereqs>(
      `/ticket/register/${encodeURIComponent(ticketId)}?slug=${encodeURIComponent(slug)}`,
    );
  } catch (error) {
    return <RegistrationUnavailable error={error} />;
  }

  return <RegistrationForm slug={slug} ticketId={ticketId} prereqs={prereqs} />;
}

/**
 * FR-011/FR-012: every reason this registration might be unavailable — unknown
 * ticket type, a purchasable one, another event's, a closed window, no places
 * left — arrives as ONE refusal and is rendered as one panel and one sentence.
 * A per-condition branch here would rebuild the enumeration oracle the server
 * deliberately collapsed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * This panel is deliberately NOT converted to `notFound()` (frontend-architecture-refactor FR-026c),
 * and the reason is spec 022 FR-012 rather than an oversight.
 *
 * Raising a dead end for the subset of refusals that mean "does not exist"
 * would make the HTTP status the oracle the message refuses to be: a 404 for an
 * unknown ticket type against a 200 for one that is merely full tells a prober
 * exactly which ticket types exist. Every refusal here has to be
 * indistinguishable, status included, so all of them render the same screen.
 *
 * Do not "finish the conversion" here. The other dead ends were raised because
 * their outcome was genuinely singular; this one's uniformity is the feature.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function RegistrationUnavailable({ error }: Readonly<{ error: unknown }>) {
  const noTerms =
    error instanceof ApiError && error.code === API_CODES.termsMissing;

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-10">
      <Card>
        <CardContent className="py-10 text-center">
          <h1 className="text-xl font-bold">Registration unavailable</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {noTerms
              ? "This event's Terms & Conditions are not ready yet. Please try again later."
              : "This registration is not available."}
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
