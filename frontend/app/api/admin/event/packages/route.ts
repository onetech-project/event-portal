import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { PackageAdminView } from "@/types/ticket/package";

/**
 * The event Admin's own packages (spec 027 FR-231, FR-245).
 *
 * The sibling of `../ticket-types/route.ts` — see there for why the Admin
 * workspace needed its own read rather than borrowing the Super Admin's.
 *
 * NO `event_id` PARAMETER: the API route forces the event from the session.
 */
export async function GET() {
  return proxyRead(() => adminFetch<PackageAdminView[]>("/admin/packages"));
}
