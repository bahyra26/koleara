import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  env,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  canRevealSensitiveContact,
  isAdminRequestAuthorized,
  mapTutorDoc,
  mapUserDoc,
  resolveActorUser,
} from "./lib/auth";
import { hasTutorScheduleConflict } from "./lib/schedule";
import {
  isStorageIdAlreadyReferenced,
  validateStoredUpload,
} from "./lib/storageValidation";
import { paymentModeValidator } from "./schema";
import {
  bookingObjectValidator,
  courseObjectValidator,
  escapeHtml,
  paymentConfigObjectValidator,
  paymentObjectValidator,
  sanitizeProofFileName,
  serviceResultValidator,
  tutorObjectValidator,
  userObjectValidator,
} from "./validators";

async function mapPaymentDoc(
  ctx: QueryCtx | MutationCtx,
  row: Doc<"payments">,
  options?: { includeProof?: boolean },
) {
  const includeProof = options?.includeProof ?? true;
  const proofUrl =
    includeProof && row.proofStorageId
      ? ((await ctx.storage.getUrl(row.proofStorageId)) ?? undefined)
      : undefined;
  return {
    id: row.appId,
    bookingId: row.bookingId,
    amount: row.amount,
    status: row.status,
    paymentMethod: row.paymentMethod,
    proofName: includeProof ? row.proofName : undefined,
    proofStorageId: includeProof ? row.proofStorageId : undefined,
    proofUrl,
    midtransOrderId: row.midtransOrderId,
    midtransTransactionId: row.midtransTransactionId,
    midtransSnapToken: includeProof ? row.midtransSnapToken : undefined,
    midtransRedirectUrl: includeProof ? row.midtransRedirectUrl : undefined,
    submittedAt: row.submittedAt,
    verifiedAt: row.verifiedAt,
    paidAt: row.paidAt,
    refundedAt: row.refundedAt,
    rejectionReason: row.rejectionReason,
  };
}

function normalizeDefaultQrisUrl(url: string | undefined): string {
  const trimmed = url?.trim();
  if (!trimmed || trimmed === "/qris-koleara.png") {
    return "/qris-koleara.svg";
  }
  return trimmed;
}

async function resolvePaymentConfig(ctx: QueryCtx | MutationCtx) {
  const saved = await ctx.db
    .query("paymentConfigs")
    .withIndex("by_key", (q) => q.eq("key", "default"))
    .first();

  const midtransEnabled = Boolean(env.MIDTRANS_SERVER_KEY?.trim());
  if (saved) {
    const fallbackUrl = normalizeDefaultQrisUrl(
      saved.qrisImageUrl ?? env.KOLEARA_STATIC_QRIS_URL,
    );
    const qrisImageUrl = saved.qrisStorageId
      ? ((await ctx.storage.getUrl(saved.qrisStorageId)) ?? fallbackUrl)
      : fallbackUrl;
    return {
      mode: saved.mode,
      merchantName: saved.merchantName,
      qrisImageUrl,
      instructions: saved.instructions,
      accountInfo: saved.accountInfo,
      midtransEnabled,
      updatedAt: saved.updatedAt,
    };
  }

  return {
    mode: "static_qris" as const,
    merchantName: env.KOLEARA_STATIC_QRIS_MERCHANT?.trim() || "KOLEARA ITS",
    qrisImageUrl: normalizeDefaultQrisUrl(env.KOLEARA_STATIC_QRIS_URL),
    instructions:
      "Scan QRIS KOLEARA with your e-wallet or mobile banking app for the exact amount, then upload your transfer receipt for admin verification.",
    accountInfo: undefined,
    midtransEnabled,
    updatedAt: 0,
  };
}

export const getPaymentConfig = query({
  args: {},
  returns: paymentConfigObjectValidator,
  handler: async (ctx) => {
    return await resolvePaymentConfig(ctx);
  },
});

export const updatePaymentConfig = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
    mode: paymentModeValidator,
    merchantName: v.string(),
    qrisImageUrl: v.optional(v.string()),
    qrisStorageId: v.optional(v.id("_storage")),
    instructions: v.string(),
    accountInfo: v.optional(v.string()),
  },
  returns: serviceResultValidator(paymentConfigObjectValidator),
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
        error: "Administrator access is required to update QRIS settings.",
      };
    }

    const merchantName = args.merchantName.trim();
    const instructions = args.instructions.trim();
    if (merchantName.length < 2 || merchantName.length > 100) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Merchant name must be 2–100 characters.",
      };
    }
    if (instructions.length < 5 || instructions.length > 500) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Checkout instructions must be 5–500 characters.",
      };
    }

    if (args.qrisStorageId) {
      const reused = await isStorageIdAlreadyReferenced(
        ctx,
        args.qrisStorageId,
        { table: "paymentConfigs", appId: "default" },
      );
      if (reused) {
        return {
          ok: false as const,
          code: "DUPLICATE_PROOF_FILE",
          error: "This QRIS image is already linked to another record.",
        };
      }
      const check = await validateStoredUpload(
        ctx,
        args.qrisStorageId,
        "qris_image",
      );
      if (!check.ok) {
        return check;
      }
    }

    const existing = await ctx.db
      .query("paymentConfigs")
      .withIndex("by_key", (q) => q.eq("key", "default"))
      .first();

    if (existing) {
      if (
        existing.qrisStorageId &&
        args.qrisStorageId &&
        existing.qrisStorageId !== args.qrisStorageId
      ) {
        await ctx.storage.delete(existing.qrisStorageId);
      }
      await ctx.db.patch("paymentConfigs", existing._id, {
        mode: args.mode,
        merchantName,
        qrisImageUrl: args.qrisImageUrl?.trim() || existing.qrisImageUrl,
        qrisStorageId: args.qrisStorageId ?? existing.qrisStorageId,
        instructions,
        accountInfo: args.accountInfo?.trim() || undefined,
        updatedAt: now,
        updatedBy: admin.adminUserId,
      });
    } else {
      await ctx.db.insert("paymentConfigs", {
        key: "default",
        mode: args.mode,
        merchantName,
        qrisImageUrl: args.qrisImageUrl?.trim() || undefined,
        qrisStorageId: args.qrisStorageId,
        instructions,
        accountInfo: args.accountInfo?.trim() || undefined,
        updatedAt: now,
        updatedBy: admin.adminUserId,
      });
    }

    return {
      ok: true as const,
      data: await resolvePaymentConfig(ctx),
    };
  },
});

export const getCheckoutByBooking = query({
  args: {
    bookingId: v.string(),
    userId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.union(
    v.object({
      booking: bookingObjectValidator,
      payment: paymentObjectValidator,
      tutor: tutorObjectValidator,
      learner: userObjectValidator,
      course: courseObjectValidator,
      paymentConfig: paymentConfigObjectValidator,
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const booking = await ctx.db
      .query("bookings")
      .withIndex("by_appId", (q) => q.eq("appId", args.bookingId))
      .first();
    if (!booking) return null;

    const [tutor, learner, course, paymentRow, paymentConfig, admin, actor] =
      await Promise.all([
        ctx.db
          .query("tutors")
          .withIndex("by_appId", (q) => q.eq("appId", booking.tutorId))
          .first(),
        ctx.db
          .query("users")
          .withIndex("by_appId", (q) => q.eq("appId", booking.learnerId))
          .first(),
        ctx.db
          .query("courses")
          .withIndex("by_appId", (q) => q.eq("appId", booking.courseId))
          .first(),
        ctx.db
          .query("payments")
          .withIndex("by_bookingId", (q) => q.eq("bookingId", booking.appId))
          .first(),
        resolvePaymentConfig(ctx),
        isAdminRequestAuthorized(ctx, {
          sessionToken: args.sessionToken,
          adminKey: args.adminKey,
          nowMs: args.nowMs,
        }),
        resolveActorUser(ctx, {
          sessionToken: args.sessionToken,
          fallbackUserId: args.userId,
          nowMs: args.nowMs,
        }),
      ]);

    if (!tutor || !learner || !course) return null;

    const isParticipant = Boolean(
      actor && (booking.learnerId === actor.appId || tutor.userId === actor.appId),
    );
    if (!admin.authorized && !isParticipant) {
      return null;
    }

    const revealContact =
      admin.authorized || canRevealSensitiveContact(booking.status);
    const includeProof =
      admin.authorized || Boolean(actor && actor.appId === booking.learnerId);

    const payment = paymentRow
      ? await mapPaymentDoc(ctx, paymentRow, { includeProof })
      : {
          id: `pay-${booking.appId}`,
          bookingId: booking.appId,
          amount: booking.price,
          status:
            booking.status === "paid" || booking.status === "completed"
              ? ("paid" as const)
              : ("unpaid" as const),
          paymentMethod: paymentConfig.mode,
        };

    return {
      booking: {
        id: booking.appId,
        conversationId: booking.conversationId,
        learnerId: booking.learnerId,
        tutorId: booking.tutorId,
        courseId: booking.courseId,
        topic: booking.topic,
        startAt: booking.startAt,
        durationMinutes: booking.durationMinutes,
        sessionCount: booking.sessionCount,
        completedSessionsCount: booking.completedSessionsCount,
        price: booking.price,
        meetingMode: booking.meetingMode,
        brief: booking.brief,
        difficultyTier: booking.difficultyTier,
        diagnosticNotes: booking.diagnosticNotes,
        agreedNoJoki: booking.agreedNoJoki,
        meetingLink: revealContact ? booking.meetingLink : undefined,
        status: booking.status,
        escrowStatus: booking.escrowStatus,
        declineReason: booking.declineReason,
        paymentDeadlineAt: booking.paymentDeadlineAt,
        acceptedAt: booking.acceptedAt,
        paidAt: booking.paidAt,
        tutorMarkedDoneAt: booking.tutorMarkedDoneAt,
        completedAt: booking.completedAt,
        cancelledAt: booking.cancelledAt,
        cancelledBy: booking.cancelledBy,
        createdAt: booking.createdAt,
      },
      payment,
      tutor: await mapTutorDoc(ctx, tutor),
      learner: await mapUserDoc(ctx, learner, { includePrivate: revealContact }),
      course: {
        id: course.appId,
        name: course.name,
        code: course.code,
        description: course.description,
        aliases: course.aliases,
        topics: course.topics,
      },
      paymentConfig,
    };
  },
});

export const startPayment = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    bookingId: v.string(),
    actorUserId: v.string(),
  },
  returns: serviceResultValidator(paymentObjectValidator),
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

    const booking = await ctx.db
      .query("bookings")
      .withIndex("by_appId", (q) => q.eq("appId", args.bookingId))
      .first();
    if (!booking) {
      return {
        ok: false as const,
        code: "BOOKING_NOT_FOUND",
        error: "Booking not found.",
      };
    }

    if (booking.learnerId !== actor.appId) {
      return {
        ok: false as const,
        code: "FORBIDDEN",
        error: "Only the student who booked this session can open checkout.",
      };
    }

    if (booking.status === "paid" || booking.status === "completed") {
      return {
        ok: false as const,
        code: "ALREADY_PAID",
        error: "This session has already been paid.",
      };
    }

    if (booking.status !== "accepted") {
      return {
        ok: false as const,
        code: "NOT_ACCEPTED",
        error: "Checkout is only available once the tutor accepts the session.",
      };
    }

    const config = await resolvePaymentConfig(ctx);
    const existing = await ctx.db
      .query("payments")
      .withIndex("by_bookingId", (q) => q.eq("bookingId", booking.appId))
      .first();

    if (existing) {
      if (existing.status === "paid") {
        return {
          ok: false as const,
          code: "ALREADY_PAID",
          error: "This payment is already verified.",
        };
      }
      return {
        ok: true as const,
        data: await mapPaymentDoc(ctx, existing),
      };
    }

    const appId = `pay-${booking.appId}`;
    const insertedId = await ctx.db.insert("payments", {
      appId,
      bookingId: booking.appId,
      amount: booking.price,
      status: "unpaid",
      paymentMethod: config.mode,
    });
    const inserted = await ctx.db.get("payments", insertedId);

    return {
      ok: true as const,
      data: await mapPaymentDoc(ctx, inserted!),
    };
  },
});

export const submitDemoProof = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    bookingId: v.string(),
    actorUserId: v.string(),
    proofName: v.optional(v.string()),
    proofStorageId: v.optional(v.id("_storage")),
  },
  returns: serviceResultValidator(paymentObjectValidator),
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

    const booking = await ctx.db
      .query("bookings")
      .withIndex("by_appId", (q) => q.eq("appId", args.bookingId))
      .first();
    if (!booking) {
      return {
        ok: false as const,
        code: "BOOKING_NOT_FOUND",
        error: "Booking not found.",
      };
    }

    if (booking.learnerId !== actor.appId) {
      return {
        ok: false as const,
        code: "FORBIDDEN",
        error: "Only the student who booked this session can submit a receipt.",
      };
    }

    if (booking.status !== "accepted") {
      return {
        ok: false as const,
        code: "NOT_ACCEPTED",
        error: "This booking is not awaiting payment.",
      };
    }

    if (
      booking.startAt <= now ||
      (booking.paymentDeadlineAt !== undefined && now > booking.paymentDeadlineAt)
    ) {
      await ctx.db.patch("bookings", booking._id, {
        status: "expired",
        escrowStatus: "none",
      });
      return {
        ok: false as const,
        code: "OFFER_EXPIRED",
        error: "Payment window has expired. Please request a new session slot.",
      };
    }

    const existing = await ctx.db
      .query("payments")
      .withIndex("by_bookingId", (q) => q.eq("bookingId", booking.appId))
      .first();

    if (existing?.status === "paid") {
      return {
        ok: false as const,
        code: "ALREADY_PAID",
        error: "This payment has already been verified.",
      };
    }
    if (existing?.status === "pending_verification") {
      return {
        ok: false as const,
        code: "ALREADY_SUBMITTED",
        error: "A transfer receipt has already been submitted and is awaiting admin review.",
      };
    }

    const appId = existing?.appId ?? `pay-${booking.appId}`;

    if (args.proofStorageId) {
      const reusedElsewhere = await isStorageIdAlreadyReferenced(
        ctx,
        args.proofStorageId,
        { table: "payments", appId },
      );
      if (reusedElsewhere) {
        return {
          ok: false as const,
          code: "DUPLICATE_PROOF_FILE",
          error: "This receipt file has already been submitted for another record.",
        };
      }

      const check = await validateStoredUpload(ctx, args.proofStorageId, "proof");
      if (!check.ok) {
        return check;
      }
    }

    const safeFileName = sanitizeProofFileName(args.proofName);

    let docId = existing?._id;
    if (existing) {
      if (
        existing.proofStorageId &&
        args.proofStorageId &&
        existing.proofStorageId !== args.proofStorageId
      ) {
        await ctx.storage.delete(existing.proofStorageId);
      }
      await ctx.db.patch("payments", existing._id, {
        status: "pending_verification",
        paymentMethod: "static_qris",
        proofName: safeFileName,
        ...(args.proofStorageId ? { proofStorageId: args.proofStorageId } : {}),
        submittedAt: now,
        rejectionReason: undefined,
      });
    } else {
      docId = await ctx.db.insert("payments", {
        appId,
        bookingId: booking.appId,
        amount: booking.price,
        status: "pending_verification",
        paymentMethod: "static_qris",
        proofName: safeFileName,
        proofStorageId: args.proofStorageId,
        submittedAt: now,
      });
    }

    const updated = await ctx.db.get("payments", docId!);
    return {
      ok: true as const,
      data: await mapPaymentDoc(ctx, updated!),
    };
  },
});

/**
 * Admin manual verification for Static QRIS (primary payment flow before Midtrans live).
 */
export const simulateVerification = mutation({
  args: {
    bookingId: v.string(),
    decision: v.union(v.literal("approve"), v.literal("reject")),
    rejectionReason: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    adminKey: v.optional(v.string()),
  },
  returns: serviceResultValidator(paymentObjectValidator),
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

    const [booking, payment] = await Promise.all([
      ctx.db
        .query("bookings")
        .withIndex("by_appId", (q) => q.eq("appId", args.bookingId))
        .first(),
      ctx.db
        .query("payments")
        .withIndex("by_bookingId", (q) => q.eq("bookingId", args.bookingId))
        .first(),
    ]);

    if (!booking || !payment) {
      return {
        ok: false as const,
        code: "PAYMENT_NOT_FOUND",
        error: "Payment record not found.",
      };
    }

    if (
      payment.status !== "pending_verification" ||
      booking.status !== "accepted"
    ) {
      return {
        ok: false as const,
        code: "INVALID_STATE",
        error: "Verification can only run while payment is pending review.",
      };
    }

    if (args.decision === "approve") {
      const conflicted = await hasTutorScheduleConflict(ctx, {
        tutorId: booking.tutorId,
        startAt: booking.startAt,
        durationMinutes: booking.durationMinutes,
        sessionCount: booking.sessionCount,
        completedSessionsCount: booking.completedSessionsCount,
        status: booking.status,
        excludeBookingAppId: booking.appId,
      });
      if (conflicted) {
        return {
          ok: false as const,
          code: "SCHEDULE_CONFLICT",
          error:
            "This schedule slot was already claimed by another active session. Reject/refund this payment.",
        };
      }

      if (booking.paymentExpiryJobId) {
        await ctx.scheduler.cancel(booking.paymentExpiryJobId);
      }
      await ctx.db.patch("payments", payment._id, {
        status: "paid",
        verifiedAt: now,
        paidAt: now,
        rejectionReason: undefined,
      });
      await ctx.db.patch("bookings", booking._id, {
        status: "paid",
        paidAt: now,
        escrowStatus: "held",
      });

      const [learner, tutor] = await Promise.all([
        ctx.db
          .query("users")
          .withIndex("by_appId", (q) => q.eq("appId", booking.learnerId))
          .first(),
        ctx.db
          .query("tutors")
          .withIndex("by_appId", (q) => q.eq("appId", booking.tutorId))
          .first(),
      ]);
      const safeTopic = escapeHtml(booking.topic);
      if (learner) {
        await ctx.scheduler.runAfter(0, internal.notifications.sendTransactionalEmail, {
          to: learner.email,
          subject: `[KOLEARA] Payment Verified: ${booking.topic} Scheduled`,
          html: `<p>Hi ${escapeHtml(learner.name)},</p><p>Your escrow payment of <strong>Rp${payment.amount.toLocaleString("id-ID")}</strong> has been verified. The meeting link and tutor WhatsApp contact are now unlocked in My Sessions.</p>`,
        });
      }
      if (tutor) {
        const tutorUser = await ctx.db
          .query("users")
          .withIndex("by_appId", (q) => q.eq("appId", tutor.userId))
          .first();
        if (tutorUser) {
          await ctx.scheduler.runAfter(0, internal.notifications.sendTransactionalEmail, {
            to: tutorUser.email,
            subject: `[KOLEARA] Session ${booking.topic} Paid into Escrow`,
            html: `<p>Hi ${escapeHtml(tutor.name)},</p><p>The student payment for <strong>${safeTopic}</strong> is now held in KOLEARA escrow. Please ensure your meeting link or campus spot is set in Tutor Dashboard.</p>`,
          });
        }
      }

      const updated = await ctx.db.get("payments", payment._id);
      return {
        ok: true as const,
        data: await mapPaymentDoc(ctx, updated!),
      };
    }

    const rejectionReason =
      args.rejectionReason?.trim().slice(0, 300) ||
      "Transfer receipt was declined by admin. Please upload a clear payment screenshot.";
    await ctx.db.patch("payments", payment._id, {
      status: "rejected",
      verifiedAt: now,
      rejectionReason,
    });

    if (booking.paymentExpiryJobId) {
      await ctx.scheduler.cancel(booking.paymentExpiryJobId);
    }

    if (booking.startAt <= now) {
      await ctx.db.patch("bookings", booking._id, {
        status: "expired",
        escrowStatus: "none",
        paymentExpiryJobId: undefined,
      });
    } else {
      const nextDeadline = Math.min(
        booking.startAt,
        Math.max(booking.paymentDeadlineAt ?? 0, now + 30 * 60_000),
      );
      const nextJobId = await ctx.scheduler.runAt(
        nextDeadline,
        internal.bookings.expireUnpaidBooking,
        { bookingId: booking.appId },
      );
      await ctx.db.patch("bookings", booking._id, {
        paymentDeadlineAt: nextDeadline,
        paymentExpiryJobId: nextJobId,
      });
    }

    const updated = await ctx.db.get("payments", payment._id);
    return {
      ok: true as const,
      data: await mapPaymentDoc(ctx, updated!),
    };
  },
});

// ============================================================================
// Internal Midtrans Helpers (Ready-to-plug when MIDTRANS_SERVER_KEY is set)
// ============================================================================

export const getBookingForMidtransInternal = internalQuery({
  args: {
    bookingId: v.string(),
    sessionToken: v.optional(v.string()),
    actorUserId: v.optional(v.string()),
    nowMs: v.number(),
  },
  returns: v.union(
    v.object({
      bookingId: v.string(),
      learnerId: v.string(),
      learnerName: v.string(),
      learnerEmail: v.string(),
      tutorName: v.string(),
      courseName: v.string(),
      topic: v.string(),
      amount: v.number(),
      status: v.string(),
      existingPaymentStatus: v.optional(v.string()),
      existingOrderId: v.optional(v.string()),
      existingSnapToken: v.optional(v.string()),
      existingRedirectUrl: v.optional(v.string()),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.actorUserId,
      nowMs: args.nowMs,
    });
    if (!actor) return null;

    const booking = await ctx.db
      .query("bookings")
      .withIndex("by_appId", (q) => q.eq("appId", args.bookingId))
      .first();
    if (!booking || booking.learnerId !== actor.appId) return null;
    if (
      booking.startAt <= args.nowMs ||
      (booking.paymentDeadlineAt !== undefined &&
        args.nowMs > booking.paymentDeadlineAt)
    ) {
      return null;
    }

    const [tutor, course, payment] = await Promise.all([
      ctx.db
        .query("tutors")
        .withIndex("by_appId", (q) => q.eq("appId", booking.tutorId))
        .first(),
      ctx.db
        .query("courses")
        .withIndex("by_appId", (q) => q.eq("appId", booking.courseId))
        .first(),
      ctx.db
        .query("payments")
        .withIndex("by_bookingId", (q) => q.eq("bookingId", booking.appId))
        .first(),
    ]);
    if (!tutor || !course) return null;

    return {
      bookingId: booking.appId,
      learnerId: actor.appId,
      learnerName: actor.name,
      learnerEmail: actor.email,
      tutorName: tutor.name,
      courseName: course.name,
      topic: booking.topic,
      amount: booking.price,
      status: booking.status,
      existingPaymentStatus: payment?.status,
      existingOrderId: payment?.midtransOrderId,
      existingSnapToken: payment?.midtransSnapToken,
      existingRedirectUrl: payment?.midtransRedirectUrl,
    };
  },
});

export const attachMidtransSnapInternal = internalMutation({
  args: {
    bookingId: v.string(),
    orderId: v.string(),
    snapToken: v.string(),
    redirectUrl: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const booking = await ctx.db
      .query("bookings")
      .withIndex("by_appId", (q) => q.eq("appId", args.bookingId))
      .first();
    if (!booking) return null;

    const existing = await ctx.db
      .query("payments")
      .withIndex("by_bookingId", (q) => q.eq("bookingId", booking.appId))
      .first();

    if (existing) {
      await ctx.db.patch("payments", existing._id, {
        paymentMethod: "midtrans",
        midtransOrderId: args.orderId,
        midtransSnapToken: args.snapToken,
        midtransRedirectUrl: args.redirectUrl,
      });
    } else {
      await ctx.db.insert("payments", {
        appId: `pay-${booking.appId}`,
        bookingId: booking.appId,
        amount: booking.price,
        status: "unpaid",
        paymentMethod: "midtrans",
        midtransOrderId: args.orderId,
        midtransSnapToken: args.snapToken,
        midtransRedirectUrl: args.redirectUrl,
      });
    }
    return null;
  },
});

export const handleMidtransWebhookInternal = internalMutation({
  args: {
    orderId: v.string(),
    transactionStatus: v.string(),
    fraudStatus: v.optional(v.string()),
    transactionId: v.optional(v.string()),
    paymentType: v.optional(v.string()),
    grossAmount: v.number(),
  },
  returns: v.object({
    handled: v.boolean(),
    idempotent: v.optional(v.boolean()),
    status: v.string(),
  }),
  handler: async (ctx, args) => {
    const payment = await ctx.db
      .query("payments")
      .withIndex("by_midtransOrderId", (q) => q.eq("midtransOrderId", args.orderId))
      .first();
    if (!payment) {
      return { handled: false, status: "order_not_found" };
    }

    const booking = await ctx.db
      .query("bookings")
      .withIndex("by_appId", (q) => q.eq("appId", payment.bookingId))
      .first();
    if (!booking) {
      return { handled: false, status: "booking_not_found" };
    }

    if (Math.round(args.grossAmount) !== Math.round(payment.amount)) {
      return { handled: false, status: "amount_mismatch" };
    }

    const now = Date.now();
    const isSettled =
      args.transactionStatus === "settlement" ||
      (args.transactionStatus === "capture" &&
        (!args.fraudStatus || args.fraudStatus === "accept"));

    if (isSettled) {
      if (payment.status === "paid" && booking.status === "paid") {
        return { handled: true, idempotent: true, status: "paid" };
      }
      if (payment.status === "refunded") {
        return { handled: true, idempotent: true, status: "refund_required" };
      }

      const conflicted = await hasTutorScheduleConflict(ctx, {
        tutorId: booking.tutorId,
        startAt: booking.startAt,
        durationMinutes: booking.durationMinutes,
        sessionCount: booking.sessionCount,
        completedSessionsCount: booking.completedSessionsCount,
        status: booking.status,
        excludeBookingAppId: booking.appId,
      });
      if (booking.status !== "accepted" || conflicted) {
        await ctx.db.patch("payments", payment._id, {
          status: "refunded",
          paymentMethod: args.paymentType ?? "midtrans",
          midtransTransactionId: args.transactionId,
          paidAt: now,
          refundedAt: now,
          rejectionReason:
            "Payment arrived after deadline or schedule conflict; queued for full refund.",
        });
        await ctx.db.patch("bookings", booking._id, {
          status: "cancelled",
          cancelledAt: booking.cancelledAt ?? now,
          cancelledBy: booking.cancelledBy ?? "system-midtrans-late",
          escrowStatus: "refunded",
          declineReason:
            booking.declineReason ??
            "Payment arrived after deadline or slot conflict (full refund).",
        });
        return { handled: true, status: "refund_required" };
      }

      if (booking.paymentExpiryJobId) {
        await ctx.scheduler.cancel(booking.paymentExpiryJobId);
      }
      await ctx.db.patch("payments", payment._id, {
        status: "paid",
        paymentMethod: args.paymentType ?? "midtrans",
        midtransTransactionId: args.transactionId,
        verifiedAt: now,
        paidAt: now,
        rejectionReason: undefined,
      });
      await ctx.db.patch("bookings", booking._id, {
        status: "paid",
        paidAt: now,
        escrowStatus: "held",
      });
      return { handled: true, status: "paid" };
    }

    if (
      args.transactionStatus === "expire" ||
      args.transactionStatus === "cancel" ||
      args.transactionStatus === "deny"
    ) {
      if (payment.status === "paid" || payment.status === "refunded") {
        return { handled: true, idempotent: true, status: "already_paid" };
      }
      await ctx.db.patch("payments", payment._id, {
        status: "rejected",
        midtransTransactionId: args.transactionId,
        midtransSnapToken: undefined,
        midtransRedirectUrl: undefined,
        rejectionReason: `Midtrans transaction ${args.transactionStatus}.`,
      });
      const deadlineReached = now >= (booking.paymentDeadlineAt ?? booking.startAt);
      if (
        booking.status === "accepted" &&
        args.transactionStatus === "expire" &&
        deadlineReached
      ) {
        if (booking.paymentExpiryJobId) {
          await ctx.scheduler.cancel(booking.paymentExpiryJobId);
        }
        await ctx.db.patch("bookings", booking._id, {
          status: "expired",
          escrowStatus: "none",
        });
      }
      return { handled: true, status: args.transactionStatus };
    }

    return { handled: true, status: args.transactionStatus };
  },
});
