"use client";

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "group/tabs flex gap-2 data-horizontal:flex-col",
        className,
      )}
      {...props}
    />
  );
}

const tabsListVariants = cva(
  "group/tabs-list inline-flex w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground group-data-horizontal/tabs:h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none",
  {
    variants: {
      variant: {
        default: "bg-muted",
        line: "gap-1 bg-transparent",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function TabsList({
  className,
  variant = "default",
  children,
  ...props
}: TabsPrimitive.List.Props & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      // Ensure flex-col for vertical and relative for the indicator positioning
      className={cn(
        tabsListVariants({ variant }),
        "relative z-0 flex",
        className,
      )}
      {...props}
    >
      {children}
      <TabsPrimitive.Indicator
        className={cn(
          "absolute transition-all duration-300 ease-in-out",

          // Colors & Layering
          "group-data-[variant=default]/tabs-list:bg-accent group-data-[variant=default]/tabs-list:rounded-md group-data-[variant=default]/tabs-list:z-[-1]",
          "group-data-[variant=line]/tabs-list:bg-primary group-data-[variant=line]/tabs-list:z-20",

          // HORIZONTAL SETTINGS
          "data-[orientation=horizontal]:bottom-0 data-[orientation=horizontal]:left-0",
          "data-[orientation=horizontal]:w-(--active-tab-width) data-[orientation=horizontal]:translate-x-(--active-tab-left)",
          "group-data-[variant=line]/tabs-list:data-[orientation=horizontal]:h-0.5",
          "group-data-[variant=default]/tabs-list:data-[orientation=horizontal]:h-[calc(100%-6px)] group-data-[variant=default]/tabs-list:data-[orientation=horizontal]:top-1/2 group-data-[variant=default]/tabs-list:data-[orientation=horizontal]:-translate-y-1/2",

          // VERTICAL SETTINGS (Up and Down Slide)
          "data-[orientation=vertical]:left-0 data-[orientation=vertical]:top-0",
          "data-[orientation=vertical]:h-(--active-tab-height) data-[orientation=vertical]:translate-y-(--active-tab-top)",

          // Width logic for Vertical side-line
          "group-data-[variant=line]/tabs-list:data-[orientation=vertical]:w-0.75",
          "group-data-[variant=default]/tabs-list:data-[orientation=vertical]:w-[calc(100%-6px)] group-data-[variant=default]/tabs-list:data-[orientation=vertical]:left-1/2 group-data-[variant=default]/tabs-list:data-[orientation=vertical]:-translate-x-1/2",
        )}
      />
    </TabsPrimitive.List>
  );
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        "gap-1.5 rounded-md border border-transparent px-2 py-1 text-sm font-medium focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:outline-ring text-foreground/60 hover:text-foreground relative inline-flex h-full flex-1 items-center justify-center whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 z-10",
        // The ACTIVE tab is BRAND, not plain foreground (FR-148, FR-166).
        // `--primary` is the app's brand on staff surfaces and the event's own
        // colour when it has one, so this single token carries both. The `line`
        // indicator underneath is already `bg-primary`; the label now matches it.
        // The `dark:` chain is restated because the staff theme is dark by
        // default — a `dark:` rule left on `text-foreground` would outrank the
        // unprefixed one everywhere it matters.
        "data-active:text-primary dark:data-active:text-primary cursor-pointer",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn("flex-1 text-sm outline-none", className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants };
