import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  generateAppId,
  isDemoFallbackAllowed,
  mapTutorDoc,
  resolveActorUser,
} from "./lib/auth";
import {
  isStorageIdAlreadyReferenced,
  validateStoredUpload,
} from "./lib/storageValidation";
import { buildTutorScheduleMatrix } from "../lib/tutorDisplay";
import { rankVerifiedTutors } from "./matching";
import { languageValidator, tutorLocationValidator } from "./schema";
import {
  availabilitySlotObjectValidator,
  courseObjectValidator,
  isValidAppId,
  MAX_BIO_LENGTH,
  MAX_HOURLY_RATE_IDR,
  MAX_NAME_LENGTH,
  MAX_SLOT_LENGTH,
  MAX_TOPIC_LENGTH,
  sanitizeProofFileName,
  serviceResultValidator,
  tutorApplicationObjectValidator,
  tutorObjectValidator,
} from "./validators";

export const listCourses = query({
  args: {},
  returns: v.array(courseObjectValidator),
  handler: async (ctx) => {
    const rows = await ctx.db.query("courses").take(50);
    return rows.map((row) => ({
      id: row.appId,
      name: row.name,
      code: row.code,
      description: row.description,
      aliases: row.aliases,
      topics: row.topics,
    }));
  },
});

export const getTopics = query({
  args: { courseId: v.optional(v.string()) },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    if (args.courseId) {
      const courseId = args.courseId;
      const course = await ctx.db
        .query("courses")
        .withIndex("by_appId", (q) => q.eq("appId", courseId))
        .first();
      return course ? course.topics : [];
    }

    const courses = await ctx.db.query("courses").take(50);
    const seen = new Set<string>();
    const topics: string[] = [];
    for (const course of courses) {
      for (const topic of course.topics) {
        if (!seen.has(topic)) {
          seen.add(topic);
          topics.push(topic);
        }
      }
    }
    return topics;
  },
});

export const getTutorById = query({
  args: { tutorId: v.string() },
  returns: v.union(tutorObjectValidator, v.null()),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("tutors")
      .withIndex("by_appId", (q) => q.eq("appId", args.tutorId))
      .first();
    if (!row || !row.verified) return null;
    return await mapTutorDoc(ctx, row);
  },
});

export const searchTutors = query({
  args: {
    query: v.optional(v.string()),
    courseId: v.optional(v.string()),
    topic: v.optional(v.string()),
    maxBudget: v.optional(v.union(v.number(), v.null())),
    scheduleQuery: v.optional(v.string()),
    location: v.optional(v.string()),
    language: v.optional(v.string()),
  },
  returns: v.array(
    v.object({
      tutor: tutorObjectValidator,
      courses: v.array(courseObjectValidator),
      matchScore: v.optional(v.number()),
      matchReasons: v.array(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const maxBudget =
      typeof args.maxBudget === "number" && Number.isFinite(args.maxBudget)
        ? Math.max(0, args.maxBudget)
        : null;
    const [courseRows, tutorRows] = await Promise.all([
      ctx.db.query("courses").take(50),
      ctx.db
        .query("tutors")
        .withIndex("by_verified_and_hourlyRate", (q) =>
          maxBudget !== null
            ? q.eq("verified", true).lte("hourlyRate", maxBudget)
            : q.eq("verified", true),
        )
        .take(300),
    ]);

    const courses = courseRows.map((c) => ({
      id: c.appId,
      name: c.name,
      code: c.code,
      description: c.description,
      aliases: c.aliases,
      topics: c.topics,
    }));

    const tutors = await Promise.all(
      tutorRows.map((row) => mapTutorDoc(ctx, row)),
    );

    return rankVerifiedTutors(tutors, courses, args);
  },
});

export const getTutorAvailabilitySlots = query({
  args: { tutorId: v.string() },
  returns: v.array(availabilitySlotObjectValidator),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("availabilitySlots")
      .withIndex("by_tutorId_and_isActive", (q) =>
        q.eq("tutorId", args.tutorId).eq("isActive", true),
      )
      .take(50);

    return rows.map((row) => ({
      id: row.appId,
      tutorId: row.tutorId,
      dayOfWeek: row.dayOfWeek,
      startTime: row.startTime,
      endTime: row.endTime,
      isActive: row.isActive,
    }));
  },
});

export const upsertTutorAvailabilitySlots = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    actorUserId: v.optional(v.string()),
    slots: v.array(
      v.object({
        dayOfWeek: v.number(),
        startTime: v.string(),
        endTime: v.string(),
      }),
    ),
  },
  returns: serviceResultValidator(v.object({ count: v.number() })),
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

    const tutor = await ctx.db
      .query("tutors")
      .withIndex("by_userId", (q) => q.eq("userId", actor.appId))
      .first();
    if (!tutor) {
      return {
        ok: false as const,
        code: "TUTOR_NOT_FOUND",
        error: "Verified tutor profile not found for this account.",
      };
    }

    if (args.slots.length === 0 || args.slots.length > 35) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Active weekly availability must contain 1–35 slots.",
      };
    }

    const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
    const seenKeys = new Set<string>();
    const dedupedSlots: Array<{
      dayOfWeek: number;
      startTime: string;
      endTime: string;
    }> = [];

    for (const s of args.slots) {
      if (
        !Number.isInteger(s.dayOfWeek) ||
        s.dayOfWeek < 0 ||
        s.dayOfWeek > 6 ||
        !timeRegex.test(s.startTime) ||
        !timeRegex.test(s.endTime)
      ) {
        return {
          ok: false as const,
          code: "INVALID_INPUT",
          error: "Invalid day (0–6) or time format (HH:MM).",
        };
      }
      if (s.endTime <= s.startTime) {
        return {
          ok: false as const,
          code: "INVALID_INPUT",
          error: "Slot end time must be later than start time.",
        };
      }
      const key = `${s.dayOfWeek}-${s.startTime}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      dedupedSlots.push(s);
    }

    const existing = await ctx.db
      .query("availabilitySlots")
      .withIndex("by_tutorId_and_isActive", (q) =>
        q.eq("tutorId", tutor.appId).eq("isActive", true),
      )
      .take(100);
    for (const row of existing) {
      await ctx.db.delete("availabilitySlots", row._id);
    }

    const DAY_NAMES_ID = [
      "Minggu",
      "Senin",
      "Selasa",
      "Rabu",
      "Kamis",
      "Jumat",
      "Sabtu",
    ];
    const displaySlots: string[] = [];

    for (let i = 0; i < dedupedSlots.length; i += 1) {
      const s = dedupedSlots[i]!;
      await ctx.db.insert("availabilitySlots", {
        appId: `slot-${tutor.appId}-${now.toString(36)}-${i}`,
        tutorId: tutor.appId,
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
        isActive: true,
      });
      displaySlots.push(`${DAY_NAMES_ID[s.dayOfWeek]} ${s.startTime} WIB`);
    }

    await ctx.db.patch("tutors", tutor._id, { slots: displaySlots });

    return {
      ok: true as const,
      data: { count: dedupedSlots.length },
    };
  },
});

export const getTutorEarningsSummary = query({
  args: {
    sessionToken: v.optional(v.string()),
    actorUserId: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.union(
    v.object({
      tutorId: v.string(),
      heldIdr: v.number(),
      readyForPayoutIdr: v.number(),
      paidOutIdr: v.number(),
      completedSessions: v.number(),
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

    const tutor = await ctx.db
      .query("tutors")
      .withIndex("by_userId", (q) => q.eq("userId", actor.appId))
      .first();
    if (!tutor) return null;

    const [heldRows, readyRows, payoutRows] = await Promise.all([
      ctx.db
        .query("bookings")
        .withIndex("by_tutorId_and_escrowStatus", (q) =>
          q.eq("tutorId", tutor.appId).eq("escrowStatus", "held"),
        )
        .take(500),
      ctx.db
        .query("bookings")
        .withIndex("by_tutorId_and_escrowStatus", (q) =>
          q.eq("tutorId", tutor.appId).eq("escrowStatus", "ready_for_payout"),
        )
        .take(500),
      ctx.db
        .query("payouts")
        .withIndex("by_tutorId_and_createdAt", (q) => q.eq("tutorId", tutor.appId))
        .order("desc")
        .take(500),
    ]);

    const heldIdr = heldRows.reduce((sum, b) => sum + b.price, 0);
    const readyForPayoutIdr = readyRows.reduce((sum, b) => sum + b.price, 0);
    const paidOutIdr = payoutRows
      .filter((p) => p.status === "paid_out")
      .reduce((sum, p) => sum + p.amount, 0);

    return {
      tutorId: tutor.appId,
      heldIdr,
      readyForPayoutIdr,
      paidOutIdr,
      completedSessions: tutor.completedSessions ?? 0,
    };
  },
});

export const submitApplication = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    appId: v.optional(v.string()),
    userId: v.string(),
    name: v.string(),
    department: v.optional(v.string()),
    cohort: v.optional(v.number()),
    courseIds: v.array(v.string()),
    topics: v.array(v.string()),
    bio: v.string(),
    hourlyRate: v.number(),
    teachingMode: v.optional(tutorLocationValidator),
    campusSpots: v.optional(v.array(v.string())),
    languages: v.optional(v.array(languageValidator)),
    slots: v.array(v.string()),
    proofStorageId: v.optional(v.id("_storage")),
    proofFileName: v.optional(v.string()),
    payoutBankOrWallet: v.optional(v.string()),
    payoutAccountName: v.optional(v.string()),
    payoutAccountNumber: v.optional(v.string()),
  },
  returns: serviceResultValidator(tutorApplicationObjectValidator),
  handler: async (ctx, args) => {
    const now = Date.now();
    const user = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.userId,
      nowMs: now,
    });

    if (!user) {
      return {
        ok: false as const,
        code: "UNAUTHORIZED",
        error: "Please sign in first before applying as a tutor.",
      };
    }

    const trimmedName = args.name.trim();
    if (trimmedName.length < 2 || trimmedName.length > MAX_NAME_LENGTH) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: `Full name must be 2–${MAX_NAME_LENGTH} characters.`,
      };
    }

    const uniqueCourseIds = Array.from(
      new Set(args.courseIds.map((id) => id.trim()).filter(Boolean)),
    );
    if (uniqueCourseIds.length === 0 || uniqueCourseIds.length > 10) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Select at least one valid course.",
      };
    }

    const cleanTopics = Array.from(
      new Set(args.topics.map((t) => t.trim()).filter(Boolean)),
    ).slice(0, 20);
    if (
      cleanTopics.length === 0 ||
      cleanTopics.some((t) => t.length > MAX_TOPIC_LENGTH)
    ) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Select or enter at least one valid subtopic.",
      };
    }

    const trimmedBio = args.bio.trim();
    if (trimmedBio.length < 15 || trimmedBio.length > MAX_BIO_LENGTH) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: `Short bio must be 15–${MAX_BIO_LENGTH} characters.`,
      };
    }

    if (
      !Number.isSafeInteger(args.hourlyRate) ||
      args.hourlyRate <= 0 ||
      args.hourlyRate > MAX_HOURLY_RATE_IDR
    ) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "60-minute session rate must be between Rp1 and Rp10,000,000.",
      };
    }

    const cleanSlots = Array.from(
      new Set(args.slots.map((s) => s.trim()).filter(Boolean)),
    ).slice(0, 20);
    if (
      cleanSlots.length === 0 ||
      cleanSlots.some((s) => s.length > MAX_SLOT_LENGTH)
    ) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Add at least one available weekly time slot.",
      };
    }
    if (buildTutorScheduleMatrix({ id: "tmp", slots: cleanSlots }).length === 0) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error:
          "Use valid weekly slots such as 'Senin 19:00 WIB' or 'Wed 18:30 WIB'.",
      };
    }

    if (args.appId !== undefined && !isValidAppId(args.appId)) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Invalid application ID format.",
      };
    }

    if (!args.proofStorageId && !isDemoFallbackAllowed()) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Academic credential proof (KHS/transcript) is required.",
      };
    }

    const appId = args.appId ?? generateAppId("app-tutor", now);

    if (args.proofStorageId) {
      const reused = await isStorageIdAlreadyReferenced(
        ctx,
        args.proofStorageId,
        { table: "tutorApplications", appId },
      );
      if (reused) {
        return {
          ok: false as const,
          code: "DUPLICATE_PROOF_FILE",
          error: "This credential file is already linked to another record.",
        };
      }
      const check = await validateStoredUpload(ctx, args.proofStorageId, "proof");
      if (!check.ok) {
        return check;
      }
    }

    const validCourses = await ctx.db.query("courses").take(50);
    const validCourseIds = new Set(validCourses.map((c) => c.appId));
    if (uniqueCourseIds.some((cid) => !validCourseIds.has(cid))) {
      return {
        ok: false as const,
        code: "COURSE_NOT_FOUND",
        error: "One or more selected courses are not in the catalog.",
      };
    }

    const existing = await ctx.db
      .query("tutorApplications")
      .withIndex("by_appId", (q) => q.eq("appId", appId))
      .first();

    if (existing) {
      if (existing.userId !== user.appId) {
        return {
          ok: false as const,
          code: "CONFLICT",
          error: "Application ID is already in use.",
        };
      }
      const proofUrl = existing.proofStorageId
        ? ((await ctx.storage.getUrl(existing.proofStorageId)) ?? undefined)
        : undefined;
      return {
        ok: true as const,
        data: {
          id: existing.appId,
          userId: existing.userId,
          name: existing.name,
          department: existing.department,
          cohort: existing.cohort,
          courseIds: existing.courseIds,
          topics: existing.topics,
          bio: existing.bio,
          hourlyRate: existing.hourlyRate,
          teachingMode: existing.teachingMode,
          campusSpots: existing.campusSpots,
          languages: existing.languages,
          slots: existing.slots,
          proofStorageId: existing.proofStorageId,
          proofFileName: existing.proofFileName,
          proofUrl,
          payoutBankOrWallet: existing.payoutBankOrWallet,
          payoutAccountName: existing.payoutAccountName,
          payoutAccountNumber: existing.payoutAccountNumber,
          status: existing.status,
          reviewedBy: existing.reviewedBy,
          reviewedAt: existing.reviewedAt,
          rejectionReason: existing.rejectionReason,
          createdAt: existing.createdAt,
        },
      };
    }

    const department = args.department?.trim() || user.department;
    const cohort = args.cohort ?? user.cohortYear;
    const proofFileName = args.proofFileName
      ? sanitizeProofFileName(args.proofFileName)
      : undefined;
    const campusSpots = args.campusSpots
      ?.map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);
    const languages =
      args.languages && args.languages.length > 0 ? args.languages : ["id" as const];

    await ctx.db.insert("tutorApplications", {
      appId,
      userId: user.appId,
      name: trimmedName,
      department,
      cohort,
      courseIds: uniqueCourseIds,
      topics: cleanTopics,
      bio: trimmedBio,
      hourlyRate: args.hourlyRate,
      teachingMode: args.teachingMode ?? "hybrid",
      campusSpots,
      languages,
      slots: cleanSlots,
      proofStorageId: args.proofStorageId,
      proofFileName,
      payoutBankOrWallet: args.payoutBankOrWallet?.trim() || undefined,
      payoutAccountName: args.payoutAccountName?.trim() || undefined,
      payoutAccountNumber:
        args.payoutAccountNumber?.replace(/\s+/g, "").trim() || undefined,
      status: "pending",
      createdAt: now,
    });

    const proofUrl = args.proofStorageId
      ? ((await ctx.storage.getUrl(args.proofStorageId)) ?? undefined)
      : undefined;

    return {
      ok: true as const,
      data: {
        id: appId,
        userId: user.appId,
        name: trimmedName,
        department,
        cohort,
        courseIds: uniqueCourseIds,
        topics: cleanTopics,
        bio: trimmedBio,
        hourlyRate: args.hourlyRate,
        teachingMode: args.teachingMode ?? ("hybrid" as const),
        campusSpots,
        languages,
        slots: cleanSlots,
        proofStorageId: args.proofStorageId,
        proofFileName,
        proofUrl,
        payoutBankOrWallet: args.payoutBankOrWallet?.trim() || undefined,
        payoutAccountName: args.payoutAccountName?.trim() || undefined,
        payoutAccountNumber:
          args.payoutAccountNumber?.replace(/\s+/g, "").trim() || undefined,
        status: "pending" as const,
        createdAt: now,
      },
    };
  },
});

export const listApplications = query({
  args: {
    userId: v.string(),
    sessionToken: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.array(tutorApplicationObjectValidator),
  handler: async (ctx, args) => {
    const actor = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.userId,
      nowMs: args.nowMs,
    });
    if (!actor) return [];

    const rows = await ctx.db
      .query("tutorApplications")
      .withIndex("by_userId_and_createdAt", (q) => q.eq("userId", actor.appId))
      .order("desc")
      .take(50);

    return await Promise.all(
      rows.map(async (row) => ({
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
        proofUrl: row.proofStorageId
          ? ((await ctx.storage.getUrl(row.proofStorageId)) ?? undefined)
          : undefined,
        payoutBankOrWallet: row.payoutBankOrWallet,
        payoutAccountName: row.payoutAccountName,
        payoutAccountNumber: row.payoutAccountNumber,
        status: row.status,
        reviewedBy: row.reviewedBy,
        reviewedAt: row.reviewedAt,
        rejectionReason: row.rejectionReason,
        createdAt: row.createdAt,
      })),
    );
  },
});
