"use client";

import { Check, Loader2 } from "lucide-react";
import { useState } from "react";

import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import type { UsernameAvailability } from "@/types/points/admin";

import { WizardField } from "./wizard-field";

/**
 * The username, TYPED by the creating admin (spec 027 FR-194, FR-204).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO WHITESPACE, EVER — MASKED RATHER THAN VALIDATED.
 *
 * A username is read aloud and typed at a till. A space in one is invisible on
 * the roster, survives a copy-paste, and produces a sign-in that fails for a
 * reason nobody can see. Stripping it as it is typed means the field cannot go
 * wrong; refusing it on submit would mean discovering the problem after the
 * other five fields are filled.
 *
 * THE AVAILABILITY CHECK RUNS ON BLUR, and it is ADVISORY. Usernames are
 * globally unique (FR-009), so a collision is refused by the API with a 409 and
 * by the unique index behind it — this only moves the news forward, from after
 * the wizard's last step to the moment the admin leaves the field.
 *
 * Nothing is GATED on the answer, deliberately. A check one round trip old can
 * be wrong by the time the account is created, so blocking on it would be
 * theatre that also breaks the screen whenever the check cannot answer
 * (Principle X: the API refuses regardless of what this drew).
 *
 * It reports RESERVED names rather than live ones: a soft-deleted account keeps
 * its username (FR-192), so a name freed by deletion is not free.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function UsernameField({
  value,
  onChange,
  superAdmin,
  error,
}: Readonly<{
  value: string;
  /** Receives the MASKED value — no whitespace. */
  onChange: (value: string) => void;
  /** Which surface is asking, which selects the upstream check. */
  superAdmin: boolean;
  error?: string;
}>) {
  const [state, setState] = useState<
    "idle" | "checking" | "free" | "taken" | "unknown"
  >("idle");

  async function check() {
    const username = value.trim();
    if (username === "") {
      setState("idle");
      return;
    }

    setState("checking");
    try {
      const params = new URLSearchParams({ username });
      if (superAdmin) params.set("scope", "super-admin");
      const answer = await apiFetch<UsernameAvailability>(
        `/api/admin/users/username-available?${params.toString()}`,
      );
      // The answer may be for a name the admin has since edited. Dropping a
      // stale reply is the whole of the race handling needed: the next blur asks
      // again, and nothing depends on the result.
      setState(
        answer.username !== username
          ? "idle"
          : answer.available
            ? "free"
            : "taken",
      );
    } catch {
      // The check could not answer. SAY NOTHING rather than guessing — claiming
      // a name is free when the server never said so is the one wrong answer
      // here, and the 409 at submit is still there.
      setState("unknown");
    }
  }

  return (
    <WizardField label="Username" error={error ?? takenMessage(state)} required>
      <div className="relative">
        <Input
          value={value}
          onChange={(e) => {
            onChange(stripWhitespace(e.target.value));
            // Any edit invalidates the previous answer, which was about a
            // different name.
            setState("idle");
          }}
          onBlur={() => void check()}
          autoComplete="off"
          placeholder="uexample.18"
          aria-invalid={state === "taken"}
          className={cn(
            state === "taken" && "border-destructive",
            "pr-9 h-auto px-3 py-4",
          )}
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2">
          {state === "checking" ? (
            <Loader2
              aria-label="Checking whether that username is free"
              className="size-4 animate-spin text-muted-foreground"
            />
          ) : state === "free" ? (
            <Check
              aria-label="That username is free"
              className="size-4 text-emerald-500"
            />
          ) : null}
        </span>
      </div>
    </WizardField>
  );
}

/** What to say under the field, when there is anything to say. */
function takenMessage(state: string): string | undefined {
  if (state === "taken") {
    return "That username is already taken. Usernames are unique across every event.";
  }
  if (state === "unknown") {
    return "Could not check that username just now — it will be verified when the account is created.";
  }
  return undefined;
}

/**
 * Every kind of whitespace, not just the space bar: a tab pasted from a
 * spreadsheet and a non-breaking space pasted from a document are the same
 * defect wearing a character nobody can see.
 */
function stripWhitespace(raw: string): string {
  return raw.replace(/\s+/g, "");
}
