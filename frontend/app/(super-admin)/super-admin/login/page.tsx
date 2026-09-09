import { SignInScreen } from "@/components/auth/sign-in-screen";

/**
 * Sign-in for the Super Admin, whose identifier is a USERNAME like every other
 * role's (spec 027 FR-007, 2026-09-08). It was an email address until the
 * two-kinds rule was withdrawn.
 *
 * A static page: the shared screen reads `next` and `reason` in the browser
 * behind a Suspense boundary, so nothing here is request-shaped.
 */
export default function SuperAdminLoginPage() {
  return <SignInScreen subtitle="Please log in to access the console" />;
}
