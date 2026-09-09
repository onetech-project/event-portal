"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { StatusAlert } from "@/components/ui/feedback";
import { formatDateTime } from "@/lib/format";
import { proofsForEntry } from "@/services/admin/ledger";
import type {
  LedgerEntry,
  LedgerSource,
  ProofLink,
} from "@/types/points/admin";

/** How each source reads to an admin. */
const SOURCE_LABELS: Record<LedgerSource, string> = {
  TENANT_SALE: "Sale",
  BOOTH_AWARD: "Booth award",
  ADMIN_ADJUSTMENT: "Adjustment",
};

/**
 * The point history (FR-108).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO MONETARY FIGURE APPEARS HERE, AND NONE COULD.
 *
 * The amount was discarded before the transaction row existed (FR-090), so a
 * dispute is settled by the PROOF IMAGE rather than by arithmetic against a
 * stored sum (A-28). What is shown instead is the rule in force when the figure
 * was produced — which is what keeps the arithmetic checkable after an admin
 * edits the configuration, and that is exactly when disputes arrive.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function LedgerTable({
  entries,
}: Readonly<{ entries: readonly LedgerEntry[] }>) {
  if (entries.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        No movements match these filters.
      </p>
    );
  }

  return (
    <ul className="space-y-3">
      {entries.map((entry) => (
        <li key={entry.id}>
          <LedgerRow entry={entry} />
        </li>
      ))}
    </ul>
  );
}

/** One movement, with its proof on demand. Unexported: rule 5 counts exports. */
function LedgerRow({ entry }: Readonly<{ entry: LedgerEntry }>) {
  const [proofs, setProofs] = useState<ProofLink[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const negative = entry.delta.trim().startsWith("-");

  const openProof = () => {
    startTransition(async () => {
      setError(null);
      const outcome = await proofsForEntry(entry.id);
      if (outcome.status === "success" && outcome.proofs) {
        setProofs(outcome.proofs);
        return;
      }
      setError(outcome.message ?? "The document could not be opened.");
    });
  };

  return (
    <Card>
      <CardContent className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <p className="font-medium">{entry.email}</p>
            <p className="text-xs text-muted-foreground">
              {SOURCE_LABELS[entry.source] ?? entry.source}
              {entry.tenant_name ? ` · ${entry.tenant_name}` : ""}
              {entry.booth_name ? ` · ${entry.booth_name}` : ""}
              {" · "}
              {formatDateTime(entry.created_at)}
            </p>
          </div>

          <p
            className={`text-lg font-semibold tabular-nums ${
              negative ? "text-destructive" : ""
            }`}
          >
            {negative ? "" : "+"}
            {entry.delta}
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-3">
          <div>
            <dt>Balance after</dt>
            <dd className="tabular-nums text-foreground">
              {entry.balance_after}
            </dd>
          </div>
          <div>
            <dt>By</dt>
            <dd className="text-foreground">{entry.created_by}</dd>
          </div>
          {entry.applied_step_amount && entry.applied_points_per_step ? (
            <div>
              {/*
                FR-104. Without the rule in force, the arithmetic becomes
                unverifiable the moment the configuration is edited — and that
                is precisely when someone asks why they got what they got.
              */}
              <dt>Rule applied</dt>
              <dd className="text-foreground">
                {entry.applied_points_per_step} per {entry.applied_step_amount}
              </dd>
            </div>
          ) : null}
        </dl>

        {entry.reason ? (
          <p className="rounded-md bg-muted/40 p-2 text-sm">{entry.reason}</p>
        ) : null}

        {error ? <StatusAlert>{error}</StatusAlert> : null}

        {entry.has_proof ? (
          proofs ? (
            <div className="space-y-1">
              {proofs.map((proof) => (
                <a
                  key={proof.id}
                  href={proof.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block text-sm underline underline-offset-2"
                >
                  Open the payment proof
                </a>
              ))}
              {/*
                Said out loud, because a link that silently stops working reads
                as a broken page. The lifetime IS the exposure window: the URL
                is an unauthenticated address for a private object (FR-094).
              */}
              <p className="text-xs text-muted-foreground">
                This link expires in a few minutes.
              </p>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={openProof}
            >
              {pending ? "Opening…" : "Show the payment proof"}
            </Button>
          )
        ) : null}
      </CardContent>
    </Card>
  );
}
