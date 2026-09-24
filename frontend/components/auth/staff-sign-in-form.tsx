"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Lock, User } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { PasswordInput } from "@/components/ui/password-input";
import { useFormErrors } from "@/hooks/useFormErrors";
import {
  staffSignInSchema,
  type StaffSignInForm as Values,
} from "@/schema/auth";
import { signIn } from "@/services/auth/sign-in";

/**
 * The expiry notice's toast id. Fixed, so a re-render — or React's doubled
 * effect in development — updates the one toast rather than stacking a second.
 */
const EXPIRED_TOAST = "session-expired";

type Props = {
  /**
   * What this screen says beneath "Welcome Back!" — "Please log in to access
   * your game master", and so on.
   *
   * A prop rather than something derived from the URL, because it is the ONLY
   * thing that differs between the five sign-in screens. One component, five
   * sentences.
   */
  subtitle: string;
};

/**
 * Sign-in, for every role.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE FORM, AND THE VARIANT THAT USED TO BE HERE WAS A DEFECT.
 *
 * A `secret: "pin" | "password"` prop rendered a six-slot, digits-only entry
 * for Tenant and Game Master. The API issues a TWELVE-character password from
 * an alphanumeric alphabet, so those two roles could not type their own
 * credential: too long for the slots, and letters the pattern rejected. Two of
 * the five workspaces were unreachable through the UI.
 *
 * It is deleted rather than widened. A second way to type a secret is a second
 * thing that can disagree with what the server issues.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `next` and `reason` are read HERE, from the browser, rather than taken as
 * props from a server component. That is what lets every login route be a
 * STATIC page: a page that reads `searchParams` on the server is dynamic by
 * definition, and these two values change nothing about the markup. The five
 * screens were dynamic before this; they are prerendered now.
 *
 * ## The palette is written out, not taken from the theme
 *
 * The design gives this screen a dark treatment of its own — near-black ground,
 * a lifted card, one crimson accent — while the application's tokens are a
 * light theme with a `.dark` variant. These are literal values because the
 * screen is a self-contained surface, not because the tokens were ignored: a
 * theme change to make one page match would have repainted the whole console.
 *
 * The credential never passes through here on its way anywhere. The action puts
 * it straight into a cookie this code cannot read, and hands back only where to
 * go next.
 */
export function StaffSignInForm({ subtitle }: Props) {
  const router = useRouter();
  const params = useSearchParams();
  const path = usePathname();
  const next = params.get("next") ?? undefined;
  const sessionExpired = params.get("reason") === "expired";

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(staffSignInSchema),
    defaultValues: { username: "", password: "" },
  });

  /*
    THE TWO BOXES ARE THE ONLY PLACES A REFUSAL CAN LAND, AND THE TOAST TAKES
    EVERYTHING ELSE (FR-016b, amended 2026-09-24).

    This looped over `fieldErrors` handing every name to `setError`, so a field
    error under any name but these two was filed where nothing renders it — and
    with no message beside it, the form re-rendered unchanged.
  */
  const refusal = useFormErrors({
    rendered: RENDERED,
    place: (name, sentence) =>
      setError(name as keyof Values, { type: "server", message: sentence }),
  });

  /*
    THE EXPIRY NOTICE IS A TOAST, raised once on arrival (2026-09-24). It used
    to be an alert above the fields that VANISHED when a refusal arrived, which
    shifted the whole form up under the pointer of someone who had just pressed
    "Get Started".
  */
  useEffect(() => {
    if (!sessionExpired) return;
    toast.error("Your session expired. Please sign in again to continue.", {
      id: EXPIRED_TOAST,
    });
  }, [sessionExpired]);

  const onSubmit = handleSubmit(async (values) => {
    // Taken down on an attempt: telling someone their session expired beside
    // "those details are incorrect" explains the wrong thing about the attempt
    // they just made.
    toast.dismiss(EXPIRED_TOAST);
    refusal.clear();
    const result = await signIn(values, next);

    if (result.status === "success" && result.redirectTo) {
      router.replace(result.redirectTo);
      return;
    }

    refusal.apply(result);
  });

  return (
    <div className="w-full max-w-lg rounded-[24px] border border-white/8 bg-[#151a26] px-6 py-8 shadow-[0_20px_20px_rgba(0,0,0,0.5)]">
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-2xl font-extrabold tracking-[1.2px] text-[#f3f4f6]">
          Welcome Back!
        </h1>
        <p className="text-[13px] text-[#9ca3af]">{subtitle}</p>
      </div>

      {/*
        `method="post"` matters even though `onSubmit` handles every submit that
        JavaScript sees.

        A form with neither `action` nor `method` falls back to a GET at its own
        URL with every field in the QUERY STRING. Any submit that beats
        hydration therefore writes the password into the address bar, the
        server's access log, the device's history and any referrer — observed
        as `GET /tenant/login?username=…&password=…` from a phone when the dev
        server rejected a cross-origin request and the bundle never ran.

        This does not make sign-in work without JavaScript; it makes the failure
        HARMLESS. Making it work means giving the form a server action, which is
        a larger change worth doing on its own terms.
      */}
      <form
        onSubmit={onSubmit}
        method="post"
        aria-label="Sign in"
        className="pt-8"
      >
        <div className="flex flex-col gap-4">
          {/*
            Labelled "Username", and that is now the whole truth: spec 027
            FR-007 (2026-09-08) puts every role on a username, Super Admin
            included.

            This comment used to explain that the box also accepted an email,
            because one account signed in with an address. That account no
            longer does, and an address typed here is refused (FR-018).
          */}
          <SignInField
            label="Username"
            error={errors.username?.message}
            icon={<User aria-hidden className="size-3.5" />}
          >
            <input
              id="username"
              autoComplete="username"
              autoCapitalize="none"
              placeholder="Enter your username"
              spellCheck={false}
              className={FIELD_CLASS}
              {...register("username")}
            />
          </SignInField>

          <SignInField
            label="Password"
            error={errors.password?.message}
            icon={<Lock aria-hidden className="size-3.5" />}
          >
            {/*
              The show/hide control is the COMPONENT's (spec 028 FR-276): it
              starts masked, and masks itself again when this form is submitted,
              so a refused sign-in never leaves a readable password on screen.
              `SignInField` labels it by `htmlFor`, which is what keeps the eye
              button out of a `<label>`.
            */}
            <PasswordInput
              id="password"
              placeholder="Enter your Password"
              autoComplete="current-password"
              className={FIELD_CLASS}
              {...register("password")}
            />
          </SignInField>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-[12px] bg-[#cb1c4f] p-4 text-[15px] font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {isSubmitting ? "Signing you in…" : "Let's get started!"}
            </button>
          </div>

          {/*
            FR-020: there is no self-service recovery of any kind, because the
            system sends no email to recover over. Every sign-in surface must
            SAY so rather than offer a dead "forgot password" link — an operator
            hunting for a link that does not exist is the failure this sentence
            prevents.

            The design's version of this line says "if you forget your PIN".
            There is no PIN — the credential is a 12-character password — and
            telling an operator to ask about one would send them and the
            helpdesk looking for something that does not exist.
          */}
          {!path.startsWith("/super-admin") && (
            <p className="pt-4 text-center text-[11px] text-[#9ca3af]">
              Use the access provided by the Committee. If you forget your
              Password, quickly contact the Helpdesk team.
            </p>
          )}
        </div>
      </form>
    </div>
  );
}

/** The fields this form renders an error under — and so the only names placed. */
const RENDERED = ["username", "password"] as const;

/** The input treatment the design specifies, in one place. */
const FIELD_CLASS =
  "h-[51px] w-full rounded-[12px] border border-white/8 bg-[#0a0e17] py-4 pl-11 pr-4 text-sm font-medium text-white placeholder:text-[#757575] focus:outline-none focus:ring-2 focus:ring-[#cb1c4f]/60";

/**
 * A labelled field with the design's leading icon.
 *
 * The icon sits INSIDE the input's padding rather than beside it, which is what
 * the 44px left inset on the field is for. It is `aria-hidden` and the label is
 * real: an icon that conveyed the field's meaning on its own would leave a
 * screen-reader user with an unlabelled box.
 *
 * `z-10` is what keeps it on screen for the password. `PasswordInput` wraps its
 * box in a `relative` span, and two positioned siblings paint in DOM order — so
 * without it the field's opaque background is drawn over the lock.
 */
function SignInField({
  label,
  error,
  icon,
  children,
}: Readonly<{
  label: string;
  error?: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}>) {
  const id = label.toLowerCase();
  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor={id}
        className="text-xs font-semibold uppercase tracking-[0.6px] text-[#9ca3af]"
      >
        {label}
      </label>
      <div className="relative flex items-center">
        <span className="pointer-events-none absolute left-4 z-10 text-[#9ca3af]">
          {icon}
        </span>
        {children}
      </div>
      {error ? <p className="text-xs text-[#f87171]">{error}</p> : null}
    </div>
  );
}
