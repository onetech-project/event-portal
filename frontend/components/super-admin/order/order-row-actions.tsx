"use client";

import { useState, useTransition } from "react";
import {
  DownloadIcon,
  EllipsisVerticalIcon,
  HistoryIcon,
  MailIcon,
} from "lucide-react";

import { OrderPaymentPanel } from "@/components/super-admin/payment/order-payment-panel";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusAlert } from "@/components/ui/feedback";
import {
  type DocumentKind,
  downloadFilename,
  fetchOrderDocument,
  saveBlob,
} from "@/lib/download";
import { resendTicketEmail } from "@/services/order/resend-email";

type Props = {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  /** A registration reached PAID without a payment, so it has no receipt. */
  isRegistration: boolean;
};

/**
 * The things an operator can do to an order from the list.
 *
 * A client island on an otherwise server-rendered table
 * (frontend-architecture-refactor FR-030): the payment panel is a dialog, the
 * resend needs to report back in place, and a download has to hand bytes to the
 * browser — none of which survives a page-level navigation. Everything around
 * it — the rows, the filters, the totals — is rendered on the server.
 */
export function OrderRowActions({
  orderId,
  orderNumber,
  orderStatus,
  isRegistration,
}: Props) {
  const [inspecting, setInspecting] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  // Which document this row is currently fetching, if any. Scoped to the row
  // because the island is per-row: a receipt download never blocks an e-ticket,
  // and a second press of the SAME item is dropped rather than queued, so the
  // operator gets one file per press (spec 026 FR-017).
  const [downloading, setDownloading] = useState<DocumentKind | null>(null);

  function resend() {
    setNotice(null);
    startTransition(async () => {
      const result = await resendTicketEmail(orderId);
      setNotice({
        tone: result.status === "success" ? "success" : "error",
        text: result.message ?? "The tickets were sent again.",
      });
    });
  }

  function download(kind: DocumentKind) {
    if (downloading) return;
    setNotice(null);
    setDownloading(kind);
    startTransition(async () => {
      try {
        const result = await fetchOrderDocument(orderId, kind);
        if (!result.ok) {
          // FR-019. A download that fails says so and leaves no file behind — a
          // half-written PDF an operator carries to the door is worse than none.
          setNotice({ tone: "error", text: result.message });
          return;
        }
        // The server names the file; the fallback only covers a proxy that
        // strips Content-Disposition, and still identifies the order.
        saveBlob(
          result.blob,
          downloadFilename(result.filename, `${kind}-${orderNumber}.pdf`),
        );
        // Deliberately no success notice: the browser's own download indicator
        // already confirms it, and an alert would be the second thing saying so.
      } finally {
        setDownloading(null);
      }
    });
  }

  const paid = orderStatus === "PAID";

  return (
    <>
      {/*
        The trigger names the order it acts on — "Actions" alone repeats once per
        row and identifies nothing.
      */}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon" />}
          aria-label={`Actions for ${orderNumber}`}
        >
          <EllipsisVerticalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="whitespace-nowrap w-fit">
          <DropdownMenuItem onClick={() => setInspecting(true)}>
            <HistoryIcon />
            Payment history
          </DropdownMenuItem>

          {/* Only a PAID order has tickets to resend. */}
          {paid ? (
            <DropdownMenuItem disabled={pending} onClick={resend}>
              <MailIcon />
              Resend email
            </DropdownMenuItem>
          ) : null}

          {/*
            FR-005. The downloads must not be mistaken for the resend: a resend
            mails the buyer, a download sends nothing and hands the operator the
            file. Inside the menu the separator and the "Download" verb carry
            that distinction. Same PAID gate as the resend — an unsettled order
            has no documents.
          */}
          {paid ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={downloading !== null}
                onClick={() => download("tickets")}
              >
                <DownloadIcon />
                {downloading === "tickets"
                  ? "Preparing e-ticket…"
                  : "Download e-ticket"}
              </DropdownMenuItem>
            </>
          ) : null}

          {/*
            FR-004. No receipt item for a registration: it reached PAID without a
            payment, so there is no proof of payment to hand out. The row's
            Registration badge already explains the absence, which is why this
            omits the item rather than showing a disabled one an operator would
            keep pressing.
          */}
          {paid && !isRegistration ? (
            <DropdownMenuItem
              disabled={downloading !== null}
              onClick={() => download("receipt")}
            >
              <DownloadIcon />
              {downloading === "receipt"
                ? "Preparing receipt…"
                : "Download receipt"}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {notice ? (
        <div className="mt-2">
          <StatusAlert tone={notice.tone === "success" ? "success" : undefined}>
            {notice.text}
          </StatusAlert>
        </div>
      ) : null}

      {inspecting ? (
        <OrderPaymentPanel
          orderId={orderId}
          orderNumber={orderNumber}
          orderStatus={orderStatus}
          open
          onOpenChange={(next) => {
            if (!next) setInspecting(false);
          }}
        />
      ) : null}
    </>
  );
}
