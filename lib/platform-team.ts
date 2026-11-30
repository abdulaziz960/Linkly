import { createHash, randomBytes, randomUUID } from "crypto";
import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { sendActivationEmail } from "./email";
import { invalidateUserCache } from "./tenant-subscription-row";

function nowTimestamp() {
  return new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Riyadh",
    numberingSystem: "latn",
    calendar: "gregory"
  }).format(new Date());
}

export async function getPlatformTeam() {
  await ensureSchema();
  return prisma.userAccount.findMany({
    where: { isPlatformAdmin: 1 },
    select: { id: true, name: true, email: true, createdAt: true, lastLoginAt: true, disabled: true },
    orderBy: { createdAt: "asc" }
  });
}

/**
 * Invites a brand-new platform team member. Deliberately refuses if the
 * email already has an account on the platform - silently upgrading an
 * existing account (which could belong to an unrelated tenant customer) to
 * platform admin just because someone typed that email into this form would
 * be a serious access-control mistake, not a convenience worth supporting.
 */
export async function invitePlatformAdmin(input: { name: string; email: string }, origin: string) {
  await ensureSchema();
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();

  if (!name) throw new Error("الاسم مطلوب");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("صيغة البريد الإلكتروني غير صحيحة");

  const existing = await prisma.userAccount.findUnique({ where: { email } });
  if (existing) throw new Error("هذا البريد مستخدم لحساب موجود على المنصة بالفعل");

  const now = new Date();
  const resetToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(resetToken).digest("hex");
  const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 3).toISOString();
  const userId = `user-platform-${createHash("sha256").update(email).digest("hex").slice(0, 10)}`;

  await prisma.$transaction([
    prisma.userAccount.create({
      data: {
        id: userId,
        name,
        email,
        passwordHash: "",
        role: "مالك الحساب",
        tenantId: "tenant-demo",
        isPlatformAdmin: 1,
        createdAt: nowTimestamp()
      }
    }),
    prisma.employeeInvite.deleteMany({ where: { email } }),
    prisma.employeeInvite.create({
      data: { id: `invite-${randomUUID()}`, email, tokenHash, expiresAt, createdAt: now.toISOString(), purpose: "employee_activation" }
    })
  ]);

  const activationUrl = `${origin}/activate?token=${resetToken}`;
  const delivery = await sendActivationEmail({ to: email, name, activationUrl });

  return { delivery, userId };
}

export async function revokePlatformAdmin(id: string, requestingUserId: string) {
  await ensureSchema();
  if (id === requestingUserId) throw new Error("لا يمكنك إزالة صلاحيتك عن نفسك");

  const adminCount = await prisma.userAccount.count({ where: { isPlatformAdmin: 1 } });
  if (adminCount <= 1) throw new Error("لا يمكن إزالة آخر عضو في فريق المنصة");

  const target = await prisma.userAccount.findUnique({ where: { id } });
  if (!target || target.isPlatformAdmin !== 1) throw new Error("العضو غير موجود");

  // Their account lives inside Linkly's own workspace, so removing them from the team must close it too:
  // signed out everywhere, no further sign-in, and no more message notifications on their devices.
  await prisma.$transaction([
    prisma.userAccount.update({ where: { id }, data: { isPlatformAdmin: 0, disabled: 1, lockedAt: "", sessionVersion: { increment: 1 } } }),
    prisma.pushSubscription.deleteMany({ where: { userId: id } })
  ]);
  invalidateUserCache();
}

/**
 * Suspends or reactivates a team member's account. Suspending also invalidates
 * every session they have (sessionVersion bump) so access stops immediately.
 * Guards: not yourself, and never the last active member who can manage the team.
 */
export async function setPlatformAdminDisabled(id: string, disabled: boolean, requestingUserId: string, teamManagerIds: string[]) {
  await ensureSchema();
  if (disabled && id === requestingUserId) throw new Error("لا يمكنك إيقاف حسابك بنفسك");

  const target = await prisma.userAccount.findUnique({ where: { id } });
  if (!target || target.isPlatformAdmin !== 1) throw new Error("العضو غير موجود");

  if (disabled) {
    const activeManagers = await prisma.userAccount.count({ where: { id: { in: teamManagerIds }, isPlatformAdmin: 1, disabled: 0 } });
    const targetIsActiveManager = teamManagerIds.includes(id) && target.disabled === 0;
    if (targetIsActiveManager && activeManagers <= 1) throw new Error("لا يمكن إيقاف آخر عضو نشط يملك صلاحية إدارة الفريق");
  }

  await prisma.userAccount.update({
    where: { id },
    data: disabled ? { disabled: 1, sessionVersion: { increment: 1 } } : { disabled: 0 }
  });
  invalidateUserCache();
}

/** Signs a member out everywhere by invalidating all their session tokens. */
export async function revokePlatformAdminSessions(id: string, requestingUserId: string) {
  await ensureSchema();
  if (id === requestingUserId) throw new Error("لإنهاء جلستك الحالية استخدم تسجيل الخروج");
  const target = await prisma.userAccount.findUnique({ where: { id } });
  if (!target || target.isPlatformAdmin !== 1) throw new Error("العضو غير موجود");
  await prisma.userAccount.update({ where: { id }, data: { sessionVersion: { increment: 1 } } });
  invalidateUserCache();
}
