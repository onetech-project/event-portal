"use client";

import { ArrowLeft, Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { TenantForm } from "@/components/admin/organisation/tenant-form";
import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { Button } from "@/components/ui/button";
import { useFormErrors } from "@/hooks/useFormErrors";
import { saveTenant } from "@/services/admin/organisation";
import type { TenantRow } from "@/types/points/admin";

/**
 * A tenant's identity and its two controls (design node 1148-59).
 *
 * Edit and Deactivate live HERE rather than on the list, which is where the
 * design puts them and where they belong: both act on one tenant, and a list
 * row that carried them would be offering to change something the reader has
 * not opened.
 *
 * There is deliberately no summary figure beside the name — see FR-180.
 */
export function TenantDetailHeader({
  tenant,
}: Readonly<{ tenant: TenantRow }>) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();

  /*
    THE STATUS CHANGE'S REFUSAL, SHOWN IN THE CONFIRMATION THAT ASKED FOR IT.

    It was rendered at the top of this page, behind the still-open dialog and
    under its backdrop, so a refused "Yes, deactivate" looked like a button that
    did nothing (FR-016b, 2026-09-17). Nothing here is an input, so no name is
    rendered and everything the refusal carries is the dialog's alert. The edit
    dialog shows its own refusals, inside itself.
  */
  const refusal = useFormErrors({ rendered: [] });

  const toggleActive = () =>
    start(async () => {
      refusal.clear();
      // Only the STATUS. The name is left out and the code is not sendable at
      // all any more (FR-183) — a control that changes one thing should not
      // resend two others it happens to know, because that is how a stale copy
      // overwrites someone else's rename.
      const result = await saveTenant({
        id: tenant.id,
        name: tenant.name,
        isActive: !tenant.is_active,
      });
      if (result.status === "error") {
        refusal.apply(result);
        return;
      }
      setConfirming(false);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <Link
        href="/admin/tenants"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Back to tenant management
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary"
          >
            <Store className="size-7" />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-[-0.6px] text-foreground">
              {tenant.name}
            </h1>
            <div className="flex items-center gap-2 pt-1">
              <p className="font-mono text-sm text-muted-foreground">
                {tenant.code}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => setEditing(true)}
          >
            Edit
          </Button>
          <Button
            type="button"
            // NOT `destructive` (FR-185). The warning lives in the dialog, where
            // it is read at the moment of the decision and beside the name of the
            // tenant — rather than in a permanently tinted button colouring the
            // page's resting state around an action nobody has taken.
            //
            // This header shows NO status badge (FR-180): the verb on this button
            // is the only thing that says a tenant is off, which is why it says
            // "Reactivate" rather than something like "Toggle".
            variant={tenant.is_active ? "default" : "success"}
            disabled={pending}
            // BOTH directions ask (FR-185, revised 2026-09-07). This used to
            // confirm only the deactivation, on the grounds that the other
            // direction was harmless. It is not: reactivating GRANTS till access
            // to every cashier at that tenant, mid-event, and a merchant put back
            // online can take points again immediately. What makes a
            // confirmation pointless is an action that undoes itself by doing
            // nothing, and neither of these does.
            onClick={() => setConfirming(true)}
            className={tenant.is_active ? "rounded-sm" : undefined}
          >
            {tenant.is_active ? "Deactivate" : "Reactivate"}
          </Button>
        </div>
      </div>

      <TenantForm
        open={editing}
        tenant={tenant}
        onSaved={() => {
          setEditing(false);
          router.refresh();
        }}
        onCancel={() => setEditing(false)}
      />

      {/*
        The confirmation (node 1197-3095), with the design's LAYOUT and its
        words corrected.

        The drawing titles this "Delete Tenant?" and its button "Yes, Delete".
        Nothing is deleted: `tenants` is ON DELETE RESTRICT and a merchant with
        sales keeps them. Shipping those words would promise an erasure that
        never happens, and the tenant would still be sitting in the list
        afterwards — an admin would reasonably conclude the action failed. The
        design's own body text already describes deactivation.

        The dialog itself is the SHARED one (FR-185): this screen had the first
        implementation and no longer owns it, so the pattern has one definition
        rather than a copy per destructive action.

        ONE DIALOG, TWO VOCABULARIES. It now guards reactivation as well, and
        the copy switches with the direction — reusing the deactivation's words
        would tell an admin they were about to revoke the access they are in
        fact restoring, which is worse than no dialog because it would be read
        and believed.

        Its TONE does not switch, and that is a chosen cost rather than an
        oversight: a constructive action wears a destructive warning triangle,
        and `ConfirmDestructiveDialog` now names an action it no longer only
        serves. A `tone` prop was considered and declined — one call site does
        not justify a second shape. If a third non-destructive confirmation
        appears, that is the moment to revisit; one exception is a choice, two
        is a pattern.
      */}
      <ConfirmDestructiveDialog
        open={confirming}
        title={tenant.is_active ? "Deactivate tenant?" : "Reactivate tenant?"}
        description={
          tenant.is_active ? (
            <>
              This immediately revokes access for everyone on{" "}
              <span className="font-medium text-foreground">{tenant.name}</span>
              . Its sales history is kept, and you can reactivate it later.
            </>
          ) : (
            <>
              Everyone on{" "}
              <span className="font-medium text-foreground">{tenant.name}</span>{" "}
              can sign in and record sales again straight away.
            </>
          )
        }
        confirmLabel={tenant.is_active ? "Yes, deactivate" : "Yes, reactivate"}
        pendingLabel={tenant.is_active ? "Deactivating…" : "Reactivating…"}
        pending={pending}
        error={refusal.unplaced}
        onConfirm={toggleActive}
        onCancel={() => {
          // Forgotten on the way out, so the next confirmation starts clean.
          refusal.clear();
          setConfirming(false);
        }}
      />
    </div>
  );
}
