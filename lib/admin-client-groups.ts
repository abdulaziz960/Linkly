import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { isClientGroup, type ClientGroup, type ClientGroupMap } from "./client-groups";

/** Every classified client. If the table cannot be read they all show as unclassified; the client list still works. */
export async function getClientGroups(): Promise<ClientGroupMap> {
  try {
    await ensureSchema();
    const rows = await prisma.adminClientGroup.findMany({ select: { tenantId: true, clientGroup: true } });
    const groups: ClientGroupMap = {};
    for (const row of rows) if (isClientGroup(row.clientGroup)) groups[row.tenantId] = row.clientGroup;
    return groups;
  } catch (error) {
    console.error("[admin-client-groups] could not read client groups", error);
    return {};
  }
}

/** Classifies clients, or removes their classification (null). Nothing else about the client changes. */
export async function setClientGroup(tenantIds: string[], group: ClientGroup | null, updatedBy: string) {
  await ensureSchema();
  const ids = Array.from(new Set(tenantIds.filter((id) => typeof id === "string" && id)));
  if (!ids.length) return 0;
  if (!group) {
    await prisma.adminClientGroup.deleteMany({ where: { tenantId: { in: ids } } });
    return ids.length;
  }
  const updatedAt = new Date().toISOString();
  for (const tenantId of ids) {
    await prisma.adminClientGroup.upsert({
      where: { tenantId },
      create: { tenantId, clientGroup: group, updatedAt, updatedBy },
      update: { clientGroup: group, updatedAt, updatedBy }
    });
  }
  return ids.length;
}
