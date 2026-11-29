import { addHours } from "date-fns";
import { createToken, hashToken } from "@/lib/auth/token";
import { appUrl } from "@/lib/config/environment";
import { db } from "@/lib/db/client";
import { escapeHtml } from "@/lib/email/html";
import { sendEmail } from "@/lib/email/send";

// Issues a fresh 24-hour verification link (invalidating unused ones) and emails it.
export async function sendVerificationEmail(user: { id: string; name: string; email: string }) {
  const token = createToken();
  const userToken = await db.$transaction(async (tx) => {
    await tx.userToken.deleteMany({ where: { userId: user.id, purpose: "EMAIL_VERIFICATION", usedAt: null } });
    return tx.userToken.create({ data: { userId: user.id, purpose: "EMAIL_VERIFICATION", tokenHash: hashToken(token), expiresAt: addHours(new Date(), 24) } });
  });
  const url = appUrl(`/verify-email/${token}`);
  const result = await sendEmail({
    idempotencyKey: `email-verification:${userToken.id}`, recipient: user.email, template: "email-verification",
    subject: "メールアドレスを確認してください", html: `<p>${escapeHtml(user.name)} 様</p><p>次のリンクから24時間以内にメールアドレスを確認してください。</p><p><a href="${escapeHtml(url)}">メールアドレスを確認する</a></p>`,
  });
  return { sent: result.sent, url };
}
