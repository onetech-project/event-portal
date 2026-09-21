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
      // PASSED THROUGH, not only stamped as a data attribute.
      //
      // This prop was destructured out of `props` and used ONLY for
      // `data-orientation`, so Base UI's own orientation context never learned
      // about it: a caller asking for `vertical` got a root labelled vertical
      // and CHILDREN still reporting horizontal, with the indicator and the
      // arrow-key navigation both running the wrong way.
      //
      // It went unnoticed because every caller until 2026-09-11 was horizontal,
      // where the label happened to agree with the default. The event detail's
      // rail is the first vertical one (spec 027 FR-237).
      orientation={orientation}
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
        /*
          A DARK TRACK WITH A BORDER (design node 2157-3128, 2026-09-10).

          It was `bg-muted`, a lifted grey. The design draws the track DARKER
          than the card it sits on, with a hairline border, so the raised pill
          behind the active tab is what catches the light.

          Tokens rather than the drawing's hex: staff may switch to light
          (`ThemeToggle` is in every staff header), and `#0a0c10` would render an
          almost invisible control there. Each token is within ~3/255 per channel
          of what is drawn.

          `p-1` and the auto height override the base's `p-[3px]` and `h-8`,
          which stay as they are for `line`.
        */
        default:
          "bg-background border border-border p-1 group-data-horizontal/tabs:h-auto",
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
          // The raised pill behind the active tab. `--input` rather than `--accent`:
          // the design draws it lighter than the accent surface, and `input` is
          // the token that matches (2026-09-10).
          "group-data-[variant=default]/tabs-list:bg-input group-data-[variant=default]/tabs-list:rounded-md group-data-[variant=default]/tabs-list:z-[-1] group-data-[variant=default]/tabs-list:shadow-[0_1px_1px_rgb(0_0_0/0.05)]",
          "group-data-[variant=line]/tabs-list:bg-primary group-data-[variant=line]/tabs-list:z-20",

          // HORIZONTAL SETTINGS
          "data-[orientation=horizontal]:bottom-0 data-[orientation=horizontal]:left-0",
          "data-[orientation=horizontal]:w-(--active-tab-width) data-[orientation=horizontal]:translate-x-(--active-tab-left)",
          "group-data-[variant=line]/tabs-list:data-[orientation=horizontal]:h-0.5",
          "group-data-[variant=default]/tabs-list:data-[orientation=horizontal]:h-[calc(100%-8px)] group-data-[variant=default]/tabs-list:data-[orientation=horizontal]:top-1/2 group-data-[variant=default]/tabs-list:data-[orientation=horizontal]:-translate-y-1/2",

          // VERTICAL SETTINGS (Up and Down Slide)
          "data-[orientation=vertical]:left-0 data-[orientation=vertical]:top-0",
          "data-[orientation=vertical]:h-(--active-tab-height) data-[orientation=vertical]:translate-y-(--active-tab-top)",

          // Width logic for Vertical side-line
          "group-data-[variant=line]/tabs-list:data-[orientation=vertical]:w-0.75",
          "group-data-[variant=default]/tabs-list:data-[orientation=vertical]:w-[calc(100%-8px)] group-data-[variant=default]/tabs-list:data-[orientation=vertical]:left-1/2 group-data-[variant=default]/tabs-list:data-[orientation=vertical]:-translate-x-1/2",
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
        "gap-1.5 rounded-md border border-transparent px-2 py-1 text-sm font-medium focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:outline-ring text-foreground/60 hover:text-foreground relative inline-flex h-full w-full flex-1 items-center justify-center whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 z-10",
        "cursor-pointer",

        /*
          ─────────────────────────────────────────────────────────────────────
          THE TWO VARIANTS WANT DIFFERENT ACTIVE LABELS, SO EACH RULE IS SCOPED.

          This was ONE unscoped rule — `data-active:text-primary` — and it is
          FR-148/FR-166's requirement for `line`: the active label is BRAND,
          matching the `bg-primary` indicator beneath it. `--primary` is the
          app's brand on staff surfaces and the event's own colour when it has
          one, so the single token carries both.

          The `default` variant draws a raised pill instead and wants a plain
          light label on it (design node 2157-3128). Repainting the trigger
          outright would have applied that to `line` too and silently dropped a
          requirement two other screens depend on — so both rules now name the
          variant they belong to, via the list's `data-variant`.

          The `dark:` chain is restated on each because the staff theme is dark
          by default: a `dark:` rule left on `text-foreground` would outrank the
          unprefixed one everywhere it matters.
          ─────────────────────────────────────────────────────────────────────
        */
        "group-data-[variant=line]/tabs-list:data-active:text-primary dark:group-data-[variant=line]/tabs-list:data-active:text-primary",

        "group-data-[variant=default]/tabs-list:px-4 group-data-[variant=default]/tabs-list:py-1.5",
        "group-data-[variant=default]/tabs-list:text-muted-foreground",
        "group-data-[variant=default]/tabs-list:data-active:text-foreground dark:group-data-[variant=default]/tabs-list:data-active:text-foreground",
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
