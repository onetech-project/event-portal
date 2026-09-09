import { UserManagement } from "@/components/admin/users/user-management";
import { readListPage } from "@/lib/admin/list-page";
import { adminFetch } from "@/lib/server/api";
import type { StaffPage } from "@/types/points/admin";

/**
 * User management, the event Admin's rendering (spec 027 FR-191).
 *
 * A server component: the listing is a READ, and a read renders its page
 * (Principle X). The event is never named here — the API takes it from the
 * session, which is what confines an Admin to their own (FR-044) and makes
 * another event's staff unaddressable.
 *
 * ONE surface, two permission sets. The Super Admin's twin next door renders
 * the same component with `scope="super-admin"`; the differences are the EVENT
 * column and the event filter that leads its row (FR-202), and they live in the
 * component rather than in two copies of this page (FR-191).
 */
export default async function UserManagementPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const { search, query } = readListPage(params);

  // Forwarded as-is: `readListPage` already carries every filter through to the
  // API, so these are only what the CONTROLS need to render their current
  // choice.
  const status = typeof params.status === "string" ? params.status : undefined;
  const tenant =
    typeof params.tenant_id === "string" ? params.tenant_id : undefined;
  const booth =
    typeof params.booth_id === "string" ? params.booth_id : undefined;

  const staff = await adminFetch<StaffPage>(`/admin/users${search}`);

  return (
    <div className="w-full p-4">
      <UserManagement
        scope="admin"
        staff={staff}
        query={query}
        status={status}
        tenant={tenant}
        booth={booth}
      />
    </div>
  );
}
