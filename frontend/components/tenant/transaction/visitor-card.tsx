"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { TicketScan } from "@/types/points/tenant";

/**
 * Who is being credited (FR-077).
 *
 * The email is behind an explicit expand control and NOT on the face of the
 * card. A till stands in front of a queue: an address printed at eye level is
 * disclosed to whoever is next in line, and the cashier does not need it to
 * take the money — they need it only to answer "is this the right account?"
 * when a visitor asks.
 *
 * A ticket with no registered address gets a placeholder rather than a blank.
 * The API generates a real-looking one so points always have a key
 * (`ticket-<id>@ticket.invalid`), and showing that string to a cashier would
 * have them read it back to a visitor as if it were theirs — hence
 * `email_is_placeholder`, and hence this component never renders the string
 * when the flag is set.
 */
export function VisitorCard({ scan }: Readonly<{ scan: TicketScan }>) {
  const [showEmail, setShowEmail] = useState(false);

  return (
    <Card>
      <CardContent className="space-y-3">
        <div>
          <p className="text-xs text-muted-foreground">Visitor</p>
          <p className="text-lg font-semibold">{scan.visitor_name}</p>
        </div>

        <div>
          <p className="text-xs text-muted-foreground">Ticket</p>
          <p className="font-mono tracking-widest">{scan.ticket_code}</p>
        </div>

        <div>
          {showEmail ? (
            <>
              <p className="text-xs text-muted-foreground">Registered email</p>
              <p className="break-all text-sm">
                {scan.email_is_placeholder ? (
                  <span className="text-muted-foreground">
                    No email registered for this ticket
                  </span>
                ) : (
                  scan.email
                )}
              </p>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowEmail(true)}
            >
              Show email
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
