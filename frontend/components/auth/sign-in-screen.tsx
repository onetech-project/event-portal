import { Suspense } from "react";

import { LoginFormFallback } from "@/components/auth/login-form-fallback";
import { StaffSignInForm } from "@/components/auth/staff-sign-in-form";

/**
 * The page body every sign-in screen shares.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FIVE ROUTES, ONE SCREEN, ONE SENTENCE OF DIFFERENCE.
 *
 * There is a login route per workspace because each NAMES the role it admits —
 * "Please log in to access your game master". A single generic page cannot say
 * that: it does not know which role is about to sign in, and the role is what
 * signing in establishes.
 *
 * The path grants nothing. Opening `/admin/login` makes nobody an admin; the
 * API decides that, and where a person lands afterwards comes from the role it
 * returns — not from the address they arrived at.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A server component, and every route using it is STATIC. The <Suspense>
 * boundary is what makes that true rather than decoration around it: the form
 * reads `next` and `reason` through `useSearchParams`, which suspends during
 * prerender, so without a boundary the whole page bails out of static
 * generation and the build fails saying so. With one, this shell prerenders and
 * only the form waits for the URL. These five routes were `dynamic` before.
 *
 * It owns the `<main>` landmark and the screen's dark ground, since these pages
 * render outside every workspace's shell.
 */
export function SignInScreen({ subtitle }: Readonly<{ subtitle: string }>) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[#0a0e17] p-6">
      {/*
        The design's accent: a soft crimson wash falling from the top centre.
        A radial gradient rather than an image so it costs no request and scales
        to any viewport.
      */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_115%_60%_at_50%_0%,rgba(203,28,79,0.15),transparent_60%)]"
      />
      <div className="relative flex w-full justify-center">
        <Suspense fallback={<LoginFormFallback />}>
          <StaffSignInForm subtitle={subtitle} />
        </Suspense>
      </div>
    </main>
  );
}
