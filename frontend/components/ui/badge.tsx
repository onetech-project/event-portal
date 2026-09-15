import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/80",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80",
        destructive:
          "bg-destructive/10 text-destructive focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:focus-visible:ring-destructive/40 [a]:hover:bg-destructive/20",
        // Mirrors `destructive` above — a wash and coloured text, not a solid
        // fill: these are STATUS chips read at a glance down a column, and a
        // row of solid green blocks competes with the data beside them.
        //
        // `--success` rather than a palette green (spec 027 FR-183). The token
        // exists so "done" cannot be confused with an event's own brand colour;
        // `Button`'s success variant uses emerald directly, which is the same
        // value today but would drift if the token were ever retuned.
        success:
          "bg-success/10 border border-success/20 text-success focus-visible:ring-success/20 dark:bg-success/20 dark:focus-visible:ring-success/40 [a]:hover:bg-success/20",
        // `warning` and `info` mirror `success` exactly — a wash and coloured
        // text, never a solid fill. These three plus `destructive` are read as a
        // COLUMN of status chips (spec 027 FR-244), and a column of solid blocks
        // out-shouts the data beside it.
        //
        // Tokens, not palette classes, for the reason recorded at `--success` in
        // globals.css: an event's brand colour is whatever the organiser chose,
        // and a status must never be confusable with it.
        warning:
          "bg-warning/10 text-warning focus-visible:ring-warning/20 dark:bg-warning/20 dark:focus-visible:ring-warning/40 [a]:hover:bg-warning/20",
        info: "bg-info/10 text-info focus-visible:ring-info/20 dark:bg-info/20 dark:focus-visible:ring-info/40 [a]:hover:bg-info/20",
        // A CATEGORY colour, not a status one (spec 027 FR-258).
        //
        // On `--highlight`, the design's cyan, which globals.css already
        // describes as an accent that is deliberately NOT the brand and NOT a
        // meaning — it marks second and third place, a scanned ticket, an
        // attached proof. That is exactly what a classification badge needs:
        // visibly distinct without claiming something is good, waiting or
        // stopped, which is what `success`, `warning` and `destructive` say.
        accent:
          "bg-highlight/10 text-highlight focus-visible:ring-highlight/20 dark:bg-highlight/20 [a]:hover:bg-highlight/20",
        outline:
          "bg-muted/50 border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground",
        ghost:
          "hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props,
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  });
}

export { Badge, badgeVariants };
