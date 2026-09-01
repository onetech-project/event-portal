import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The panel's primary action, which is state-driven rather than static.
 *
 * While the order is pending there is nothing for a guest to press — payment
 * happens in their banking app, not here — so the control is inert and says what
 * the page is waiting for. Once the payment lands it becomes the way on to the
 * tickets. The page also forwards there on its own; the button is for the case
 * where a guest is looking at the screen rather than at a redirect.
 */
export function PrimaryAction({
  status,
  href,
}: Readonly<{ status: string; href: string }>) {
  if (status === "PAID") {
    return (
      <Link
        href={href}
        className={cn(buttonVariants({ size: "lg" }), "w-full")}
      >
        View your tickets
      </Link>
    );
  }

  return (
    <Button
      size="lg"
      disabled
      className="w-full disabled:bg-muted disabled:text-muted-foreground"
    >
      Waiting for payment…
    </Button>
  );
}
