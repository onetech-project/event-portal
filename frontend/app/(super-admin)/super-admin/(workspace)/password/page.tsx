import { ChangePasswordForm } from "@/components/shared/change-password-form";
import { PageHeading } from "@/components/ui/feedback";

/** Changing your own password (FR-050). The same form all five roles use. */
export default function SuperAdminPasswordPage() {
  return (
    <div className="mx-auto w-full max-w-md p-4">
      <PageHeading title="Your password" />
      <ChangePasswordForm />
    </div>
  );
}
