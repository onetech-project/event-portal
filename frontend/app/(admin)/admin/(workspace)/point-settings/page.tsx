import { PointSettingsForm } from "@/components/admin/settings/point-settings-form";
import { PageHeading } from "@/components/ui/feedback";
import { adminFetch } from "@/lib/server/api";
import type { PointSettings } from "@/types/points/admin";

/**
 * Point Management — the event's point configuration (FR-065 to FR-074,
 * FR-211 to FR-217).
 *
 * Every event carries a complete configuration from the moment it exists
 * (FR-074), so this read never legitimately misses — a failure here is a bug,
 * not an empty state to render.
 *
 * No `max-w-*` wrapper: admin pages FILL the workspace (clarification of
 * 2026-09-04). The form constrains its own save bar instead, which is the one
 * element that would otherwise stretch to a silly width.
 */
export default async function PointSettingsPage() {
  const settings = await adminFetch<PointSettings>("/admin/point-settings");

  return (
    <div className="w-full max-w-4xl mx-auto p-4">
      <PageHeading
        title="Point Management"
        subtitle="Configure how visitors earn points across different activities and tenants during the event."
      />
      <PointSettingsForm settings={settings} />
    </div>
  );
}
