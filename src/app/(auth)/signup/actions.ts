"use server";

import { Prisma } from "../../../../generated/prisma/client";
import { redirect } from "next/navigation";
import { addHours } from "date-fns";
import { hashPassword } from "@/lib/auth/password";
import { createToken, hashToken } from "@/lib/auth/token";
import { sendVerificationEmail } from "@/lib/auth/verification-email";
import { appUrl } from "@/lib/config/environment";
import { db } from "@/lib/db/client";
import { escapeHtml } from "@/lib/email/html";
import { sendEmail } from "@/lib/email/send";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { signupSchema } from "@/lib/validation/auth";

export type SignupState = { error?: string };

export async function signup(_: SignupState, formData: FormData): Promise<SignupState> {
  const parsed = signupSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  if (!(await rateLimit([`signup:ip:${await clientIp()}`, 5, 3600]))) return { error: "登録の試行回数が上限に達しました。しばらく時間をおいてから再度お試しください。" };

  const { name, email, password, organizationName, organizationSlug } = parsed.data;
  if (await db.organization.findUnique({ where: { slug: organizationSlug }, select: { id: true } })) return { error: "企業URL用IDはすでに使用されています。" };
  // Hash before the lookup so registered and new emails take the same time.
  const passwordHash = await hashPassword(password);
  const existingUser = await db.user.findUnique({ where: { email }, select: { id: true, name: true, email: true, emailVerifiedAt: true } });
  if (existingUser) await notifyExistingAccount(existingUser);
  const token = createToken();
  let userTokenId = "";
  try {
    await db.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { name, email, passwordHash } });
      const organization = await tx.organization.create({
        data: { name: organizationName, slug: organizationSlug },
      });
      await tx.organizationMember.create({
        data: { userId: user.id, organizationId: organization.id, role: "OWNER" },
      });
      const userToken = await tx.userToken.create({
        data: { userId: user.id, purpose: "EMAIL_VERIFICATION", tokenHash: hashToken(token), expiresAt: addHours(new Date(), 24) },
      });
      userTokenId = userToken.id;
      await tx.auditLog.create({
        data: {
          organizationId: organization.id,
          actorId: user.id,
          action: "organization.created",
          entityType: "Organization",
          entityId: organization.id,
        },
      });
    });
  } catch (cause) {
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002") {
      return { error: "メールアドレスまたは企業URLがすでに使用されています。" };
    }
    throw cause;
  }

  const url = appUrl(`/verify-email/${token}`);
  const result = await sendEmail({
    idempotencyKey: `email-verification:${userTokenId}`, recipient: email, template: "email-verification",
    subject: "メールアドレスを確認してください",
    html: `<p>${escapeHtml(name)} 様</p><p>次のリンクから24時間以内にメールアドレスを確認してください。</p><p><a href="${escapeHtml(url)}">メールアドレスを確認する</a></p>`,
  });
  const query = new URLSearchParams({ email });
  if (process.env.NODE_ENV !== "production" && !result.sent) query.set("developmentUrl", url);
  redirect(`/verify-email/sent?${query}`);
}

// Respond exactly like a new signup so the form does not reveal which emails are registered (#9):
// the owner gets a fresh verification link if still unverified, otherwise a notice pointing to login and password reset.
async function notifyExistingAccount(user: { id: string; name: string; email: string; emailVerifiedAt: Date | null }): Promise<never> {
  const query = new URLSearchParams({ email: user.email });
  if (await rateLimit([`signup-existing:email:${hashToken(user.email)}`, 3, 3600])) {
    if (!user.emailVerifiedAt) {
      const result = await sendVerificationEmail(user);
      if (process.env.NODE_ENV !== "production" && !result.sent) query.set("developmentUrl", result.url);
    } else {
      await sendEmail({
        idempotencyKey: `existing-account:${user.id}:${createToken()}`, recipient: user.email, template: "existing-account",
        subject: "すでにアカウントが登録されています",
        html: `<p>${escapeHtml(user.name)} 様</p><p>このメールアドレスで新規登録が試みられましたが、アカウントはすでに登録されています。</p><p><a href="${escapeHtml(appUrl("/login"))}">ログインする</a></p><p>パスワードをお忘れの場合は、<a href="${escapeHtml(appUrl("/forgot-password"))}">パスワード再設定</a>から再設定してください。</p><p>心当たりがない場合は、このメールを破棄してください。</p>`,
      });
    }
  }
  redirect(`/verify-email/sent?${query}`);
}
