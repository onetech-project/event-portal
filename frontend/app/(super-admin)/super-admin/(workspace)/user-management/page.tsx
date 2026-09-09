import { connection } from "next/server";

import { UserManagement } from "@/components/admin/users/user-management";
import { readListPage } from "@/lib/admin/list-page";
import { adminFetch } from "@/lib/server/api";
import type { StaffPage } from "@/types/points/admin";

/**
 * User management, the Super Admin's rendering (spec 027 FR-191).
 *
 * The SAME component as the Admin's page next door, under a wider permission
 * set: this list spans every event (FR-043), carries the EVENT column, leads its
 * filter row with the event (FR-202), and its role picker includes Admin
 * (FR-042). Two implementations would drift on exactly the parts that must
 * not.
 */
export default async function SuperAdminUserManagementPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // ───────────────────────────────────────────────────────────────────────────
  // THE REQUEST-TIME DEPENDENCY HAS TO BE STATED, AND A COOKIE READ DOES NOT
  // STATE IT.
  //
  // This page reads through `adminFetch`, which needs the caller's session. But
  // `readSessionToken` CATCHES the "outside a request scope" error and returns
  // null — deliberately, so a module importing it at build time does not fail
  // the build. The cost is that nothing marks this route dynamic, so Next
  // prerenders it, the API answers 401, and the BUILD dies.
  //
  // The sibling `/admin` pages avoid this by accident: their layout wraps
  // `BrandedWorkspace`, which reads a cookie WITHOUT a catch and opts the whole
  // subtree out. The Super Admin console has no such wrapper, because a Super
  // Admin acts on no event and has no colour to wear.
  //
  // So the dependency is declared here instead of inferred. Any future
  // super-admin page reading through `adminFetch` needs the same line.
  // ───────────────────────────────────────────────────────────────────────────
  await connection();

  const params = await searchParams;
  const { search, query } = readListPage(params);

  const status = typeof params.status === "string" ? params.status : undefined;
  const tenant =
    typeof params.tenant_id === "string" ? params.tenant_id : undefined;
  const booth =
    typeof params.booth_id === "string" ? params.booth_id : undefined;
  const event =
    typeof params.event_id === "string" ? params.event_id : undefined;

  const staff = await adminFetch<StaffPage>(`/super-admin/users${search}`);

  return (
    <div className="w-full p-4">
      <UserManagement
        scope="super-admin"
        staff={staff}
        query={query}
        status={status}
        tenant={tenant}
        booth={booth}
        event={event}
      />
    </div>
  );
}
