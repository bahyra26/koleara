import type { Doc } from "../_generated/dataModel";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import { constantTimeStringEqual, sha256Hex } from "../../lib/validators";

export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_GLOBAL_MAX_PER_MINUTE = 120;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const ADMIN_LOCKOUT_BUCKET_EMAIL = "admin-key-lockout@student.its.ac.id";

/**
 * Fail-closed: demo OTP / fallback actorUserId is ONLY enabled when
 * KOLEARA_ALLOW_DEMO_OTP is explicitly set to "true".
 */
export function isDemoFallbackAllowed(): boolean {
  return env.KOLEARA_ALLOW_DEMO_OTP?.trim().toLowerCase() === "true";
}

export function generateNumericOtp(digits = 6): string {
  let out = "";
  const buf = new Uint8Array(digits * 2);
  while (out.length < digits) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && out.length < digits; i += 1) {
      const byte = buf[i]!;
      if (byte < 250) {
        out += String(byte % 10);
      }
    }
  }
  return out;
}

export function generateAppId(prefix: string, nowMs = Date.now()): string {
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  return `${prefix}-${nowMs.toString(36)}-${rand}`;
}

export function generateOpaqueSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function resolveSessionUser(
  ctx: QueryCtx | MutationCtx,
  sessionToken?: string,
  nowMs?: number,
): Promise<Doc<"users"> | null> {
  const token = sessionToken?.trim();
  if (!token) return null;

  const tokenHash = await sha256Hex(token);
  const session = await ctx.db
    .query("sessions")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .first();

  if (!session || session.revokedAt) return null;
  if (nowMs !== undefined && session.expiresAt <= nowMs) return null;

  return await ctx.db
    .query("users")
    .withIndex("by_appId", (q) => q.eq("appId", session.userId))
    .first();
}

/**
 * Resolves the calling user:
 * - If `sessionToken` is provided, strictly validates it (no fallback on invalid token).
 * - If `sessionToken` is omitted and demo fallback is enabled, resolves `fallbackUserId`.
 */
export async function resolveActorUser(
  ctx: QueryCtx | MutationCtx,
  params: {
    sessionToken?: string;
    fallbackUserId?: string;
    nowMs?: number;
  },
): Promise<Doc<"users"> | null> {
  if (params.sessionToken !== undefined && params.sessionToken.trim() !== "") {
    return await resolveSessionUser(ctx, params.sessionToken, params.nowMs);
  }
  if (!isDemoFallbackAllowed()) {
    return null;
  }
  const uid = params.fallbackUserId?.trim();
  if (!uid) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_appId", (q) => q.eq("appId", uid))
    .first();
}

function isMutationCtx(ctx: QueryCtx | MutationCtx): ctx is MutationCtx {
  return "patch" in ctx.db && typeof ctx.db.patch === "function";
}

export async function verifyAdminKeyWithLockout(
  ctx: MutationCtx,
  rawAdminKey: string | undefined,
  nowMs = Date.now(),
): Promise<{ ok: true } | { ok: false; locked: boolean }> {
  const expectedKey = env.KOLEARA_ADMIN_KEY?.trim();
  const provided = rawAdminKey?.trim() ?? "";
  if (!expectedKey || !provided) {
    return { ok: false, locked: false };
  }

  const recentAttempt = await ctx.db
    .query("otpChallenges")
    .withIndex("by_email_and_createdAt", (q) =>
      q.eq("email", ADMIN_LOCKOUT_BUCKET_EMAIL),
    )
    .order("desc")
    .first();

  const activeLockWindow =
    recentAttempt && !recentAttempt.consumedAt && recentAttempt.expiresAt > nowMs
      ? recentAttempt
      : null;

  if (activeLockWindow && activeLockWindow.attempts >= OTP_MAX_ATTEMPTS) {
    return { ok: false, locked: true };
  }

  if (!constantTimeStringEqual(provided, expectedKey)) {
    if (activeLockWindow) {
      await ctx.db.patch("otpChallenges", activeLockWindow._id, {
        attempts: activeLockWindow.attempts + 1,
      });
    } else {
      await ctx.db.insert("otpChallenges", {
        email: ADMIN_LOCKOUT_BUCKET_EMAIL,
        codeHash: "admin-key-lockout",
        mode: "login",
        expiresAt: nowMs + OTP_TTL_MS,
        attempts: 1,
        createdAt: nowMs,
      });
    }
    return { ok: false, locked: false };
  }

  if (activeLockWindow) {
    await ctx.db.patch("otpChallenges", activeLockWindow._id, {
      consumedAt: nowMs,
    });
  }
  return { ok: true };
}

export async function isAdminRequestAuthorized(
  ctx: QueryCtx | MutationCtx,
  params: {
    sessionToken?: string;
    adminKey?: string;
    nowMs?: number;
  },
): Promise<{ authorized: boolean; adminUserId?: string }> {
  if (params.sessionToken?.trim()) {
    const user = await resolveSessionUser(ctx, params.sessionToken, params.nowMs);
    if (user && (user.isAdmin || user.role === "admin")) {
      return { authorized: true, adminUserId: user.appId };
    }
    if (user && params.adminKey === params.sessionToken) {
      return { authorized: false };
    }
  }

  const expectedKey = env.KOLEARA_ADMIN_KEY?.trim();
  if (expectedKey) {
    // Reject raw adminKey on read-only QueryCtx so unthrottled queries cannot be used as a brute-force oracle.
    if (!isMutationCtx(ctx)) {
      return { authorized: false };
    }
    const verified = await verifyAdminKeyWithLockout(
      ctx,
      params.adminKey,
      params.nowMs ?? Date.now(),
    );
    if (verified.ok) {
      return { authorized: true, adminUserId: "admin-key" };
    }
    return { authorized: false };
  }

  // Fail-closed when demo fallback is explicitly disabled
  if (!isDemoFallbackAllowed()) {
    return { authorized: false };
  }

  return { authorized: true, adminUserId: "admin-demo" };
}

export function canRevealSensitiveContact(bookingStatus: string): boolean {
  return (
    bookingStatus === "paid" ||
    bookingStatus === "tutor_marked_done" ||
    bookingStatus === "completed"
  );
}

export async function mapUserDoc(
  ctx: QueryCtx | MutationCtx,
  row: Doc<"users">,
  options?: { includePrivate?: boolean },
) {
  const avatarUrl = row.avatarStorageId
    ? ((await ctx.storage.getUrl(row.avatarStorageId)) ?? undefined)
    : undefined;
  const includePrivate = options?.includePrivate ?? false;

  return {
    id: row.appId,
    email: row.email,
    name: row.name,
    role: row.role,
    nrp: row.nrp,
    cohortYear: row.cohortYear,
    department: row.department,
    preferredLanguage: row.preferredLanguage,
    whatsapp: includePrivate ? row.whatsapp : undefined,
    isAdmin: row.isAdmin,
    avatarUrl,
    onboardedAt: row.onboardedAt,
    createdAt: row.createdAt,
  };
}

export async function mapTutorDoc(
  ctx: QueryCtx | MutationCtx,
  row: Doc<"tutors">,
) {
  const avatarUrl = row.avatarStorageId
    ? ((await ctx.storage.getUrl(row.avatarStorageId)) ?? undefined)
    : undefined;
  const reviewCount = row.reviewCount ?? 0;
  const clarityRatingAvg =
    reviewCount > 0 && typeof row.clarityRatingSum === "number"
      ? Math.round((row.clarityRatingSum / reviewCount) * 100) / 100
      : undefined;
  const pacingRatingAvg =
    reviewCount > 0 && typeof row.pacingRatingSum === "number"
      ? Math.round((row.pacingRatingSum / reviewCount) * 100) / 100
      : undefined;

  return {
    id: row.appId,
    userId: row.userId,
    name: row.name,
    department: row.department,
    cohort: row.cohort,
    bio: row.bio,
    courseIds: row.courseIds,
    topics: row.topics,
    hourlyRate: row.hourlyRate,
    verified: row.verified,
    badge: row.badge,
    rating: clarityRatingAvg ?? row.rating,
    reviewCount: row.reviewCount,
    clarityRatingAvg,
    pacingRatingAvg,
    completedSessions: row.completedSessions,
    completedSessionsDemo: row.completedSessionsDemo,
    cancelledByTutorCount: row.cancelledByTutorCount,
    location: row.location,
    campusSpots: row.campusSpots,
    languages: row.languages,
    avatarUrl,
    slots: row.slots,
  };
}
