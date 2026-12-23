import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { getIntegrationSettings } from "../../../../lib/database";
import { listMyLinkedinPages } from "../../../../lib/linkedin";
import { selectLinkedinPage } from "../../../../lib/linkedin-pages";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { getTenantCompanyName, logAdminAction } from "../../../../lib/subscriptions";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

async function load() {
  const user = await getCurrentUser();
  if (!user) return { error: jsonError("يلزم تسجيل الدخول", 401) };
  if (!(await userHasViewPermission(user, "settings"))) return { error: jsonError("لا تملك صلاحية الوصول لإعدادات القنوات.", 403) };
  const settings = await getIntegrationSettings("linkedin", user.tenantId);
  // Not signed in to LinkedIn yet: nothing to choose from, which is not an error.
  if (!settings.accessToken?.trim()) return { user, settings, pages: [] };
  try {
    return { user, settings, pages: await listMyLinkedinPages(settings) };
  } catch (error) {
    console.error("LinkedIn pages: could not list them", error);
    return { error: jsonError("تعذر جلب صفحاتك من لينكد إن. أعد ربط لينكد إن ثم حاول مجددًا.", 502) };
  }
}

/** The Company Pages the connected LinkedIn member administers. */
export async function GET() {
  const loaded = await load();
  if (loaded.error) return loaded.error;
  return jsonOk({ pages: loaded.pages.map(({ id, name }) => ({ id, name })), selectedId: loaded.settings.linkedinOrgId });
}

/** Connects the chosen Page. Only one the member administers is accepted. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null) as { pageId?: unknown } | null;
  const loaded = await load();
  if (loaded.error) return loaded.error;
  const page = loaded.pages.find((item) => item.id === body?.pageId);
  if (!page) return jsonError("هذه الصفحة ليست ضمن صفحات لينكد إن التي تديرها.", 400);
  const result = await selectLinkedinPage(loaded.settings, page);
  if (!result.ok) return jsonError(`هذه الصفحة مربوطة في مشروع آخر: ${result.usedBy}.`, 409);
  await logAdminAction(loaded.user.tenantId, await getTenantCompanyName(loaded.user.tenantId), `تم اختيار صفحة لينكد إن «${page.name}» بواسطة ${loaded.user.name}.`, "معلومة", "التكاملات");
  return jsonOk({ id: page.id, name: page.name });
}
