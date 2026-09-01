import { LoginForm } from "@/components/admin/admin/login-form";
import { PageHeading } from "@/components/ui/feedback";
import { safeDestination } from "@/lib/admin/destination";

/**
 * A server component, like every other route (frontend-architecture-refactor FR-023).
 *
 * The Suspense boundary this page used to need is gone with the client hook that
 * required it: search parameters arrive as an argument here rather than being
 * read in the browser, so there is no pending state to fall back from.
 *
 * The destination guard is applied here as well as in the gatekeeper that
 * produced the parameter. Not redundancy for its own sake — this page is
 * reachable by typing its address, so `next` can arrive from somewhere the
 * gatekeeper never saw, and the value is about to be written into a form field
 * that decides where an authenticated session lands.
 */
export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reason?: string }>;
}) {
  const { next, reason } = await searchParams;

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-6 py-10">
      <PageHeading title="Admin sign in" />
      <LoginForm
        next={safeDestination(next)}
        sessionExpired={reason === "expired"}
      />
    </main>
  );
}
