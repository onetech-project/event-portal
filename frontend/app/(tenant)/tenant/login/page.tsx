import { SignInScreen } from "@/components/auth/sign-in-screen";

/**
 * Sign-in for a merchant's cashier.
 *
 * A static page: the shared screen reads `next` and `reason` in the browser
 * behind a Suspense boundary, so nothing here is request-shaped.
 */
export default function TenantLoginPage() {
  return (
    <SignInScreen subtitle=" Please log in to access your tenant account" />
  );
}
