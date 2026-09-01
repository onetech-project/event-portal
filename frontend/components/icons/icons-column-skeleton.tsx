"use client";

import { Skeleton } from "@/components/ui/skeleton";

/**
 * What the picker shows while its catalogue loads.
 *
 * Its own file because the picker's own is no longer exempt from the
 * one-component rule (frontend-architecture-refactor FR-028f, FR-033a): the exemption those rules
 * carry is for vendor-shaped primitives under `components/ui/`, and an
 * application component filed there was borrowing it.
 */
export function IconsColumnSkeleton() {
  return (
    <div className="flex flex-col gap-2 w-full">
      <Skeleton className="h-4 w-1/2 rounded-md" />
      <div className="grid grid-cols-5 gap-2 w-full">
        {Array.from({ length: 40 }).map((_, i) => (
          <Skeleton key={i} className="h-10 w-10 rounded-md" />
        ))}
      </div>
    </div>
  );
}
