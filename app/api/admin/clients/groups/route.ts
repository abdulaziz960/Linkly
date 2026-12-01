import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../lib/admin-auth";
import { setClientGroup } from "../../../../../lib/admin-client-groups";
import { clientGroupLabel, isClientGroup } from "../../../../../lib/client-groups";
import { getSubscriptions } from "../../../../../lib/subscriptions";
import { recordAdminAction } from "../../../../../lib/admin-audit";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";
import { jsonError, jsonOk } from "../../../_utils/json";

export const runtime = "nodejs";

/** `{ tenantIds: string[], group: "audience" | "private" | null }` - classifies clients in the admin panel only. */
export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);

  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const body = (await request.json().catch(() => null)) as { tenantIds?: unknown; group?: unknown } | null;
  const tenantIds = Array.isArray(body?.tenantIds) ? body.tenantIds.filter((id): id is string => typeof id === "string") : [];
  const group = isClientGroup(body?.group) ? body.group : null;
  if (!tenantIds.length || (group === null && body?.group !== null)) return jsonError("حدد العملاء والتصنيف");
  if (tenantIds.length > 200) return jsonError("الحد الأقصى 200 عميل في المرة الواحدة");

  // Only real workspaces: an unknown id is ignored rather than stored.
  const known = new Set((await getSubscriptions()).map((subscription) => subscription.tenantId));
  const valid = tenantIds.filter((id) => known.has(id));
  if (!valid.length) return jsonError("لم يتم العثور على العملاء", 404);

  const count = await setClientGroup(valid, group, admin.name);
  await recordAdminAction(admin, "set-client-group", { type: "tenant", id: valid.join(",") }, JSON.stringify({ subject: `${count} عميل`, count, group: clientGroupLabel(group ?? undefined) }));
  return jsonOk({ count });
}
