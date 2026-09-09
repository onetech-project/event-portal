import { ChangePasswordForm } from "@/components/shared/change-password-form";
import { PageHeading } from "@/components/ui/feedback";

/**
 * Changing your own password (FR-050).
 *
 * Every account begins with a password its creator has seen, so every account
 * needs this — which is why the form is shared across all five workspaces
 * rather than written per role.
 */
export default function AdminPasswordPage() {
  return (
    <div className="mx-auto w-full max-w-md p-4">
      <PageHeading title="Your password" />
      <ChangePasswordForm />
    </div>
  );
}
