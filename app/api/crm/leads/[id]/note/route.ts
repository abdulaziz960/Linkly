import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth";
import { canAccessConversation } from "../../../../../../lib/permissions-server";
import { LEAD_NOTE_MAX, addLeadNote } from "../../../../../../lib/lead-timeline";
import { isTrustedOrigin } from "../../../../../../lib/origin-guard";
import { jsonError, jsonOk } from "../../../../_utils/json";

export const runtime = "nodejs";

/** Adds a private note to a customer, from the CRM panel or the conversation. Like a note in the inbox, it needs access to the conversation only. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  const { id } = await params;
  if (!(await canAccessConversation(user, id))) return jsonError("العميل غير موجود", 404);
  const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return jsonError("اكتب الملاحظة أولًا");
  if (text.length > LEAD_NOTE_MAX) return jsonError(`الملاحظة أطول من ${LEAD_NOTE_MAX} حرف`);
  const entry = await addLeadNote({ tenantId: user.tenantId, conversationId: id, text, actor: user.name });
  if (!entry) return jsonError("العميل غير موجود", 404);
  return jsonOk(entry);
}
