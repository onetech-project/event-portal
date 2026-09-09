import { SignInScreen } from "@/components/auth/sign-in-screen";

/**
 * Sign-in for an event administrator.
 *
 * A static page: the shared screen reads `next` and `reason` in the browser
 * behind a Suspense boundary, so nothing here is request-shaped.
 */
export default function AdminLoginPage() {
  return (
    <SignInScreen subtitle="Please log in to access the administrative dashboard" />
  );
}
