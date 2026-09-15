"use client";

import { useState } from "react";

import { FeeTab } from "@/components/shared/event-detail/fee-tab";
import { FeeFormDialog } from "@/components/shared/event-detail/fee-form-dialog";
import { Button } from "@/components/ui/button";
import type { FeeSurface } from "@/services/payment/save-event-fee";
import type { Page } from "@/types/common/paging";
import type { FeeAdminView } from "@/types/payment/fee";

/**
 * The Fee tab: the list, and the form beside it (spec 027 FR-228, FR-230).
 *
 * Owns only the selection — which row the form is editing — because that is the
 * one piece of state neither half holds alone. Everything else is the list's or
 * the form's.
 *
 * `onEdit` can never be handed a global row: `FeeTab` renders no Edit control on
 * one. The API refuses such a write independently, which is the guarantee; this
 * is the half that keeps the screen honest about it.
 */
export function FeeTabPanel({
  fees,
  surface,
  search,
  scope,
  feeType,
}: {
  fees: Page<FeeAdminView>;
  surface: FeeSurface;
  /** Prefixed filters from the address (FR-257). */
  search?: string;
  scope?: string;
  feeType?: string;
}) {
  const [editing, setEditing] = useState<FeeAdminView | null>(null);
  const [creating, setCreating] = useState(false);

  return (
    <div className="space-y-4">
      {/*
        THE FORM MOVED INTO A DIALOG (FR-257), so the table is full width.

        It used to sit permanently in a 340px second column: the table was never
        full width and an empty form took a third of the tab whether or not
        anyone was editing.
      */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
          New fee
        </Button>
      </div>

      <FeeTab
        fees={fees}
        surface={surface}
        search={search}
        scope={scope}
        feeType={feeType}
        onEdit={setEditing}
      />

      <FeeFormDialog
        fee={editing ?? undefined}
        surface={surface}
        open={creating || editing !== null}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />
    </div>
  );
}
