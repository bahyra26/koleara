import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  generateAppId,
  mapTutorDoc,
  mapUserDoc,
  resolveActorUser,
} from "./lib/auth";
import {
  bookingObjectValidator,
  conversationObjectValidator,
  courseObjectValidator,
  isValidAppId,
  MAX_MESSAGE_LENGTH,
  messageObjectValidator,
  paymentObjectValidator,
  serviceResultValidator,
  tutorObjectValidator,
  userObjectValidator,
} from "./validators";

export const getOrCreateConversation = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    appId: v.optional(v.string()),
    learnerId: v.string(),
    tutorId: v.string(),
  },
  returns: serviceResultValidator(conversationObjectValidator),
  handler: async (ctx, args) => {
    if (args.appId !== undefined && !isValidAppId(args.appId)) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Invalid conversation ID format.",
      };
    }

    const now = Date.now();
    const [learner, tutor] = await Promise.all([
      resolveActorUser(ctx, {
        sessionToken: args.sessionToken,
        fallbackUserId: args.learnerId,
        nowMs: now,
      }),
      ctx.db
        .query("tutors")
        .withIndex("by_appId", (q) => q.eq("appId", args.tutorId))
        .first(),
    ]);

    if (!learner) {
      return {
        ok: false as const,
        code: "USER_NOT_FOUND",
        error: "Login session not found.",
      };
    }
    if (!tutor || !tutor.verified) {
      return {
        ok: false as const,
        code: "TUTOR_NOT_FOUND",
        error: "Verified tutor not found.",
      };
    }
    if (tutor.userId === learner.appId) {
      return {
        ok: false as const,
        code: "SELF_CHAT_NOT_ALLOWED",
        error:
          "You are signed in as this tutor. Switch to a student account to message this profile.",
      };
    }

    const existing = await ctx.db
      .query("conversations")
      .withIndex("by_learnerId_and_tutorId", (q) =>
        q.eq("learnerId", learner.appId).eq("tutorId", args.tutorId),
      )
      .first();

    if (existing) {
      return {
        ok: true as const,
        data: {
          id: existing.appId,
          learnerId: existing.learnerId,
          tutorId: existing.tutorId,
          lastMessageAt: existing.lastMessageAt,
        },
      };
    }

    const appId = args.appId ?? generateAppId("conv", now);
    await ctx.db.insert("conversations", {
      appId,
      learnerId: learner.appId,
      tutorId: args.tutorId,
      lastMessageAt: now,
      unreadByLearner: 0,
      unreadByTutor: 0,
    });

    return {
      ok: true as const,
      data: {
        id: appId,
        learnerId: learner.appId,
        tutorId: args.tutorId,
        lastMessageAt: now,
      },
    };
  },
});

export const listConversations = query({
  args: {
    userId: v.string(),
    sessionToken: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      conversation: conversationObjectValidator,
      learner: userObjectValidator,
      tutor: tutorObjectValidator,
      peerName: v.string(),
      peerRoleLabel: v.string(),
      lastMessage: v.union(messageObjectValidator, v.null()),
      unreadCount: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.userId,
      nowMs: args.nowMs,
    });
    if (!actor) return [];

    const [asLearnerConvs, myTutors] = await Promise.all([
      ctx.db
        .query("conversations")
        .withIndex("by_learnerId_and_lastMessageAt", (q) =>
          q.eq("learnerId", actor.appId),
        )
        .order("desc")
        .take(100),
      ctx.db
        .query("tutors")
        .withIndex("by_userId", (q) => q.eq("userId", actor.appId))
        .take(5),
    ]);

    const asTutorConvLists = await Promise.all(
      myTutors.map((t) =>
        ctx.db
          .query("conversations")
          .withIndex("by_tutorId_and_lastMessageAt", (q) =>
            q.eq("tutorId", t.appId),
          )
          .order("desc")
          .take(100),
      ),
    );

    const convByAppId = new Map<string, (typeof asLearnerConvs)[number]>();
    for (const conv of asLearnerConvs) {
      convByAppId.set(conv.appId, conv);
    }
    for (const list of asTutorConvLists) {
      for (const conv of list) {
        convByAppId.set(conv.appId, conv);
      }
    }

    const conversations = Array.from(convByAppId.values());
    if (conversations.length === 0) return [];

    const uniqueLearnerIds = Array.from(
      new Set(conversations.map((c) => c.learnerId)),
    );
    const uniqueTutorIds = Array.from(
      new Set(conversations.map((c) => c.tutorId)),
    );

    const [learnerDocs, tutorDocs] = await Promise.all([
      Promise.all(
        uniqueLearnerIds.map((uid) =>
          ctx.db
            .query("users")
            .withIndex("by_appId", (q) => q.eq("appId", uid))
            .first(),
        ),
      ),
      Promise.all(
        uniqueTutorIds.map((tid) =>
          ctx.db
            .query("tutors")
            .withIndex("by_appId", (q) => q.eq("appId", tid))
            .first(),
        ),
      ),
    ]);

    const mappedLearners = await Promise.all(
      learnerDocs
        .filter((u): u is NonNullable<typeof u> => Boolean(u))
        .map(async (u) => [u.appId, await mapUserDoc(ctx, u)] as const),
    );
    const mappedTutors = await Promise.all(
      tutorDocs
        .filter((t): t is NonNullable<typeof t> => Boolean(t))
        .map(async (t) => [t.appId, await mapTutorDoc(ctx, t)] as const),
    );

    const userById = new Map(mappedLearners);
    const tutorById = new Map(mappedTutors);

    const eligible = conversations.flatMap((conv) => {
      const learner = userById.get(conv.learnerId);
      const tutor = tutorById.get(conv.tutorId);
      if (!learner || !tutor) return [];
      const isLearner = conv.learnerId === actor.appId;
      const isTutor = tutor.userId === actor.appId;
      if (!isLearner && !isTutor) return [];
      return [{ conv, learner, tutor, isLearner }];
    });

    const summaries = await Promise.all(
      eligible.map(async ({ conv, learner, tutor, isLearner }) => {
        if (
          conv.unreadByLearner !== undefined &&
          conv.unreadByTutor !== undefined
        ) {
          const unreadCount = isLearner
            ? conv.unreadByLearner
            : conv.unreadByTutor;
          const lastMessage =
            conv.lastMessageId &&
            conv.lastMessageSenderId &&
            conv.lastMessageType
              ? {
                  id: conv.lastMessageId,
                  conversationId: conv.appId,
                  senderId: conv.lastMessageSenderId,
                  type: conv.lastMessageType,
                  content: conv.lastMessageContent,
                  bookingId: conv.lastMessageBookingId,
                  createdAt: conv.lastMessageAt,
                }
              : null;

          return {
            conversation: {
              id: conv.appId,
              learnerId: conv.learnerId,
              tutorId: conv.tutorId,
              lastMessageAt: conv.lastMessageAt,
            },
            learner,
            tutor,
            peerName: isLearner ? tutor.name : learner.name,
            peerRoleLabel: isLearner ? "Tutor" : "Student",
            lastMessage,
            unreadCount,
          };
        }

        const recentMessagesDesc = await ctx.db
          .query("messages")
          .withIndex("by_conversationId_and_createdAt", (q) =>
            q.eq("conversationId", conv.appId),
          )
          .order("desc")
          .take(50);

        const newest = recentMessagesDesc[0];
        const lastMessage = newest
          ? {
              id: newest.appId,
              conversationId: newest.conversationId,
              senderId: newest.senderId,
              type: newest.type,
              content: newest.content,
              bookingId: newest.bookingId,
              createdAt: newest.createdAt,
              readAt: newest.readAt,
            }
          : null;

        let unreadCount = 0;
        for (const msg of recentMessagesDesc) {
          if (msg.senderId !== actor.appId && !msg.readAt) {
            unreadCount += 1;
          }
        }

        return {
          conversation: {
            id: conv.appId,
            learnerId: conv.learnerId,
            tutorId: conv.tutorId,
            lastMessageAt: conv.lastMessageAt,
          },
          learner,
          tutor,
          peerName: isLearner ? tutor.name : learner.name,
          peerRoleLabel: isLearner ? "Tutor" : "Student",
          lastMessage,
          unreadCount,
        };
      }),
    );

    summaries.sort(
      (a, b) => b.conversation.lastMessageAt - a.conversation.lastMessageAt,
    );
    return summaries;
  },
});

export const listMessages = query({
  args: {
    conversationId: v.string(),
    userId: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.array(messageObjectValidator),
  handler: async (ctx, args) => {
    const actor = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.userId,
      nowMs: args.nowMs,
    });
    if (!actor) return [];

    const conversation = await ctx.db
      .query("conversations")
      .withIndex("by_appId", (q) => q.eq("appId", args.conversationId))
      .first();
    if (!conversation) return [];

    if (conversation.learnerId !== actor.appId) {
      const tutor = await ctx.db
        .query("tutors")
        .withIndex("by_appId", (q) => q.eq("appId", conversation.tutorId))
        .first();
      if (tutor?.userId !== actor.appId) return [];
    }

    const rowsDesc = await ctx.db
      .query("messages")
      .withIndex("by_conversationId_and_createdAt", (q) =>
        q.eq("conversationId", args.conversationId),
      )
      .order("desc")
      .take(200);

    return rowsDesc.reverse().map((row) => ({
      id: row.appId,
      conversationId: row.conversationId,
      senderId: row.senderId,
      type: row.type,
      content: row.content,
      bookingId: row.bookingId,
      createdAt: row.createdAt,
      readAt: row.readAt,
    }));
  },
});

export const sendMessage = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    appId: v.optional(v.string()),
    conversationId: v.string(),
    senderId: v.string(),
    content: v.string(),
  },
  returns: serviceResultValidator(messageObjectValidator),
  handler: async (ctx, args) => {
    const now = Date.now();
    const actor = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.senderId,
      nowMs: now,
    });
    if (!actor) {
      return {
        ok: false as const,
        code: "UNAUTHORIZED",
        error: "Invalid login session.",
      };
    }

    const trimmed = args.content.trim();
    if (!trimmed) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Message cannot be empty.",
      };
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: `Message must be at most ${MAX_MESSAGE_LENGTH} characters.`,
      };
    }
    if (args.appId !== undefined && !isValidAppId(args.appId)) {
      return {
        ok: false as const,
        code: "INVALID_INPUT",
        error: "Invalid message ID.",
      };
    }

    const conversation = await ctx.db
      .query("conversations")
      .withIndex("by_appId", (q) => q.eq("appId", args.conversationId))
      .first();

    if (!conversation) {
      return {
        ok: false as const,
        code: "CONVERSATION_NOT_FOUND",
        error: "Conversation not found.",
      };
    }

    const tutor = await ctx.db
      .query("tutors")
      .withIndex("by_appId", (q) => q.eq("appId", conversation.tutorId))
      .first();

    const isParticipant =
      conversation.learnerId === actor.appId || tutor?.userId === actor.appId;

    if (!isParticipant) {
      return {
        ok: false as const,
        code: "FORBIDDEN",
        error: "Your account is not a participant in this conversation.",
      };
    }

    const appId = args.appId ?? generateAppId("msg", now);

    const existing = await ctx.db
      .query("messages")
      .withIndex("by_appId", (q) => q.eq("appId", appId))
      .first();

    if (existing) {
      if (
        existing.conversationId !== conversation.appId ||
        existing.senderId !== actor.appId
      ) {
        return {
          ok: false as const,
          code: "CONFLICT",
          error: "Message ID is already in use.",
        };
      }
      return {
        ok: true as const,
        data: {
          id: existing.appId,
          conversationId: existing.conversationId,
          senderId: existing.senderId,
          type: existing.type,
          content: existing.content,
          bookingId: existing.bookingId,
          createdAt: existing.createdAt,
          readAt: existing.readAt,
        },
      };
    }

    await ctx.db.insert("messages", {
      appId,
      conversationId: conversation.appId,
      senderId: actor.appId,
      type: "text",
      content: trimmed,
      createdAt: now,
    });

    const isSenderLearner = conversation.learnerId === actor.appId;
    const baseLearnerUnread = conversation.unreadByLearner ?? 0;
    const baseTutorUnread = conversation.unreadByTutor ?? 0;

    await ctx.db.patch("conversations", conversation._id, {
      lastMessageAt: now,
      lastMessageId: appId,
      lastMessageSenderId: actor.appId,
      lastMessageType: "text",
      lastMessageContent: trimmed,
      lastMessageBookingId: undefined,
      unreadByLearner: isSenderLearner ? baseLearnerUnread : baseLearnerUnread + 1,
      unreadByTutor: isSenderLearner ? baseTutorUnread + 1 : baseTutorUnread,
    });

    return {
      ok: true as const,
      data: {
        id: appId,
        conversationId: conversation.appId,
        senderId: actor.appId,
        type: "text" as const,
        content: trimmed,
        createdAt: now,
      },
    };
  },
});

export const markRead = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    conversationId: v.string(),
    readerId: v.string(),
  },
  returns: v.object({
    ok: v.boolean(),
    error: v.optional(v.string()),
    code: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const actor = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.readerId,
      nowMs: now,
    });
    if (!actor) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        error: "Invalid reader session.",
      };
    }

    const conversation = await ctx.db
      .query("conversations")
      .withIndex("by_appId", (q) => q.eq("appId", args.conversationId))
      .first();
    if (!conversation) {
      return {
        ok: false,
        code: "CONVERSATION_NOT_FOUND",
        error: "Conversation not found.",
      };
    }

    const tutor = await ctx.db
      .query("tutors")
      .withIndex("by_appId", (q) => q.eq("appId", conversation.tutorId))
      .first();

    const isParticipant =
      conversation.learnerId === actor.appId || tutor?.userId === actor.appId;
    if (!isParticipant) {
      return {
        ok: false,
        code: "FORBIDDEN",
        error: "Only conversation participants can mark messages as read.",
      };
    }

    const isReaderLearner = conversation.learnerId === actor.appId;
    const currentUnread = isReaderLearner
      ? conversation.unreadByLearner
      : conversation.unreadByTutor;
    if (currentUnread === 0) {
      return { ok: true };
    }

    const messages = await ctx.db
      .query("messages")
      .withIndex("by_conversationId_and_createdAt", (q) =>
        q.eq("conversationId", args.conversationId),
      )
      .order("desc")
      .take(200);

    for (const msg of messages) {
      if (msg.senderId !== actor.appId && !msg.readAt) {
        await ctx.db.patch("messages", msg._id, { readAt: now });
      }
    }

    await ctx.db.patch(
      "conversations",
      conversation._id,
      isReaderLearner ? { unreadByLearner: 0 } : { unreadByTutor: 0 },
    );
    return { ok: true };
  },
});

export const getConversationDetail = query({
  args: {
    conversationId: v.string(),
    sessionToken: v.optional(v.string()),
    userId: v.optional(v.string()),
    nowMs: v.optional(v.number()),
  },
  returns: v.union(
    v.object({
      conversation: conversationObjectValidator,
      learner: userObjectValidator,
      tutor: tutorObjectValidator,
      isLearner: v.boolean(),
      isTutor: v.boolean(),
      messages: v.array(messageObjectValidator),
      bookings: v.array(bookingObjectValidator),
      payments: v.array(paymentObjectValidator),
      courses: v.array(courseObjectValidator),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.userId,
      nowMs: args.nowMs,
    });
    if (!actor) return null;

    const conversation = await ctx.db
      .query("conversations")
      .withIndex("by_appId", (q) => q.eq("appId", args.conversationId))
      .first();
    if (!conversation) return null;

    const [learner, tutor] = await Promise.all([
      ctx.db
        .query("users")
        .withIndex("by_appId", (q) => q.eq("appId", conversation.learnerId))
        .first(),
      ctx.db
        .query("tutors")
        .withIndex("by_appId", (q) => q.eq("appId", conversation.tutorId))
        .first(),
    ]);
    if (!learner || !tutor) return null;

    const isLearner = conversation.learnerId === actor.appId;
    const isTutor = tutor.userId === actor.appId;
    if (!isLearner && !isTutor) return null;

    const [messagesDesc, bookingRows, courseRows] = await Promise.all([
      ctx.db
        .query("messages")
        .withIndex("by_conversationId_and_createdAt", (q) =>
          q.eq("conversationId", conversation.appId),
        )
        .order("desc")
        .take(200),
      ctx.db
        .query("bookings")
        .withIndex("by_conversationId", (q) =>
          q.eq("conversationId", conversation.appId),
        )
        .take(50),
      ctx.db.query("courses").take(50),
    ]);

    const paymentRows = await Promise.all(
      bookingRows.map((b) =>
        ctx.db
          .query("payments")
          .withIndex("by_bookingId", (q) => q.eq("bookingId", b.appId))
          .first(),
      ),
    );

    const payments = await Promise.all(
      paymentRows
        .filter((p): p is NonNullable<typeof p> => Boolean(p))
        .map(async (p) => ({
          id: p.appId,
          bookingId: p.bookingId,
          amount: p.amount,
          status: p.status,
          paymentMethod: p.paymentMethod,
          proofName: isLearner ? p.proofName : undefined,
          proofStorageId: isLearner ? p.proofStorageId : undefined,
          proofUrl:
            isLearner && p.proofStorageId
              ? ((await ctx.storage.getUrl(p.proofStorageId)) ?? undefined)
              : undefined,
          midtransOrderId: p.midtransOrderId,
          midtransTransactionId: p.midtransTransactionId,
          midtransSnapToken: isLearner ? p.midtransSnapToken : undefined,
          midtransRedirectUrl: isLearner ? p.midtransRedirectUrl : undefined,
          submittedAt: p.submittedAt,
          verifiedAt: p.verifiedAt,
          paidAt: p.paidAt,
          refundedAt: p.refundedAt,
          rejectionReason: p.rejectionReason,
        })),
    );

    return {
      conversation: {
        id: conversation.appId,
        learnerId: conversation.learnerId,
        tutorId: conversation.tutorId,
        lastMessageAt: conversation.lastMessageAt,
      },
      learner: await mapUserDoc(ctx, learner, { includePrivate: false }),
      tutor: await mapTutorDoc(ctx, tutor),
      isLearner,
      isTutor,
      messages: messagesDesc.reverse().map((m) => ({
        id: m.appId,
        conversationId: m.conversationId,
        senderId: m.senderId,
        type: m.type,
        content: m.content,
        bookingId: m.bookingId,
        createdAt: m.createdAt,
        readAt: m.readAt,
      })),
      bookings: bookingRows.map((b) => ({
        id: b.appId,
        conversationId: b.conversationId,
        learnerId: b.learnerId,
        tutorId: b.tutorId,
        courseId: b.courseId,
        topic: b.topic,
        startAt: b.startAt,
        durationMinutes: b.durationMinutes,
        sessionCount: b.sessionCount,
        completedSessionsCount: b.completedSessionsCount,
        price: b.price,
        meetingMode: b.meetingMode,
        brief: b.brief,
        difficultyTier: b.difficultyTier,
        diagnosticNotes: b.diagnosticNotes,
        agreedNoJoki: b.agreedNoJoki,
        meetingLink:
          b.status === "paid" ||
          b.status === "tutor_marked_done" ||
          b.status === "completed"
            ? b.meetingLink
            : undefined,
        status: b.status,
        escrowStatus: b.escrowStatus,
        declineReason: b.declineReason,
        paymentDeadlineAt: b.paymentDeadlineAt,
        acceptedAt: b.acceptedAt,
        paidAt: b.paidAt,
        tutorMarkedDoneAt: b.tutorMarkedDoneAt,
        completedAt: b.completedAt,
        cancelledAt: b.cancelledAt,
        cancelledBy: b.cancelledBy,
        createdAt: b.createdAt,
      })),
      payments,
      courses: courseRows.map((c) => ({
        id: c.appId,
        name: c.name,
        code: c.code,
        description: c.description,
        aliases: c.aliases,
        topics: c.topics,
      })),
    };
  },
});
