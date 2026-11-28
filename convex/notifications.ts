import { v } from "convex/values";
import { env, internalAction } from "./_generated/server";
import { escapeHtml } from "../lib/validators";

export function isVerifiedResendFromConfigured(): boolean {
  const from = env.RESEND_FROM_EMAIL?.trim().toLowerCase() ?? "";
  return Boolean(from) && !from.includes("onboarding@resend.dev");
}

export const sendTransactionalEmail = internalAction({
  args: {
    to: v.string(),
    subject: v.string(),
    html: v.string(),
    text: v.optional(v.string()),
  },
  returns: v.object({
    sent: v.boolean(),
    skipped: v.optional(v.boolean()),
    error: v.optional(v.string()),
  }),
  handler: async (_ctx, args) => {
    const apiKey = env.RESEND_API_KEY?.trim();
    if (!apiKey || !isVerifiedResendFromConfigured()) {
      return { sent: false, skipped: true };
    }

    const from = env.RESEND_FROM_EMAIL!.trim();
    const safeSubject = args.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 180);

    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [args.to.replace(/[\r\n]+/g, "").trim()],
          subject: safeSubject,
          html: args.html,
          ...(args.text ? { text: args.text } : {}),
        }),
      });

      if (!res.ok) {
        const errBody = await res.text();
        return {
          sent: false,
          error: `Resend HTTP ${res.status}: ${errBody.slice(0, 200)}`,
        };
      }

      return { sent: true };
    } catch (error) {
      return {
        sent: false,
        error: error instanceof Error ? error.message : "Failed to send email",
      };
    }
  },
});

export function buildOtpEmailHtml(params: {
  code: string;
  mode: "login" | "signup";
  name?: string;
}): { subject: string; html: string; text: string } {
  const cleanName = params.name?.trim();
  const safeGreeting = cleanName
    ? `Hello ${escapeHtml(cleanName)},`
    : "Hello ITS Student,";
  const plainGreeting = cleanName ? `Hello ${cleanName},` : "Hello ITS Student,";
  const actionLabel =
    params.mode === "signup"
      ? "create your KOLEARA account"
      : "sign in to KOLEARA";
  const safeCode = escapeHtml(params.code);
  const subject = `[KOLEARA] ITS Verification OTP: ${params.code.replace(/[^\d]/g, "")}`;
  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; color: #263238;">
      <h2 style="color: #285B7B; margin-bottom: 8px;">KOLEARA — ITS Email Verification</h2>
      <p>${safeGreeting}</p>
      <p>Use this 6-digit code to ${actionLabel}:</p>
      <div style="background: #E5EFF4; border: 1px solid #8FB5CD; border-radius: 12px; padding: 16px; text-align: center; margin: 20px 0;">
        <span style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #285B7B;">${safeCode}</span>
      </div>
      <p style="font-size: 13px; color: #5B686D;">
        This code expires in <strong>10 minutes</strong>. Never share this code with anyone.
      </p>
      <p style="font-size: 12px; color: #A3ADB1; margin-top: 20px;">
        ITS Outlook tip: if this email lands in Junk, mark it as "Not Junk" so future session alerts reach your Inbox.
      </p>
    </div>
  `.trim();
  const text = `${plainGreeting}\n\nYour KOLEARA OTP code to ${actionLabel}: ${params.code}\nValid for 10 minutes.`;
  return { subject, html, text };
}
