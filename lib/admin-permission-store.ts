import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { ADMIN_PERMISSIONS, parseAdminPermissions, type AdminPermission } from "./admin-permissions";

/**
 * Permissions of a platform team member. A member with no stored row has full
 * access (the behaviour before restrictions existed). If the table cannot be
 * read the member also keeps full access: restrictions can only exist once a
 * row has been written, so an unreadable table means nobody is restricted yet.
 * Kept apart from lib/admin-auth.ts so lib/auth.ts can read it too.
 */
export async function getAdminPermissions(userId: string): Promise<AdminPermission[]> {
  try {
    await ensureSchema();
    const row = await prisma.platformAdminPermission.findUnique({ where: { userId } });
    return parseAdminPermissions(row?.permissions);
  } catch (error) {
    console.error("[admin-permissions] could not read permissions, defaulting to full access", error);
    return [...ADMIN_PERMISSIONS];
  }
}
