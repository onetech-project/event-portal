"use client";

import { EllipsisVerticalIcon, UserXIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusAlert } from "@/components/ui/feedback";
import { useFormErrors } from "@/hooks/useFormErrors";
import {
  resetVisitorUsername,
  type UsernameResetSurface,
} from "@/services/points/reset-username";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

/**
 * What staff can do to one attendee from the list — today, take back a username
 * they chose (spec 029 FR-041, US7).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SHOWN FOR EVERY ROW WITH AN ADDRESS, chosen name or not.
 *
 * The leaderboard offers this only where `username_is_default === false`,
 * because that payload says which visitors chose. This list does not carry the
 * flag, and adding it would put a join into a query that has been deliberately
 * narrowed twice (FR-267, FR-270). Since the reset is idempotent — it deletes a
 * row that may not exist and answers with the automatic handle either way — an
 * always-offered item costs a reader one confirmation and never misleads them.
 *
 * A row with no address is skipped by the caller: a free registrant may have
 * none, and there is no visitor to name without one.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * AN ISLAND PER ROW, like `OrderRowActions` beside it: the confirmation is a
 * dialog and the outcome reports back in place, neither of which survives a
 * navigation. The table around it stays as it was.
 */
export function AttendeeRowActions({
  name,
  email,
  eventId,
}: Readonly<{
  name: string;
  email: string;
  /**
   * The event filter's current value, when the Super Admin has set one.
   *
   * It stays a PROP while the workspace does not (spec 030 FR-031): this list
   * is addressed by no event, and the one it is narrowed to lives in the query
   * string as a filter. The address says which console this is; it does not say
   * which event a filtered row belongs to.
   */
  eventId?: string;
}>) {
  // Which console is reading (spec 027 FR-231), from the address it renders at.
  const scope = useStaffWorkspace();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [wasReset, setWasReset] = useState(false);
  /*
    WHY A RESET WAS REFUSED, IN FULL (FR-016b). This read the message or an
    empty string, so a refusal carrying only field errors rendered an EMPTY
    alert — a red box saying nothing. The menu item is not an input: no name is
    rendered, and every sentence the refusal carries is the row's alert.
  */
  const refusal = useFormErrors({ rendered: [] });

  /*
    WHICH EVENT'S VISITOR THIS IS — and the one case where it cannot be known.

    The Admin's list is one event by definition and their route takes it from
    their credential, so `admin` always resolves. The Super Admin's spans every
    event while the rows carry no event of their own, so across the unfiltered
    list one address may be a visitor at several events and this cannot say
    which. That is why the item is DISABLED with the reason rather than hidden:
    a control that disappears when an unrelated filter is cleared reads as a
    permission that comes and goes.
  */
  const surface: UsernameResetSurface | null =
    scope === "admin"
      ? { workspace: "admin" }
      : eventId
        ? { workspace: "super-admin", eventId }
        : null;

  function reset() {
    if (surface === null) return;
    setWasReset(false);
    refusal.clear();
    startTransition(async () => {
      const result = await resetVisitorUsername(surface, email);
      setConfirming(false);
      if (result.status === "error") {
        // The API's own words: an address holding no live ticket here is
        // refused, and "not registered" is the sentence that explains it.
        refusal.apply(result);
        return;
      }
      setWasReset(true);
      // The leaderboard, the ledger and this list all read the handle from the
      // server. Refetching is how they stay agreed.
      router.refresh();
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon" />}
          // NAMES THE ATTENDEE. A page of these announces itself identically to
          // a screen reader otherwise, and whose name is about to be taken away
          // is the one thing a reader must be sure of before opening it.
          aria-label={`Actions for ${name || email}`}
        >
          <EllipsisVerticalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-fit whitespace-nowrap">
          <DropdownMenuItem
            disabled={surface === null || pending}
            onClick={() => setConfirming(true)}
          >
            <UserXIcon />
            {surface === null
              ? "Reset username — filter to one event first"
              : "Reset username"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDestructiveDialog
        open={confirming}
        title="Reset this username?"
        description={
          <>
            <span className="font-medium text-foreground">{name || email}</span>{" "}
            goes back to the automatic handle their ticket was issued with. They
            can choose a new one afterwards.
          </>
        }
        confirmLabel="Yes, reset it"
        pendingLabel="Resetting…"
        pending={pending}
        onConfirm={reset}
        onCancel={() => setConfirming(false)}
      />

      {wasReset ? (
        <div className="mt-2">
          <StatusAlert tone="success">
            Username reset to the automatic handle.
          </StatusAlert>
        </div>
      ) : null}
      <FormErrorAlert errors={refusal.unplaced} className="mt-2" />
    </>
  );
}
