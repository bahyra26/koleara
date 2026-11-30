import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  action,
  env,
  internalMutation,
  mutation,
  query,
} from "./_generated/server";
import {
  generateNumericOtp,
  generateOpaqueSessionToken,
  isAdminRequestAuthorized,
  isDemoFallbackAllowed,
  mapUserDoc,
  OTP_COOLDOWN_MS,
  OTP_GLOBAL_MAX_PER_MINUTE,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MS,
  resolveActorUser,
  resolveSessionUser,
  SESSION_TTL_MS,
  verifyAdminKeyWithLockout,
} from "./lib/auth";
import {
  buildOtpEmailHtml,
  isTransactionalEmailConfigured,
  isVerifiedResendFromConfigured,
  resolveEmailProvider,
} from "./notifications";
import { languageValidator, roleValidator } from "./schema";
import {
  DEMO_OTP_CODE,
  extractCohortYearFromNrp,
  extractNrpFromItsEmail,
  ITS_STUDENT_EMAIL_REGEX,
  MAX_NAME_LENGTH,
  normalizeItsEmail,
  serviceResultValidator,
  tutorPayoutAccountObjectValidator,
  userObjectValidator,
  validateWhatsappNumber,
} from "./validators";
import { constantTimeStringEqual, sha256Hex } from "../lib/validators";

const sessionAuthDataValidator = v.object({
  user: userObjectValidator,
  sessionToken: v.string(),
  expiresAt: v.number(),
});

function isConfiguredAdminEmail(normalizedEmail: string): boolean {
  const raw = env.KOLEARA_ADMIN_EMAILS?.trim();
  if (!raw) return false;
  return raw
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
    .includes(normalizedEmail.toLowerCase());
}

export const listUsers = query({
  args: {
    role: v.optional(roleValidator),
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.array(userObjectValidator),
  handler: async (ctx, args) => {
    const admin = await isAdminRequestAuthorized(ctx, {
      sessionToken: args.sessionToken,
      adminKey: args.adminKey,
      nowMs: args.nowMs,
    });
    if (!admin.authorized) return [];
    const roleFilter = args.role;
    const rawRows =
      roleFilter === "learner" || roleFilter === "tutor"
        ? await ctx.db
            .query("users")
            .withIndex("by_role", (q) => q.eq("role", roleFilter))
            .order("desc")
            .take(2500)
        : await ctx.db.query("users").order("desc").take(2500);
    const rows =
      roleFilter === "admin"
        ? rawRows.filter((row) => Boolean(row.isAdmin || row.role === "admin"))
        : rawRows;
    return await Promise.all(
      rows.map((row) => mapUserDoc(ctx, row, { includePrivate: true })),
    );
  },
});

export const getUserById = query({
  args: {
    userId: v.string(),
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.union(userObjectValidator, v.null()),
  handler: async (ctx, args) => {
    const [actor, admin] = await Promise.all([
      resolveSessionUser(ctx, args.sessionToken, args.nowMs),
      isAdminRequestAuthorized(ctx, {
        sessionToken: args.sessionToken,
        adminKey: args.adminKey,
        nowMs: args.nowMs,
      }),
    ]);

    const isSelf = Boolean(actor && actor.appId === args.userId);
    if (!admin.authorized && !isSelf) {
      return null;
    }

    const row = await ctx.db
      .query("users")
      .withIndex("by_appId", (q) => q.eq("appId", args.userId))
      .first();
    if (!row) return null;

    return await mapUserDoc(ctx, row, { includePrivate: true });
  },
});

export const getMe = query({
  args: {
    sessionToken: v.string(),
    nowMs: v.optional(v.number()),
  },
  returns: v.union(userObjectValidator, v.null()),
  handler: async (ctx, args) => {
    const user = await resolveSessionUser(ctx, args.sessionToken, args.nowMs);
    if (!user) return null;
    return await mapUserDoc(ctx, user, { includePrivate: true });
  },
});

export const revokeExpiredSession = internalMutation({
  args: { sessionId: v.id("sessions") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const session = await ctx.db.get("sessions", args.sessionId);
    if (session && !session.revokedAt) {
      await ctx.db.patch("sessions", session._id, {
        revokedAt: Math.max(Date.now(), session.expiresAt),
      });
    }
    return null;
  },
});

export const deleteFailedOtpChallengeInternal = internalMutation({
  args: { challengeId: v.id("otpChallenges") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const doc = await ctx.db.get("otpChallenges", args.challengeId);
    if (doc && !doc.consumedAt) {
      await ctx.db.delete("otpChallenges", doc._id);
    }
    return null;
  },
});

export const createOtpChallengeInternal = internalMutation({
  args: {
    email: v.string(),
    mode: v.union(v.literal("login"), v.literal("signup")),
    name: v.optional(v.string()),
    code: v.string(),
    isDemoDelivery: v.boolean(),
  },
  returns: serviceResultValidator(
    v.object({
      challengeId: v.id("otpChallenges"),
      email: v.string(),
      expiresAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const normalized = normalizeItsEmail(args.email);
    if (!normalized || !ITS_STUDENT_EMAIL_REGEX.test(normalized)) {
      return {
        ok: false as const,
        code: "INVALID_EMAIL",
        error:
          "Use a 10-digit NRP followed by @student.its.ac.id (e.g. 5025261001@student.its.ac.id).",
      };
    }

    const existingUser = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", normalized))
      .first();

    if (args.mode === "login") {
      if (!existingUser) {
        return {
          ok: false as const,
          code: "USER_NOT_FOUND",
          error: "No account found for this ITS email. Please sign up first.",
        };
      }
      if (
        args.isDemoDelivery &&
        (existingUser.isAdmin || existingUser.role === "admin") &&
        Boolean(env.KOLEARA_ADMIN_KEY?.trim())
      ) {
        return {
          ok: false as const,
          code: "FORBIDDEN",
          error:
            "Admin accounts require verified email OTP delivery when KOLEARA_ADMIN_KEY is configured.",
        };
      }
    }

    if (args.mode === "signup") {
      const trimmedName = (args.name ?? "").trim();
      if (trimmedName.length < 2 || trimmedName.length > MAX_NAME_LENGTH) {
        return {
          ok: false as const,
          code: "INVALID_NAME",
          error: `Full name must be 2–${MAX_NAME_LENGTH} characters.`,
        };
      }
      if (existingUser) {
        return {
          ok: false as const,
          code: "EMAIL_EXISTS",
          error:
            "This ITS student email is already registered. Please sign in instead.",
        };
      }
    }

    const now = Date.now();
    const otpRateShards = 8;
    const maxPerShard = Math.ceil(OTP_GLOBAL_MAX_PER_MINUTE / otpRateShards);
    const minuteBucket = Math.floor(now / OTP_COOLDOWN_MS);
    let emailHash = 0;
    for (let i = 0; i < normalized.length; i += 1) {
      emailHash = (emailHash * 31 + normalized.charCodeAt(i)) >>> 0;
    }
    const shardKey = `otp-rate-shard-${minuteBucket}-${emailHash % otpRateShards}@student.its.ac.id`;

    const [recent, shardDoc] = await Promise.all([
      ctx.db
        .query("otpChallenges")
        .withIndex("by_email_and_createdAt", (q) => q.eq("email", normalized))
        .order("desc")
        .first(),
      ctx.db
        .query("otpChallenges")
        .withIndex("by_email_and_createdAt", (q) => q.eq("email", shardKey))
        .first(),
    ]);

    if (recent && now - recent.createdAt < OTP_COOLDOWN_MS && !recent.consumedAt) {
      const waitSec = Math.ceil((OTP_COOLDOWN_MS - (now - recent.createdAt)) / 1000);
      return {
        ok: false as const,
        code: "RATE_LIMITED",
        error: `Please wait ${waitSec}s before requesting another OTP code.`,
      };
    }

    if ((shardDoc?.attempts ?? 0) >= maxPerShard) {
      return {
        ok: false as const,
        code: "RATE_LIMITED",
        error: "Too many OTP requests right now. Please try again in a minute.",
      };
    }

    if (shardDoc) {
      await ctx.db.patch("otpChallenges", shardDoc._id, {
        attempts: shardDoc.attempts + 1,
      });
    } else {
      await ctx.db.insert("otpChallenges", {
        email: shardKey,
        codeHash: "otp-rate-shard",
        mode: "login",
        expiresAt: (minuteBucket + 2) * OTP_COOLDOWN_MS,
        attempts: 1,
        consumedAt: now,
        createdAt: now,
      });
    }

    const codeHash = await sha256Hex(`${normalized}:${args.code}`);
    const expiresAt = now + OTP_TTL_MS;

    const challengeId = await ctx.db.insert("otpChallenges", {
      email: normalized,
      codeHash,
      mode: args.mode,
      name: args.name?.trim() || undefined,
      expiresAt,
      attempts: 0,
      createdAt: now,
    });

    return {
      ok: true as const,
      data: { challengeId, email: normalized, expiresAt },
    };
  },
});

export const requestEmailOtp = action({
  args: {
    email: v.string(),
    mode: v.union(v.literal("login"), v.literal("signup")),
    name: v.optional(v.string()),
  },
  returns: serviceResultValidator(
    v.object({
      email: v.string(),
      expiresAt: v.number(),
      delivery: v.union(v.literal("resend"), v.literal("demo")),
      demoOtp: v.optional(v.string()),
    }),
  ),
  handler: async (
    ctx,
    args,
  ): Promise<
    | {
        ok: true;
        data: {
          email: string;
          expiresAt: number;
          delivery: "resend" | "demo";
          demoOtp?: string;
        };
      }
    | { ok: false; error: string; code?: string }
  > => {
    const provider = resolveEmailProvider();
    const hasResendKey = Boolean(env.RESEND_API_KEY?.trim());
    const allowDemo = isDemoFallbackAllowed();

    if (!provider && hasResendKey && !isVerifiedResendFromConfigured()) {
      return {
        ok: false as const,
        code: "EMAIL_NOT_CONFIGURED",
        error:
          "RESEND_FROM_EMAIL requires a verified domain, or configure GMAIL_USER + GMAIL_APP_PASSWORD for domain-free delivery.",
      };
    }

    const useRealEmail = provider !== null;
    if (!useRealEmail && !allowDemo) {
      return {
        ok: false as const,
        code: "EMAIL_NOT_CONFIGURED",
        error:
          "Email OTP service is not configured. Set GMAIL_USER + GMAIL_APP_PASSWORD (or BREVO / RESEND, or KOLEARA_ALLOW_DEMO_OTP=true in dev).",
      };
    }

    const code = useRealEmail ? generateNumericOtp(6) : DEMO_OTP_CODE;

    const created:
      | {
          ok: true;
          data: {
            challengeId: Id<"otpChallenges">;
            email: string;
            expiresAt: number;
          };
        }
      | { ok: false; error: string; code?: string } = await ctx.runMutation(
      internal.auth.createOtpChallengeInternal,
      {
        email: args.email,
        mode: args.mode,
        name: args.name,
        code,
        isDemoDelivery: !useRealEmail,
      },
    );

    if (!created.ok) {
      return created;
    }

    if (useRealEmail) {
      const emailPayload = buildOtpEmailHtml({
        code,
        mode: args.mode,
        name: args.name?.trim(),
      });
      const sent: { sent: boolean; skipped?: boolean; error?: string } =
        await ctx.runAction(internal.notifications.sendTransactionalEmail, {
          to: created.data.email,
          subject: emailPayload.subject,
          html: emailPayload.html,
          text: emailPayload.text,
        });
      if (!sent.sent) {
        await ctx.runMutation(internal.auth.deleteFailedOtpChallengeInternal, {
          challengeId: created.data.challengeId,
        });
        return {
          ok: false as const,
          code: "EMAIL_DELIVERY_FAILED",
          error:
            sent.error ??
            "Failed to send OTP email to your ITS address. Please try again shortly.",
        };
      }
      return {
        ok: true as const,
        data: {
          email: created.data.email,
          expiresAt: created.data.expiresAt,
          delivery: "resend" as const,
        },
      };
    }

    return {
      ok: true as const,
      data: {
        email: created.data.email,
        expiresAt: created.data.expiresAt,
        delivery: "demo" as const,
        demoOtp: code,
      },
    };
  },
});

export const verifyEmailOtp = mutation({
  args: {
    email: v.string(),
    otp: v.string(),
    mode: v.union(v.literal("login"), v.literal("signup")),
    name: v.optional(v.string()),
  },
  returns: serviceResultValidator(sessionAuthDataValidator),
  handler: async (ctx, args) => {
    const normalized = normalizeItsEmail(args.email);
    if (!normalized || !ITS_STUDENT_EMAIL_REGEX.test(normalized)) {
      return {
        ok: false as const,
        code: "INVALID_EMAIL",
        error:
          "Use a 10-digit NRP followed by @student.its.ac.id (e.g. 5025261001@student.its.ac.id).",
      };
    }

    const otpTrimmed = args.otp.trim();
    if (!/^\d{6}$/.test(otpTrimmed)) {
      return {
        ok: false as const,
        code: "INVALID_OTP",
        error: "OTP code must be 6 digits.",
      };
    }

    const now = Date.now();
    const [challenge, existing] = await Promise.all([
      ctx.db
        .query("otpChallenges")
        .withIndex("by_email_and_createdAt", (q) => q.eq("email", normalized))
        .order("desc")
        .first(),
      ctx.db
        .query("users")
        .withIndex("by_email", (q) => q.eq("email", normalized))
        .first(),
    ]);

    const useRealEmail = isTransactionalEmailConfigured();
    const isAdminTarget = Boolean(
      existing && (existing.isAdmin || existing.role === "admin"),
    );
    const adminKeyConfigured = Boolean(env.KOLEARA_ADMIN_KEY?.trim());

    if (!useRealEmail && isAdminTarget && adminKeyConfigured) {
      return {
        ok: false as const,
        code: "FORBIDDEN",
        error:
          "Admin login via demo OTP is disabled when KOLEARA_ADMIN_KEY is configured.",
      };
    }

    const allowDemoShortcut =
      !useRealEmail &&
      isDemoFallbackAllowed() &&
      !(isAdminTarget && adminKeyConfigured) &&
      otpTrimmed === DEMO_OTP_CODE;

    if (!allowDemoShortcut) {
      if (!challenge || challenge.consumedAt) {
        return {
          ok: false as const,
          code: "OTP_NOT_FOUND",
          error: "OTP code not found or already used. Request a new code.",
        };
      }
      if (challenge.expiresAt <= now) {
        return {
          ok: false as const,
          code: "OTP_EXPIRED",
          error: "OTP code has expired. Please request a new code.",
        };
      }
      if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
        return {
          ok: false as const,
          code: "OTP_LOCKED",
          error: "Too many failed OTP attempts. Please request a new code.",
        };
      }

      const providedHash = await sha256Hex(`${normalized}:${otpTrimmed}`);
      if (!constantTimeStringEqual(providedHash, challenge.codeHash)) {
        await ctx.db.patch("otpChallenges", challenge._id, {
          attempts: challenge.attempts + 1,
        });
        return {
          ok: false as const,
          code: "INVALID_OTP",
          error: "Incorrect OTP code. Please check your ITS email.",
        };
      }

      await ctx.db.patch("otpChallenges", challenge._id, { consumedAt: now });
    } else if (challenge && !challenge.consumedAt) {
      await ctx.db.patch("otpChallenges", challenge._id, { consumedAt: now });
    }

    let userDoc = existing;
    const nrp = extractNrpFromItsEmail(normalized);
    const cohortYear = nrp ? extractCohortYearFromNrp(nrp) : undefined;

    const shouldBeAdmin = isConfiguredAdminEmail(normalized);

    if (args.mode === "login") {
      if (!userDoc) {
        return {
          ok: false as const,
          code: "USER_NOT_FOUND",
          error: "Account not found. Please sign up first.",
        };
      }
      const normalizeLegacyStudentAdmin =
        shouldBeAdmin &&
        userDoc.role === "admin" &&
        normalized !== "0000000000@student.its.ac.id";
      if (
        (!userDoc.nrp && nrp) ||
        (shouldBeAdmin && !userDoc.isAdmin) ||
        normalizeLegacyStudentAdmin
      ) {
        await ctx.db.patch("users", userDoc._id, {
          ...(nrp && !userDoc.nrp ? { nrp } : {}),
          ...(cohortYear && !userDoc.cohortYear ? { cohortYear } : {}),
          ...(shouldBeAdmin ? { isAdmin: true } : {}),
          ...(normalizeLegacyStudentAdmin ? { role: "learner" as const } : {}),
        });
        userDoc = (await ctx.db.get("users", userDoc._id)) ?? userDoc;
      }
    } else {
      const trimmedName = (args.name ?? challenge?.name ?? "").trim();
      if (trimmedName.length < 2 || trimmedName.length > MAX_NAME_LENGTH) {
        return {
          ok: false as const,
          code: "INVALID_NAME",
          error: `Full name must be 2–${MAX_NAME_LENGTH} characters.`,
        };
      }
      if (userDoc) {
        return {
          ok: false as const,
          code: "EMAIL_EXISTS",
          error:
            "This ITS student email is already registered. Please sign in instead.",
        };
      }

      const appId = `user-learner-${nrp ?? now.toString(36)}`;
      const insertedId = await ctx.db.insert("users", {
        appId,
        email: normalized,
        name: trimmedName,
        role: "learner",
        ...(shouldBeAdmin ? { isAdmin: true } : {}),
        nrp,
        cohortYear,
        preferredLanguage: "id",
        createdAt: now,
      });
      userDoc = await ctx.db.get("users", insertedId);
    }

    if (!userDoc) {
      return {
        ok: false as const,
        code: "USER_NOT_FOUND",
        error: "Unable to load user account.",
      };
    }

    const sessionToken = generateOpaqueSessionToken();
    const tokenHash = await sha256Hex(sessionToken);
    const expiresAt = now + SESSION_TTL_MS;

    const sessionId = await ctx.db.insert("sessions", {
      tokenHash,
      userId: userDoc.appId,
      expiresAt,
      createdAt: now,
    });

    await ctx.scheduler.runAt(
      expiresAt,
      internal.auth.revokeExpiredSession,
      { sessionId },
    );

    const mappedUser = await mapUserDoc(ctx, userDoc, { includePrivate: true });

    return {
      ok: true as const,
      data: {
        user: mappedUser,
        sessionToken,
        expiresAt,
      },
    };
  },
});

export const loginAdminWithKey = mutation({
  args: {
    adminKey: v.optional(v.string()),
  },
  returns: serviceResultValidator(sessionAuthDataValidator),
  handler: async (ctx, args) => {
    const now = Date.now();
    const expectedKey = env.KOLEARA_ADMIN_KEY?.trim();

    if (expectedKey) {
      const keyCheck = await verifyAdminKeyWithLockout(ctx, args.adminKey, now);
      if (!keyCheck.ok) {
        if (keyCheck.locked) {
          return {
            ok: false as const,
            code: "RATE_LIMITED",
            error:
              "Too many failed admin key attempts. Please wait 10 minutes before trying again.",
          };
        }
        return {
          ok: false as const,
          code: "UNAUTHORIZED",
          error: "Invalid admin access key (KOLEARA_ADMIN_KEY).",
        };
      }
    } else if (!isDemoFallbackAllowed()) {
      return {
        ok: false as const,
        code: "ADMIN_KEY_NOT_CONFIGURED",
        error:
          "KOLEARA_ADMIN_KEY is not configured in Convex environment variables.",
      };
    }

    let adminUser = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", "0000000000@student.its.ac.id"))
      .first();

    if (!adminUser) {
      const insertedId = await ctx.db.insert("users", {
        appId: "user-admin-demo",
        email: "0000000000@student.its.ac.id",
        name: "Admin KOLEARA",
        role: "admin",
        nrp: "0000000000",
        department: "Tim KOLEARA ITS",
        preferredLanguage: "id",
        isAdmin: true,
        createdAt: now,
      });
      adminUser = await ctx.db.get("users", insertedId);
    } else if (!adminUser.isAdmin) {
      await ctx.db.patch("users", adminUser._id, {
        isAdmin: true,
        ...(adminUser.role !== "tutor" ? { role: "admin" as const } : {}),
      });
      adminUser = (await ctx.db.get("users", adminUser._id)) ?? adminUser;
    }

    if (!adminUser) {
      return {
        ok: false as const,
        code: "USER_NOT_FOUND",
        error: "Unable to load administrator account.",
      };
    }

    const sessionToken = generateOpaqueSessionToken();
    const tokenHash = await sha256Hex(sessionToken);
    const expiresAt = now + SESSION_TTL_MS;

    const sessionId = await ctx.db.insert("sessions", {
      tokenHash,
      userId: adminUser.appId,
      expiresAt,
      createdAt: now,
    });

    await ctx.scheduler.runAt(
      expiresAt,
      internal.auth.revokeExpiredSession,
      { sessionId },
    );

    const mappedUser = await mapUserDoc(ctx, adminUser, {
      includePrivate: true,
    });

    return {
      ok: true as const,
      data: {
        user: mappedUser,
        sessionToken,
        expiresAt,
      },
    };
  },
});

export const logout = mutation({
  args: { sessionToken: v.string() },
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx, args) => {
    const token = args.sessionToken.trim();
    if (!token) return { ok: true };
    const tokenHash = await sha256Hex(token);
    const session = await ctx.db
      .query("sessions")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .first();
    if (session && !session.revokedAt) {
      await ctx.db.patch("sessions", session._id, { revokedAt: Date.now() });
    }
    return { ok: true };
  },
});

export const updateOnboardingProfile = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    actorUserId: v.optional(v.string()),
    name: v.optional(v.string()),
    department: v.string(),
    cohortYear: v.optional(v.number()),
    preferredLanguage: languageValidator,
    whatsapp: v.string(),
  },
  returns: serviceResultValidator(userObjectValidator),
  handler: async (ctx, args) => {
    const now = Date.now();
    const actor = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.actorUserId,
      nowMs: now,
    });
    if (!actor) {
      return {
        ok: false as const,
        code: "UNAUTHORIZED",
        error: "Please sign in first.",
      };
    }

    const dept = args.department.trim();
    if (dept.length < 2 || dept.length > 80) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Department name must be 2–80 characters.",
      };
    }

    const waCheck = validateWhatsappNumber(args.whatsapp);
    if (!waCheck.valid) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: waCheck.error ?? "Invalid WhatsApp number.",
      };
    }

    const nextName = args.name !== undefined ? args.name.trim() : actor.name;
    if (nextName.length < 2 || nextName.length > MAX_NAME_LENGTH) {
      return {
        ok: false as const,
        code: "INVALID_NAME",
        error: `Full name must be 2–${MAX_NAME_LENGTH} characters.`,
      };
    }

    const nrp = actor.nrp ?? extractNrpFromItsEmail(actor.email);
    const derivedCohort = nrp ? extractCohortYearFromNrp(nrp) : undefined;
    const cohortYear = args.cohortYear ?? actor.cohortYear ?? derivedCohort;
    if (
      cohortYear !== undefined &&
      (!Number.isInteger(cohortYear) || cohortYear < 2015 || cohortYear > 2035)
    ) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Cohort year must be an integer between 2015 and 2035.",
      };
    }

    await ctx.db.patch("users", actor._id, {
      name: nextName,
      nrp,
      cohortYear,
      department: dept,
      preferredLanguage: args.preferredLanguage,
      whatsapp: waCheck.normalized,
      onboardedAt: actor.onboardedAt ?? now,
    });

    const updated = await ctx.db.get("users", actor._id);
    if (!updated) {
      return {
        ok: false as const,
        code: "USER_NOT_FOUND",
        error: "Failed to save profile.",
      };
    }

    return {
      ok: true as const,
      data: await mapUserDoc(ctx, updated, { includePrivate: true }),
    };
  },
});

export const getMyPayoutAccount = query({
  args: {
    sessionToken: v.optional(v.string()),
    actorUserId: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.union(tutorPayoutAccountObjectValidator, v.null()),
  handler: async (ctx, args) => {
    const actor = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.actorUserId,
      nowMs: args.nowMs,
    });
    if (!actor) return null;

    const account = await ctx.db
      .query("tutorPayoutAccounts")
      .withIndex("by_userId", (q) => q.eq("userId", actor.appId))
      .first();
    if (!account) return null;

    return {
      tutorId: account.tutorId,
      userId: account.userId,
      bankOrWallet: account.bankOrWallet,
      accountName: account.accountName,
      accountNumber: account.accountNumber,
      updatedAt: account.updatedAt,
    };
  },
});

export const upsertMyPayoutAccount = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    actorUserId: v.optional(v.string()),
    bankOrWallet: v.string(),
    accountName: v.string(),
    accountNumber: v.string(),
  },
  returns: serviceResultValidator(tutorPayoutAccountObjectValidator),
  handler: async (ctx, args) => {
    const now = Date.now();
    const actor = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.actorUserId,
      nowMs: now,
    });
    if (!actor) {
      return {
        ok: false as const,
        code: "UNAUTHORIZED",
        error: "Please sign in first.",
      };
    }

    const bankOrWallet = args.bankOrWallet.trim();
    const accountName = args.accountName.trim();
    const accountNumber = args.accountNumber.replace(/\s+/g, "").trim();

    if (bankOrWallet.length < 2 || bankOrWallet.length > 50) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Bank or e-wallet name must be 2–50 characters.",
      };
    }
    if (accountName.length < 2 || accountName.length > 100) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Account holder name must be 2–100 characters.",
      };
    }
    if (!/^[0-9]{6,25}$/.test(accountNumber)) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Account or e-wallet number must be 6–25 digits.",
      };
    }

    const tutor = await ctx.db
      .query("tutors")
      .withIndex("by_userId", (q) => q.eq("userId", actor.appId))
      .first();
    const tutorId = tutor?.appId ?? `pending-${actor.appId}`;

    const existing = await ctx.db
      .query("tutorPayoutAccounts")
      .withIndex("by_userId", (q) => q.eq("userId", actor.appId))
      .first();

    if (existing) {
      await ctx.db.patch("tutorPayoutAccounts", existing._id, {
        tutorId,
        bankOrWallet,
        accountName,
        accountNumber,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("tutorPayoutAccounts", {
        tutorId,
        userId: actor.appId,
        bankOrWallet,
        accountName,
        accountNumber,
        updatedAt: now,
      });
    }

    return {
      ok: true as const,
      data: {
        tutorId,
        userId: actor.appId,
        bankOrWallet,
        accountName,
        accountNumber,
        updatedAt: now,
      },
    };
  },
});
