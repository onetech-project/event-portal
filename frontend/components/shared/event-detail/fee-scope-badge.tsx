import { feeScopeVariant } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import type { FeeScope } from "@/types/payment/fee";

/**
 * Says which fees a row belongs to (spec 027 FR-228).
 *
 * It exists because the Fee tab lists two kinds of row in one table, and
 * without a marker "PPN" and "Service fee" look like peers when one of them
 * cannot be touched here and applies to every event in the product.
 */
export function FeeScopeBadge({ scope }: { scope: FeeScope }) {
  if (scope === "GLOBAL") {
    return (
      <Badge variant={feeScopeVariant("GLOBAL")} title="Applied to every event">
        Platform
      </Badge>
    );
  }
  return (
    <Badge
      variant={feeScopeVariant("EVENT")}
      title="Applied to this event only"
    >
      This event
    </Badge>
  );
}
