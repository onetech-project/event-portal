import { type ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";

/**
 * One of Point Management's three cards: icon, heading, description, contents,
 * and an optional control on the right of the header (FR-217).
 *
 * A component rather than repeated markup because all three cards wear the same
 * chrome and the design draws them identically — three copies would drift on
 * exactly the spacing that makes them read as a set.
 *
 * It is NOT in `components/ui/`. That directory is exempt from the
 * one-component and max-lines rules, and the config says why: the exemption is
 * for generated shadcn primitives and is to be earned rather than borrowed. This
 * is an application component about this screen.
 *
 * NO `"use client"`, deliberately. It attaches no handler and touches no browser
 * API — it renders the props it is given. The census's rule is that a directive
 * must name the capability that earns it, and a file that only renders props
 * pushes its subtree into the bundle for nothing. Its callers are client
 * components; that is their business, not this file's.
 */
export function SettingsSection({
  icon,
  title,
  description,
  action,
  children,
}: Readonly<{
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  children: ReactNode;
}>) {
  return (
    <Card className="p-0">
      <CardContent className="space-y-4 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
              {icon}
            </span>
            <div>
              <h2 className="text-lg font-semibold">{title}</h2>
              <p className="text-sm text-muted-foreground">{description}</p>
            </div>
          </div>
          {action}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}
