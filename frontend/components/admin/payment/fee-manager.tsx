"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { FeeForm, trimPercent } from "@/components/admin/payment/fee-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, StatusAlert } from "@/components/ui/feedback";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ListPagination } from "@/components/admin/admin/list-pagination";
import { useAdminFees } from "@/hooks/admin/useAdminFees";
import { formatCurrency } from "@/lib/format";
import type { FeeAdminView } from "@/types/payment/fee";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { deleteFee } from "@/services/payment/save-fee";

/**
 * The fee list and the form beside it.
 *
 * One island rather than two, because picking a row is what decides which fee
 * the form is editing — the two halves share that selection and nothing else
 * needs it. The rows themselves are fetched on the server and handed in, one
 * page at a time (spec 021).
 */
export function FeeManager({ query }: { query: string }) {
  // Read from the cache the server dehydrated into the page (frontend-architecture-refactor
  // FR-005r), not handed down: one source, and one that can renew itself when
  // an operator returns to a tab they left open.
  const { data: fees } = useAdminFees(query);

  const router = useRouter();
  const [editing, setEditing] = useState<FeeAdminView | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Absent only if the hydrated entry was evicted and the refetch is still in
  // flight; on a normal load the cache is primed before the first render.
  if (!fees) return null;

  function remove(id: string) {
    setMessage(null);
    startTransition(async () => {
      const result = await deleteFee(id);
      // The keys the action named (FR-005b-i). A no-op on failure.
      applyInvalidations(result);
      if (result.status === "success") {
        if (editing?.id === id) setEditing(null);
        // Kept BESIDE `applyInvalidations`, not instead of it: invalidation
        // refreshes the hydrated list, and this refreshes what the page still
        // renders as a server prop. The two cover different halves (FR-005b-i).
        router.refresh();
        return;
      }
      setMessage(result.message ?? "The fee could not be deleted.");
    });
  }

  return (
    <>
      {message ? <StatusAlert>{message}</StatusAlert> : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <Card>
          <CardContent>
            {fees.items.length === 0 ? (
              <EmptyState>
                No fees yet — orders are charged the ticket subtotal only.
              </EmptyState>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Value</TableHead>
                    <TableHead>Active</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fees.items.map((fee) => (
                    <TableRow key={fee.id}>
                      <TableCell className="font-medium">{fee.name}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{fee.fee_type}</Badge>
                      </TableCell>
                      <TableCell>
                        {fee.fee_type === "PERCENT"
                          ? `${trimPercent(fee.value)}%`
                          : formatCurrency(fee.value)}
                      </TableCell>
                      <TableCell>{fee.is_active ? "Yes" : "No"}</TableCell>
                      <TableCell className="space-x-2 text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setEditing(fee)}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={() => remove(fee.id)}
                        >
                          Delete
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}

            <ListPagination
              page={fees.page}
              pageSize={fees.page_size}
              total={fees.total}
              totalPages={fees.total_pages}
            />
          </CardContent>
        </Card>

        {/* Remounted per selection, so the form's defaults follow the row. */}
        <FeeForm
          key={editing?.id ?? "new"}
          fee={editing}
          onDone={() => setEditing(null)}
        />
      </div>
    </>
  );
}
