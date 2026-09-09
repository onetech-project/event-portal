"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { STAFF_SECRET_MIN_LENGTH } from "@/schema/auth";
import { changePassword } from "@/services/auth/change-password";

/**
 * Changing your own password, shared by all five workspaces (FR-050).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE COMPONENT, FIVE ROLES, AND THE SHARING IS THE POINT.
 *
 * Every account starts with a password its creator has seen and handed over, so
 * every account needs replacing — a Tenant cashier as much as a Super Admin.
 * Five near-copies would drift on exactly the parts that must not: the wording
 * of a refusal, and the sentence below saying there is no self-service reset.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It sits in `components/shared/` rather than under one workspace for the same
 * reason `TicketScanner` does: two callers already, and a third coming.
 */
export function ChangePasswordForm() {
  const [currentPassword, setCurrent] = useState("");
  const [newPassword, setNext] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  const tooShort =
    newPassword !== "" && newPassword.length < STAFF_SECRET_MIN_LENGTH;

  const submit = () => {
    startTransition(async () => {
      setFieldErrors({});
      setMessage(null);
      setDone(false);

      const outcome = await changePassword({ currentPassword, newPassword });
      if (outcome.status === "success") {
        setDone(true);
        setCurrent("");
        setNext("");
        return;
      }
      if (outcome.fieldErrors) {
        setFieldErrors(outcome.fieldErrors as Record<string, string>);
      }
      if (outcome.message) setMessage(outcome.message);
    });
  };

  return (
    <Card>
      <CardContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          aria-label="Change password"
          className="space-y-4"
        >
          {message ? <StatusAlert>{message}</StatusAlert> : null}
          {done ? (
            <StatusAlert tone="success">
              Password changed. Any other device you were signed in on has been
              signed out.
            </StatusAlert>
          ) : null}

          <Field label="Current password" error={fieldErrors.currentPassword}>
            <Input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </Field>

          <Field
            label="New password"
            error={
              fieldErrors.newPassword ??
              (tooShort
                ? `Use at least ${STAFF_SECRET_MIN_LENGTH} characters.`
                : undefined)
            }
          >
            <Input
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNext(e.target.value)}
            />
          </Field>

          <Button
            type="submit"
            disabled={pending || tooShort || newPassword === ""}
          >
            {pending ? "Changing…" : "Change password"}
          </Button>

          {/*
            FR-020: there is no self-service recovery of any kind, because the
            system sends no email to recover over. Every surface that touches a
            credential must SAY so rather than leave a dead "forgot password"
            link — someone hunting for a link that does not exist is the failure
            this sentence prevents.
          */}
          <p className="text-sm text-muted-foreground">
            Forgotten your password? Ask an administrator to reset it — there is
            no self-service reset, and nobody can look up the one you have.
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
