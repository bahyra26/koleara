import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    GMAIL_USER: v.optional(v.string()),
    GMAIL_APP_PASSWORD: v.optional(v.string()),
    GMAIL_FROM_NAME: v.optional(v.string()),
    BREVO_API_KEY: v.optional(v.string()),
    BREVO_SENDER_EMAIL: v.optional(v.string()),
    BREVO_SENDER_NAME: v.optional(v.string()),
    RESEND_API_KEY: v.optional(v.string()),
    RESEND_FROM_EMAIL: v.optional(v.string()),
    MIDTRANS_SERVER_KEY: v.optional(v.string()),
    MIDTRANS_CLIENT_KEY: v.optional(v.string()),
    MIDTRANS_IS_PRODUCTION: v.optional(v.string()),
    KOLEARA_ADMIN_KEY: v.optional(v.string()),
    KOLEARA_ADMIN_EMAILS: v.optional(v.string()),
    KOLEARA_ALLOW_DEMO_OTP: v.optional(v.string()),
    KOLEARA_STATIC_QRIS_URL: v.optional(v.string()),
    KOLEARA_STATIC_QRIS_MERCHANT: v.optional(v.string()),
    KOLEARA_APP_URL: v.optional(v.string()),
  },
});

export default app;
