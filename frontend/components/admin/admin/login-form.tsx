"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import {
  loginSchema,
  type LoginForm as LoginValues,
} from "@/schema/admin/login";
import { login } from "@/services/login/login";

type Props = {
  /** Already guarded by the page that rendered this. */
  next: string;
  /** Whether to explain that the previous session ran out. */
  sessionExpired: boolean;
};

/**
 * The sign-in form.
 *
 * React Hook Form owns the form (frontend-architecture-refactor FR-015): values, the resolver's
 * inline validation, and `isSubmitting` — which is what stops a second
 * submission while the first is in flight (FR-018). The server action is called
 * from the submit handler as an ordinary async function.
 *
 * The credential never passes through here on its way anywhere. The action puts
 * it straight into a cookie this code cannot read, and hands back only where to
 * go next.
 */
export function LoginForm({ next, sessionExpired }: Props) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setMessage(null);
    const result = await login(values, next);

    if (result.status === "success" && result.redirectTo) {
      router.replace(result.redirectTo);
      return;
    }

    // Field errors go through the library's own API, so one reported by the
    // server renders exactly like one reported by the resolver (FR-016).
    for (const [field, error] of Object.entries(result.fieldErrors ?? {})) {
      setError(field as keyof LoginValues, { message: error });
    }
    if (result.message) setMessage(result.message);
  });

  // Suppressed once a real error is present: telling someone their session
  // expired directly above "incorrect email or password" explains the wrong
  // thing about the attempt they just made.
  const showExpiry = sessionExpired && !message;

  return (
    <Card>
      <CardContent className="space-y-4">
        {showExpiry ? (
          <StatusAlert tone="info">
            Your session expired. Please sign in again to continue.
          </StatusAlert>
        ) : null}

        {message ? <StatusAlert>{message}</StatusAlert> : null}

        <form onSubmit={onSubmit} aria-label="Sign in" className="space-y-4">
          <Field label="Email" error={errors.email?.message}>
            <Input
              type="email"
              autoComplete="username"
              {...register("email")}
            />
          </Field>

          <Field label="Password" error={errors.password?.message}>
            <Input
              type="password"
              autoComplete="current-password"
              {...register("password")}
            />
          </Field>

          <Button type="submit" disabled={isSubmitting} className="w-full">
            {isSubmitting ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
