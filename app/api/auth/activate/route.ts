import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { authCookieName, createSessionToken, SESSION_MAX_AGE_SECONDS } from "../../../../lib/auth";
import { hashPassword } from "../../../../lib/database";
import { getPasswordValidationError } from "../../../../lib/passwords";
import { consumeRateLimit, requestIdentifier } from "../../../../lib/rate-limit";
import { prisma } from "../../../../lib/prisma";
import { getTenantSubscriptionRow, invalidateUserCache } from "../../../../lib/tenant-subscription-row";
import { AWAITING_PAYMENT_STATUS } from "../../../../lib/subscription-access";

export const runtime = "nodejs";

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    token?: string;
    password?: string;
  };
  const token = body.token?.trim() || "";
  const password = body.password || "";

  if (!token) {
    return NextResponse.json({ message: "رابط التفعيل غير صالح" }, { status: 400 });
  }

  // Tokens are 256-bit random hex (brute force is infeasible), but this
  // still guards against using the endpoint as a resource-exhaustion
  // vector, matching the rate limiting already applied to login/forgot-
  // password/trial-signup.
  const rateLimit = await consumeRateLimit("activate", requestIdentifier(request, token), 10, 15 * 60 * 1000);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { message: "محاولات كثيرة. حاول مرة أخرى بعد قليل" },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } }
    );
  }

  const passwordError = getPasswordValidationError(password);
  if (passwordError) return NextResponse.json({ message: passwordError }, { status: 400 });

  const invite = await prisma.employeeInvite.findUnique({
    where: { tokenHash: hashToken(token) }
  });

  // code: "expired" lets the client offer an inline "send me a new link"
  // action (via /forgot-password, which already resends the right kind of
  // link for either purpose) instead of a dead-end error (pre-launch
  // audit finding). The message itself stays deliberately generic - it
  // still doesn't distinguish "never existed" from "expired" from
  // "already used", so it reveals nothing about the token beyond "it no
  // longer works".
  if (!invite || new Date(invite.expiresAt).getTime() < Date.now()) {
    return NextResponse.json({ message: "رابط التفعيل منتهي أو غير صالح", code: "expired" }, { status: 400 });
  }

  const existingAccount = await prisma.userAccount.findUnique({ where: { email: invite.email } });
  if (!existingAccount) {
    return NextResponse.json({ message: "رابط التفعيل منتهي أو غير صالح", code: "expired" }, { status: 400 });
  }

  // A token can only be consumed for the account state its purpose implies:
  // an activation token (employee, tenant-owner, or platform-admin invite)
  // sets a FIRST password on a brand-new account, while a password-reset
  // token replaces an existing one - neither can substitute for the other,
  // even though both flows land on this same endpoint.
  const isResetPurpose = invite.purpose === "password_reset";
  const accountAlreadyActivated = Boolean(existingAccount.passwordHash);
  if (isResetPurpose !== accountAlreadyActivated) {
    return NextResponse.json({ message: "رابط التفعيل منتهي أو غير صالح", code: "expired" }, { status: 400 });
  }

  // Resetting the password proves control of the same inbox the account's
  // failed-login lockout messaging points to for recovery - so a reset also
  // clears a self-inflicted lock (lockedAt set). An admin-set disable
  // (lockedAt empty) is a different, unrelated decision by that tenant's
  // owner/Linkly support and must not be silently undone by a password reset.
  const isSelfLocked = Boolean(existingAccount.disabled) && Boolean(existingAccount.lockedAt);
  const user = await prisma.userAccount.update({
    where: { email: invite.email },
    data: {
      passwordHash: hashPassword(password),
      sessionVersion: { increment: 1 },
      // A reset also ends a running wrong-password pause; an admin disable stays.
      failedLoginAttempts: 0,
      lockedAt: "",
      ...(isSelfLocked ? { disabled: 0 } : {})
    }
  });

  invalidateUserCache();
  await prisma.employeeInvite.deleteMany({ where: { email: invite.email } });

  const { passwordHash: _passwordHash, ...safeUser } = user;
  void _passwordHash;
  // A client who has to pay first goes straight to the payment instead of the dashboard, which is closed to them until then.
  const mustPay = user.role === "مالك الحساب" && (await getTenantSubscriptionRow(user.tenantId))?.status === AWAITING_PAYMENT_STATUS;
  const response = NextResponse.json({ user: safeUser, ...(mustPay ? { next: "/billing?start=1" } : {}) });
  response.cookies.set(authCookieName, createSessionToken(user.id, SESSION_MAX_AGE_SECONDS, user.sessionVersion), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS
  });

  return response;
}
