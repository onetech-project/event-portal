import React from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";

interface DataTableSkeletonProps {
  columnCount?: number;
  rowCount?: number;
}

export function DataTableSkeleton({
  columnCount = 6,
  rowCount = 5,
}: DataTableSkeletonProps) {
  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="overflow-x-auto rounded-xl border border-primary/10 bg-card/50 backdrop-blur-sm">
        <Table>
          <TableHeader>
            <TableRow className="bg-linear-to-r from-transparent via-primary/3 to-transparent">
              {Array.from({ length: columnCount }).map((_, i) => (
                <TableHead key={i}>
                  <Skeleton className="h-4 w-24 bg-primary/10" />
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {Array.from({ length: rowCount }).map((_, rowIndex) => (
              <TableRow key={rowIndex}>
                {Array.from({ length: columnCount }).map((_, colIndex) => (
                  <TableCell key={colIndex}>
                    <Skeleton className="h-4 w-full max-w-30 bg-primary/[0.07]" />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="flex items-center justify-between gap-2 flex-wrap px-2">
        <Skeleton className="h-4 w-32 bg-primary/10" />
        <div className="flex items-center gap-4 lg:gap-6">
          <Skeleton className="h-4 w-24 hidden sm:block bg-primary/10" />
          <Skeleton className="h-4 w-16 bg-primary/10" />
          <div className="flex items-center gap-1">
            <Skeleton className="size-8 rounded-md bg-primary/10" />
            <Skeleton className="size-8 rounded-md bg-primary/10" />
            <Skeleton className="size-8 rounded-md bg-primary/10" />
            <Skeleton className="size-8 rounded-md bg-primary/10" />
          </div>
        </div>
      </div>
    </div>
  );
}
