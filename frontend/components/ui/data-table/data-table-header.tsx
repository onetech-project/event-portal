import { type Column, type RowData } from "@tanstack/react-table";

import { type DataTableFeatures } from "@/lib/data-table/features";
import { ArrowDown, ArrowUp, ChevronsUpDown, EyeOff } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface DataTableColumnHeaderProps<
  TData extends RowData,
  TValue,
> extends React.HTMLAttributes<HTMLDivElement> {
  column: Column<DataTableFeatures, TData, TValue>;
  title: string;
}

export function DataTableColumnHeader<TData extends RowData, TValue>({
  column,
  title,
  className,
}: DataTableColumnHeaderProps<TData, TValue>) {
  if (!column.getCanSort()) {
    return <div className={cn(className)}>{title}</div>;
  }

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={(props) => (
            <Button
              variant="outline"
              size="sm"
              className="-ml-3 h-7 border-transparent bg-transparent hover:border-primary/20 hover:bg-primary/5 data-[state=open]:border-primary/30 data-[state=open]:bg-primary/8"
              {...props}
            >
              <span>{title}</span>
              {column.getIsSorted() === "desc" ? (
                <ArrowDown data-icon="inline-end" />
              ) : column.getIsSorted() === "asc" ? (
                <ArrowUp data-icon="inline-end" />
              ) : (
                <ChevronsUpDown data-icon="inline-end" />
              )}
            </Button>
          )}
        ></DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="border-primary/10">
          <DropdownMenuItem onClick={() => column.toggleSorting(false)}>
            <ArrowUp />
            Asc
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => column.toggleSorting(true)}>
            <ArrowDown />
            Desc
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => column.toggleVisibility(false)}>
            <EyeOff />
            Hide
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
