import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { SocialPlatform } from "@/types/event/event";

export async function GET() {
  return proxyRead(() =>
    adminFetch<SocialPlatform[]>("/super-admin/social-media"),
  );
}
