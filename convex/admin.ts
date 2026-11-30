import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import {
  generateAppId,
  isAdminRequestAuthorized,
  mapTutorDoc,
  resolveSessionUser,
} from "./lib/auth";
import {
  isStorageIdAlreadyReferenced,
  validateStoredUpload,
} from "./lib/storageValidation";
import { badgeValidator } from "./schema";
import {
  bookingObjectValidator,
  escapeHtml,
  paymentObjectValidator,
  payoutObjectValidator,
  sanitizeProofFileName,
  serviceResultValidator,
  tutorApplicationObjectValidator,
  tutorObjectValidator,
  tutorPayoutAccountObjectValidator,
} from "./validators";

export const listPendingApplications = query({
  args: {
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.array(tutorApplicationObjectValidator),
  handler: async (ctx, args) => {
    const admin = await isAdminRequestAuthorized(ctx, {
      sessionToken: args.sessionToken,
      adminKey: args.adminKey,
      nowMs: args.nowMs,
    });
    if (!admin.authorized) return [];
    const rows = await ctx.db
      .query("tutorApplications")
      .withIndex("by_status_and_createdAt", (q) => q.eq("status", "pending"))
      .order("desc")
      .take(100);

    return await Promise.all(
      rows.map(async (row) => {
        const proofUrl = row.proofStorageId
          ? ((await ctx.storage.getUrl(row.proofStorageId)) ?? undefined)
          : undefined;
        return {
          id: row.appId,
          userId: row.userId,
          name: row.name,
          department: row.department,
          cohort: row.cohort,
          courseIds: row.courseIds,
          topics: row.topics,
          bio: row.bio,
          hourlyRate: row.hourlyRate,
          teachingMode: row.teachingMode,
          campusSpots: row.campusSpots,
          languages: row.languages,
          slots: row.slots,
          proofStorageId: row.proofStorageId,
          proofFileName: row.proofFileName,
          proofUrl,
          payoutBankOrWallet: row.payoutBankOrWallet,
          payoutAccountName: row.payoutAccountName,
          payoutAccountNumber: row.payoutAccountNumber,
          status: row.status,
          reviewedBy: row.reviewedBy,
          reviewedAt: row.reviewedAt,
          rejectionReason: row.rejectionReason,
          createdAt: row.createdAt,
        };
      }),
    );
  },
});

export const approveTutorApplication = mutation({
  args: {
    applicationId: v.string(),
    department: v.optional(v.string()),
    cohort: v.optional(v.number()),
    badge: v.optional(badgeValidator),
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
  },
  returns: serviceResultValidator(tutorObjectValidator),
  handler: async (ctx, args) => {
    const now = Date.now();
    const admin = await isAdminRequestAuthorized(ctx, {
      sessionToken: args.sessionToken,
      adminKey: args.adminKey,
      nowMs: now,
    });
    if (!admin.authorized) {
      return {
        ok: false as const,
        code: "UNAUTHORIZED",
        error: "Invalid administrator access.",
      };
    }

    const application = await ctx.db
      .query("tutorApplications")
      .withIndex("by_appId", (q) => q.eq("appId", args.applicationId))
      .first();

    if (!application) {
      return {
        ok: false as const,
        code: "NOT_FOUND",
        error: "Tutor application not found.",
      };
    }

    if (application.status !== "pending") {
      return {
        ok: false as const,
        code: "INVALID_STATE",
        error: "This tutor application has already been reviewed.",
      };
    }

    const resolvedCohort = args.cohort ?? application.cohort ?? 2023;
    if (
      !Number.isInteger(resolvedCohort) ||
      resolvedCohort < 2000 ||
      resolvedCohort > 2035
    ) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Cohort year must be an integer between 2000 and 2035.",
      };
    }

    const rawDept = (
      args.department ??
      application.department ??
      "Informatics Engineering"
    ).trim();
    if (rawDept.length < 2 || rawDept.length > 80) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Department name must be 2–80 characters.",
      };
    }

    const [user, existingTutor, courses] = await Promise.all([
      ctx.db
        .query("users")
        .withIndex("by_appId", (q) => q.eq("appId", application.userId))
        .first(),
      ctx.db
        .query("tutors")
        .withIndex("by_userId", (q) => q.eq("userId", application.userId))
        .first(),
      ctx.db.query("courses").take(50),
    ]);

    const validCourseIds = new Set(courses.map((c) => c.appId));
    const filteredCourseIds = application.courseIds.filter((cid) =>
      validCourseIds.has(cid),
    );
    if (filteredCourseIds.length === 0) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Application does not reference any active catalog course.",
      };
    }

    if (user && user.role !== "tutor") {
      await ctx.db.patch("users", user._id, { role: "tutor" });
    }

    const nameSlug =
      application.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "kandidat";

    const tutorAppId =
      existingTutor?.appId ??
      `tutor-${nameSlug}-${crypto.randomUUID().slice(0, 6)}`;

    const badge = args.badge ?? "grade";
    let tutorDocId = existingTutor?._id;

    if (existingTutor) {
      const oldSlots = await ctx.db
        .query("availabilitySlots")
        .withIndex("by_tutorId_and_isActive", (q) =>
          q.eq("tutorId", existingTutor.appId).eq("isActive", true),
        )
        .take(100);
      for (const slotRow of oldSlots) {
        await ctx.db.delete("availabilitySlots", slotRow._id);
      }

      await ctx.db.patch("tutors", existingTutor._id, {
        name: application.name,
        department: rawDept,
        cohort: resolvedCohort,
        bio: application.bio,
        courseIds: filteredCourseIds,
        topics: application.topics,
        hourlyRate: application.hourlyRate,
        verified: true,
        badge,
        location: application.teachingMode ?? existingTutor.location ?? "hybrid",
        campusSpots: application.campusSpots ?? existingTutor.campusSpots,
        languages: application.languages ?? existingTutor.languages ?? ["id"],
        slots: application.slots,
      });
    } else {
      tutorDocId = await ctx.db.insert("tutors", {
        appId: tutorAppId,
        userId: application.userId,
        name: application.name,
        department: rawDept,
        cohort: resolvedCohort,
        bio: application.bio,
        courseIds: filteredCourseIds,
        topics: application.topics,
        hourlyRate: application.hourlyRate,
        verified: true,
        badge,
        rating: undefined,
        reviewCount: 0,
        clarityRatingSum: 0,
        pacingRatingSum: 0,
        completedSessions: 0,
        completedSessionsDemo: 0,
        cancelledByTutorCount: 0,
        location: application.teachingMode ?? "hybrid",
        campusSpots: application.campusSpots,
        languages: application.languages ?? ["id"],
        avatarStorageId: user?.avatarStorageId,
        slots: application.slots,
      });
    }

    if (
      application.payoutBankOrWallet &&
      application.payoutAccountName &&
      application.payoutAccountNumber
    ) {
      const existingPayoutAcc = await ctx.db
        .query("tutorPayoutAccounts")
        .withIndex("by_userId", (q) => q.eq("userId", application.userId))
        .first();
      if (existingPayoutAcc) {
        await ctx.db.patch("tutorPayoutAccounts", existingPayoutAcc._id, {
          tutorId: tutorAppId,
          bankOrWallet: application.payoutBankOrWallet,
          accountName: application.payoutAccountName,
          accountNumber: application.payoutAccountNumber,
          updatedAt: now,
        });
      } else {
        await ctx.db.insert("tutorPayoutAccounts", {
          tutorId: tutorAppId,
          userId: application.userId,
          bankOrWallet: application.payoutBankOrWallet,
          accountName: application.payoutAccountName,
          accountNumber: application.payoutAccountNumber,
          updatedAt: now,
        });
      }
    }

    // Brief Bab 4.8: delete transcript/asdos proof file from Storage after verification decision
    if (application.proofStorageId) {
      await ctx.storage.delete(application.proofStorageId);
    }

    await ctx.db.patch("tutorApplications", application._id, {
      status: "approved",
      proofStorageId: undefined,
      reviewedBy: admin.adminUserId,
      reviewedAt: now,
    });

    if (user) {
      await ctx.scheduler.runAfter(0, internal.notifications.sendTransactionalEmail, {
        to: user.email,
        subject: "[KOLEARA] Your Tutor Application Has Been Approved",
        html: `<p>Hi ${escapeHtml(application.name)},</p><p>Your KOLEARA tutor application has been verified (badge: <strong>${badge === "asdos" ? "Verified TA" : "Verified Grade"}</strong>). Your profile is now live in Find Tutor.</p>`,
      });
    }

    const updatedTutor = await ctx.db.get("tutors", tutorDocId!);
    return {
      ok: true as const,
      data: await mapTutorDoc(ctx, updatedTutor!),
    };
  },
});

export const rejectTutorApplication = mutation({
  args: {
    applicationId: v.string(),
    rejectionReason: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
  },
  returns: v.object({
    rejected: v.boolean(),
    unauthorized: v.optional(v.boolean()),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const admin = await isAdminRequestAuthorized(ctx, {
      sessionToken: args.sessionToken,
      adminKey: args.adminKey,
      nowMs: now,
    });
    if (!admin.authorized) {
      return { rejected: false, unauthorized: true };
    }

    const application = await ctx.db
      .query("tutorApplications")
      .withIndex("by_appId", (q) => q.eq("appId", args.applicationId))
      .first();

    if (!application || application.status !== "pending") {
      return { rejected: false };
    }

    // Brief Bab 4.8: delete proof file after admin decision
    if (application.proofStorageId) {
      await ctx.storage.delete(application.proofStorageId);
    }

    const reason =
      args.rejectionReason?.trim().slice(0, 300) ||
      "Application did not meet ITS course credential verification requirements.";

    await ctx.db.patch("tutorApplications", application._id, {
      status: "rejected",
      proofStorageId: undefined,
      reviewedBy: admin.adminUserId,
      reviewedAt: now,
      rejectionReason: reason,
    });

    const user = await ctx.db
      .query("users")
      .withIndex("by_appId", (q) => q.eq("appId", application.userId))
      .first();
    if (user) {
      await ctx.scheduler.runAfter(0, internal.notifications.sendTransactionalEmail, {
        to: user.email,
        subject: "[KOLEARA] Tutor Application Update",
        html: `<p>Hi ${escapeHtml(application.name)},</p><p>Your tutor application could not be approved yet. Note: ${escapeHtml(reason)}</p><p>You may submit an updated application anytime via Become a Tutor.</p>`,
      });
    }

    return { rejected: true };
  },
});

const adminPendingPaymentValidator = paymentObjectValidator.extend({
  learnerId: v.optional(v.string()),
  learnerName: v.optional(v.string()),
  learnerEmail: v.optional(v.string()),
  learnerNrp: v.optional(v.string()),
  learnerDepartment: v.optional(v.string()),
  learnerWhatsapp: v.optional(v.string()),
  tutorId: v.optional(v.string()),
  tutorName: v.optional(v.string()),
  courseName: v.optional(v.string()),
  topic: v.optional(v.string()),
  startAt: v.optional(v.number()),
  sessionCount: v.optional(v.number()),
  meetingMode: v.optional(v.string()),
});

export const listPendingPayments = query({
  args: {
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.array(adminPendingPaymentValidator),
  handler: async (ctx, args) => {
    const admin = await isAdminRequestAuthorized(ctx, {
      sessionToken: args.sessionToken,
      adminKey: args.adminKey,
      nowMs: args.nowMs,
    });
    if (!admin.authorized) return [];
    const rows = await ctx.db
      .query("payments")
      .withIndex("by_status", (q) => q.eq("status", "pending_verification"))
      .order("desc")
      .take(100);

    const uniqueBookingIds = Array.from(new Set(rows.map((r) => r.bookingId)));
    const [proofUrls, bookingDocs] = await Promise.all([
      Promise.all(
        rows.map((row) =>
          row.proofStorageId
            ? ctx.storage.getUrl(row.proofStorageId)
            : Promise.resolve(null),
        ),
      ),
      Promise.all(
        uniqueBookingIds.map((bookingId) =>
          ctx.db
            .query("bookings")
            .withIndex("by_appId", (q) => q.eq("appId", bookingId))
            .first(),
        ),
      ),
    ]);

    const bookingByAppId = new Map(
      bookingDocs
        .filter((b): b is NonNullable<typeof b> => Boolean(b))
        .map((b) => [b.appId, b]),
    );
    const activeBookings = Array.from(bookingByAppId.values());
    const uniqueLearnerIds = Array.from(
      new Set(activeBookings.map((b) => b.learnerId)),
    );
    const uniqueTutorIds = Array.from(
      new Set(activeBookings.map((b) => b.tutorId)),
    );
    const uniqueCourseIds = Array.from(
      new Set(activeBookings.map((b) => b.courseId)),
    );

    const [learnerDocs, tutorDocs, courseDocs] = await Promise.all([
      Promise.all(
        uniqueLearnerIds.map((learnerId) =>
          ctx.db
            .query("users")
            .withIndex("by_appId", (q) => q.eq("appId", learnerId))
            .first(),
        ),
      ),
      Promise.all(
        uniqueTutorIds.map((tutorId) =>
          ctx.db
            .query("tutors")
            .withIndex("by_appId", (q) => q.eq("appId", tutorId))
            .first(),
        ),
      ),
      Promise.all(
        uniqueCourseIds.map((courseId) =>
          ctx.db
            .query("courses")
            .withIndex("by_appId", (q) => q.eq("appId", courseId))
            .first(),
        ),
      ),
    ]);

    const learnerByAppId = new Map(
      learnerDocs
        .filter((u): u is NonNullable<typeof u> => Boolean(u))
        .map((u) => [u.appId, u]),
    );
    const tutorByAppId = new Map(
      tutorDocs
        .filter((t): t is NonNullable<typeof t> => Boolean(t))
        .map((t) => [t.appId, t]),
    );
    const courseByAppId = new Map(
      courseDocs
        .filter((c): c is NonNullable<typeof c> => Boolean(c))
        .map((c) => [c.appId, c]),
    );

    return rows.map((row, idx) => {
      const booking = bookingByAppId.get(row.bookingId) ?? null;
      const learner = booking
        ? (learnerByAppId.get(booking.learnerId) ?? null)
        : null;
      const tutor = booking
        ? (tutorByAppId.get(booking.tutorId) ?? null)
        : null;
      const course = booking
        ? (courseByAppId.get(booking.courseId) ?? null)
        : null;

      return {
        id: row.appId,
        bookingId: row.bookingId,
        amount: row.amount,
        status: row.status,
        paymentMethod: row.paymentMethod,
        proofName: row.proofName,
        proofStorageId: row.proofStorageId,
        proofUrl: proofUrls[idx] ?? undefined,
        midtransOrderId: row.midtransOrderId,
        midtransTransactionId: row.midtransTransactionId,
        midtransSnapToken: row.midtransSnapToken,
        midtransRedirectUrl: row.midtransRedirectUrl,
        submittedAt: row.submittedAt,
        verifiedAt: row.verifiedAt,
        paidAt: row.paidAt,
        refundedAt: row.refundedAt,
        rejectionReason: row.rejectionReason,
        learnerId: booking?.learnerId,
        learnerName: learner?.name,
        learnerEmail: learner?.email,
        learnerNrp: learner?.nrp,
        learnerDepartment: learner?.department,
        learnerWhatsapp: learner?.whatsapp,
        tutorId: booking?.tutorId,
        tutorName: tutor?.name,
        courseName: course?.name,
        topic: booking?.topic,
        startAt: booking?.startAt,
        sessionCount: booking?.sessionCount,
        meetingMode: booking?.meetingMode,
      };
    });
  },
});

/**
 * Brief F11: Admin payout queue — queries `by_escrowStatus` directly so historical paid_out rows never truncate active payouts.
 */
export const listReadyPayouts = query({
  args: {
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      tutorId: v.string(),
      tutorName: v.string(),
      totalAmount: v.number(),
      bookingIds: v.array(v.string()),
      payoutAccount: v.union(tutorPayoutAccountObjectValidator, v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const admin = await isAdminRequestAuthorized(ctx, {
      sessionToken: args.sessionToken,
      adminKey: args.adminKey,
      nowMs: args.nowMs,
    });
    if (!admin.authorized) return [];

    const ready = await ctx.db
      .query("bookings")
      .withIndex("by_escrowStatus", (q) => q.eq("escrowStatus", "ready_for_payout"))
      .take(500);

    const byTutor = new Map<string, { amount: number; bookingIds: string[] }>();
    for (const b of ready) {
      const entry = byTutor.get(b.tutorId) ?? { amount: 0, bookingIds: [] };
      entry.amount += b.price;
      entry.bookingIds.push(b.appId);
      byTutor.set(b.tutorId, entry);
    }

    const tutorIds = Array.from(byTutor.keys());
    const results = await Promise.all(
      tutorIds.map(async (tutorId) => {
        const [tutor, account] = await Promise.all([
          ctx.db
            .query("tutors")
            .withIndex("by_appId", (q) => q.eq("appId", tutorId))
            .first(),
          ctx.db
            .query("tutorPayoutAccounts")
            .withIndex("by_tutorId", (q) => q.eq("tutorId", tutorId))
            .first(),
        ]);
        const bucket = byTutor.get(tutorId)!;
        return {
          tutorId,
          tutorName: tutor?.name ?? tutorId,
          totalAmount: bucket.amount,
          bookingIds: bucket.bookingIds,
          payoutAccount: account
            ? {
                tutorId: account.tutorId,
                userId: account.userId,
                bankOrWallet: account.bankOrWallet,
                accountName: account.accountName,
                accountNumber: account.accountNumber,
                updatedAt: account.updatedAt,
              }
            : null,
        };
      }),
    );

    return results.sort((a, b) => b.totalAmount - a.totalAmount);
  },
});

export const createPayoutBatch = mutation({
  args: {
    tutorId: v.string(),
    bookingIds: v.optional(v.array(v.string())),
    proofStorageId: v.optional(v.id("_storage")),
    proofFileName: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
  },
  returns: serviceResultValidator(payoutObjectValidator),
  handler: async (ctx, args) => {
    const now = Date.now();
    const admin = await isAdminRequestAuthorized(ctx, {
      sessionToken: args.sessionToken,
      adminKey: args.adminKey,
      nowMs: now,
    });
    if (!admin.authorized) {
      return {
        ok: false as const,
        code: "UNAUTHORIZED",
        error: "Administrator access is required to disburse tutor payouts.",
      };
    }

    if (args.proofStorageId) {
      if (await isStorageIdAlreadyReferenced(ctx, args.proofStorageId)) {
        return {
          ok: false as const,
          code: "DUPLICATE_PROOF_FILE",
          error: "This payout receipt file is already linked to another record.",
        };
      }
      const check = await validateStoredUpload(ctx, args.proofStorageId, "proof");
      if (!check.ok) {
        return check;
      }
    }

    const tutor = await ctx.db
      .query("tutors")
      .withIndex("by_appId", (q) => q.eq("appId", args.tutorId))
      .first();
    if (!tutor) {
      return {
        ok: false as const,
        code: "TUTOR_NOT_FOUND",
        error: "Tutor not found.",
      };
    }

    const readyBookings = await ctx.db
      .query("bookings")
      .withIndex("by_tutorId_and_escrowStatus", (q) =>
        q.eq("tutorId", tutor.appId).eq("escrowStatus", "ready_for_payout"),
      )
      .take(200);

    const allowedIds = args.bookingIds ? new Set(args.bookingIds) : null;
    const eligible = readyBookings.filter(
      (b) => !allowedIds || allowedIds.has(b.appId),
    );

    if (eligible.length === 0) {
      return {
        ok: false as const,
        code: "NO_ELIGIBLE_BOOKINGS",
        error: "No completed sessions are ready for payout for this tutor.",
      };
    }

    const totalAmount = eligible.reduce((sum, b) => sum + b.price, 0);
    const bookingIds = eligible.map((b) => b.appId);
    const payoutAppId = generateAppId("payout", now);
    const proofFileName = args.proofFileName
      ? sanitizeProofFileName(args.proofFileName)
      : undefined;

    await ctx.db.insert("payouts", {
      appId: payoutAppId,
      tutorId: tutor.appId,
      amount: totalAmount,
      bookingIds,
      status: "paid_out",
      proofStorageId: args.proofStorageId,
      proofFileName,
      paidOutAt: now,
      processedBy: admin.adminUserId,
      createdAt: now,
    });

    for (const b of eligible) {
      await ctx.db.patch("bookings", b._id, {
        escrowStatus: "paid_out",
      });
    }

    const proofUrl = args.proofStorageId
      ? ((await ctx.storage.getUrl(args.proofStorageId)) ?? undefined)
      : undefined;

    const tutorUser = await ctx.db
      .query("users")
      .withIndex("by_appId", (q) => q.eq("appId", tutor.userId))
      .first();
    if (tutorUser) {
      await ctx.scheduler.runAfter(0, internal.notifications.sendTransactionalEmail, {
        to: tutorUser.email,
        subject: `[KOLEARA] Payout of Rp${totalAmount.toLocaleString("id-ID")} Disbursed`,
        html: `<p>Hi ${escapeHtml(tutor.name)},</p><p>Your payout for ${bookingIds.length} completed session(s) totaling <strong>Rp${totalAmount.toLocaleString("id-ID")}</strong> has been disbursed by KOLEARA Admin.</p>`,
      });
    }

    return {
      ok: true as const,
      data: {
        id: payoutAppId,
        tutorId: tutor.appId,
        amount: totalAmount,
        bookingIds,
        status: "paid_out" as const,
        proofStorageId: args.proofStorageId,
        proofFileName,
        proofUrl,
        paidOutAt: now,
        processedBy: admin.adminUserId,
        createdAt: now,
      },
    };
  },
});

export const listPayouts = query({
  args: {
    tutorId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.array(payoutObjectValidator),
  handler: async (ctx, args) => {
    const admin = await isAdminRequestAuthorized(ctx, {
      sessionToken: args.sessionToken,
      adminKey: args.adminKey,
      nowMs: args.nowMs,
    });

    if (args.tutorId) {
      const tutorId = args.tutorId;
      const rows = await ctx.db
        .query("payouts")
        .withIndex("by_tutorId_and_createdAt", (q) => q.eq("tutorId", tutorId))
        .order("desc")
        .take(50);

      if (!admin.authorized) {
        const tutor = await ctx.db
          .query("tutors")
          .withIndex("by_appId", (q) => q.eq("appId", tutorId))
          .first();
        if (!tutor) return [];
        const caller = await resolveSessionUser(
          ctx,
          args.sessionToken,
          args.nowMs,
        );
        if (!caller || caller.appId !== tutor.userId) return [];
      }

      return await Promise.all(
        rows.map(async (row) => ({
          id: row.appId,
          tutorId: row.tutorId,
          amount: row.amount,
          bookingIds: row.bookingIds,
          status: row.status,
          proofStorageId: row.proofStorageId,
          proofFileName: row.proofFileName,
          proofUrl: row.proofStorageId
            ? ((await ctx.storage.getUrl(row.proofStorageId)) ?? undefined)
            : undefined,
          paidOutAt: row.paidOutAt,
          processedBy: row.processedBy,
          createdAt: row.createdAt,
        })),
      );
    }

    if (!admin.authorized) return [];
    const rows = await ctx.db.query("payouts").order("desc").take(100);
    return await Promise.all(
      rows.map(async (row) => ({
        id: row.appId,
        tutorId: row.tutorId,
        amount: row.amount,
        bookingIds: row.bookingIds,
        status: row.status,
        proofStorageId: row.proofStorageId,
        proofFileName: row.proofFileName,
        proofUrl: row.proofStorageId
          ? ((await ctx.storage.getUrl(row.proofStorageId)) ?? undefined)
          : undefined,
        paidOutAt: row.paidOutAt,
        processedBy: row.processedBy,
        createdAt: row.createdAt,
      })),
    );
  },
});

export const listDisputedBookings = query({
  args: {
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      booking: bookingObjectValidator,
      learnerName: v.string(),
      learnerEmail: v.string(),
      tutorName: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const admin = await isAdminRequestAuthorized(ctx, {
      sessionToken: args.sessionToken,
      adminKey: args.adminKey,
      nowMs: args.nowMs,
    });
    if (!admin.authorized) return [];

    const rows = await ctx.db
      .query("bookings")
      .withIndex("by_status_and_createdAt", (q) => q.eq("status", "disputed"))
      .order("desc")
      .take(100);

    const uniqueLearnerIds = Array.from(new Set(rows.map((r) => r.learnerId)));
    const uniqueTutorIds = Array.from(new Set(rows.map((r) => r.tutorId)));
    const [learnerDocs, tutorDocs] = await Promise.all([
      Promise.all(
        uniqueLearnerIds.map((learnerId) =>
          ctx.db
            .query("users")
            .withIndex("by_appId", (q) => q.eq("appId", learnerId))
            .first(),
        ),
      ),
      Promise.all(
        uniqueTutorIds.map((tutorId) =>
          ctx.db
            .query("tutors")
            .withIndex("by_appId", (q) => q.eq("appId", tutorId))
            .first(),
        ),
      ),
    ]);
    const learnerByAppId = new Map(
      learnerDocs
        .filter((u): u is NonNullable<typeof u> => Boolean(u))
        .map((u) => [u.appId, u]),
    );
    const tutorByAppId = new Map(
      tutorDocs
        .filter((t): t is NonNullable<typeof t> => Boolean(t))
        .map((t) => [t.appId, t]),
    );

    return rows.map((row) => {
      const learner = learnerByAppId.get(row.learnerId) ?? null;
      const tutor = tutorByAppId.get(row.tutorId) ?? null;
      return {
        booking: {
          id: row.appId,
          conversationId: row.conversationId,
          learnerId: row.learnerId,
          tutorId: row.tutorId,
          courseId: row.courseId,
          topic: row.topic,
          startAt: row.startAt,
          durationMinutes: row.durationMinutes,
          sessionCount: row.sessionCount,
          completedSessionsCount: row.completedSessionsCount,
          price: row.price,
          meetingMode: row.meetingMode,
          brief: row.brief,
          difficultyTier: row.difficultyTier,
          diagnosticNotes: row.diagnosticNotes,
          agreedNoJoki: row.agreedNoJoki,
          meetingLink: row.meetingLink,
          status: row.status,
          escrowStatus: row.escrowStatus,
          declineReason: row.declineReason,
          paymentDeadlineAt: row.paymentDeadlineAt,
          acceptedAt: row.acceptedAt,
          paidAt: row.paidAt,
          tutorMarkedDoneAt: row.tutorMarkedDoneAt,
          completedAt: row.completedAt,
          cancelledAt: row.cancelledAt,
          cancelledBy: row.cancelledBy,
          createdAt: row.createdAt,
        },
        learnerName: learner?.name ?? row.learnerId,
        learnerEmail: learner?.email ?? "-",
        tutorName: tutor?.name ?? row.tutorId,
      };
    });
  },
});

export const resolveDispute = mutation({
  args: {
    bookingId: v.string(),
    resolution: v.union(v.literal("refund_learner"), v.literal("release_tutor")),
    resolutionNote: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
  },
  returns: serviceResultValidator(bookingObjectValidator),
  handler: async (ctx, args) => {
    const now = Date.now();
    const admin = await isAdminRequestAuthorized(ctx, {
      sessionToken: args.sessionToken,
      adminKey: args.adminKey,
      nowMs: now,
    });
    if (!admin.authorized) {
      return {
        ok: false as const,
        code: "UNAUTHORIZED",
        error: "Administrator access is required to resolve disputes.",
      };
    }

    const booking = await ctx.db
      .query("bookings")
      .withIndex("by_appId", (q) => q.eq("appId", args.bookingId))
      .first();
    if (!booking) {
      return {
        ok: false as const,
        code: "BOOKING_NOT_FOUND",
        error: "Session not found.",
      };
    }
    if (booking.status !== "disputed") {
      return {
        ok: false as const,
        code: "INVALID_STATE",
        error: "Only disputed sessions can be resolved here.",
      };
    }

    if (booking.autoCompleteJobId) {
      await ctx.scheduler.cancel(booking.autoCompleteJobId);
    }

    const note = args.resolutionNote?.trim().slice(0, 300);

    if (args.resolution === "refund_learner") {
      await ctx.db.patch("bookings", booking._id, {
        status: "cancelled",
        cancelledAt: now,
        cancelledBy: admin.adminUserId ?? "admin",
        escrowStatus: "refunded",
        autoCompleteJobId: undefined,
        declineReason: note
          ? `[Admin Refund] ${note}`
          : booking.declineReason ?? "Resolved by admin with full student refund.",
      });

      const payment = await ctx.db
        .query("payments")
        .withIndex("by_bookingId", (q) => q.eq("bookingId", booking.appId))
        .first();
      if (payment) {
        await ctx.db.patch("payments", payment._id, {
          status: "refunded",
          refundedAt: now,
        });
      }
    } else {
      const totalSessions = booking.sessionCount ?? 1;
      const remainingUnits = Math.max(
        1,
        totalSessions - (booking.completedSessionsCount ?? 0),
      );
      await ctx.db.patch("bookings", booking._id, {
        status: "completed",
        completedSessionsCount: totalSessions,
        completedAt: booking.completedAt ?? now,
        escrowStatus:
          booking.escrowStatus === "paid_out" ? "paid_out" : "ready_for_payout",
        autoCompleteJobId: undefined,
        declineReason: note ? `[Admin Release] ${note}` : booking.declineReason,
      });

      const tutor = await ctx.db
        .query("tutors")
        .withIndex("by_appId", (q) => q.eq("appId", booking.tutorId))
        .first();
      if (tutor) {
        await ctx.db.patch("tutors", tutor._id, {
          completedSessions: (tutor.completedSessions ?? 0) + remainingUnits,
        });
      }
    }

    const updated = await ctx.db.get("bookings", booking._id);
    const r = updated!;
    return {
      ok: true as const,
      data: {
        id: r.appId,
        conversationId: r.conversationId,
        learnerId: r.learnerId,
        tutorId: r.tutorId,
        courseId: r.courseId,
        topic: r.topic,
        startAt: r.startAt,
        durationMinutes: r.durationMinutes,
        sessionCount: r.sessionCount,
        completedSessionsCount: r.completedSessionsCount,
        price: r.price,
        meetingMode: r.meetingMode,
        brief: r.brief,
        difficultyTier: r.difficultyTier,
        diagnosticNotes: r.diagnosticNotes,
        agreedNoJoki: r.agreedNoJoki,
        meetingLink: r.meetingLink,
        status: r.status,
        escrowStatus: r.escrowStatus,
        declineReason: r.declineReason,
        paymentDeadlineAt: r.paymentDeadlineAt,
        acceptedAt: r.acceptedAt,
        paidAt: r.paidAt,
        tutorMarkedDoneAt: r.tutorMarkedDoneAt,
        completedAt: r.completedAt,
        cancelledAt: r.cancelledAt,
        cancelledBy: r.cancelledBy,
        createdAt: r.createdAt,
      },
    };
  },
});
